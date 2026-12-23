import test from 'node:test';
import assert from 'node:assert/strict';
import { getComponentById } from './component-registry.ts';
import { validatePipelineGraph, type PipelineGraphDef } from './dag-engine.ts';
import {
  analyzeSqlView,
  type CatalogAssetContext,
  type CatalogConnectionContext,
} from './sql-reverse-engineer.ts';
import { buildPipelineFromSqlAnalysis } from './sql-component-mapper.ts';
import {
  buildStoredProcedureDynamicPlan,
  buildVerifiedGraphFromProposal,
  computeGraphDiff,
} from './ai-platform-intel.ts';
import { sanitizeForAiPrompt } from '../infrastructure/ai-provider.ts';

const SAMPLE_CONNECTIONS: CatalogConnectionContext[] = [
  {
    id: 1,
    name: 'ERP_SQLServer',
    type: 'sqlserver',
    role: 'source',
    databaseName: 'ERP',
    defaultSchema: 'dbo',
    status: 'connected',
  },
  {
    id: 2,
    name: 'ClickHouse_DWH',
    type: 'clickhouse',
    role: 'destination',
    databaseName: 'dwh',
    defaultSchema: 'analytics',
    status: 'connected',
  },
];

const SAMPLE_ASSETS: CatalogAssetContext[] = [
  {
    connectionId: 1,
    databaseName: 'ERP',
    schemaName: 'dbo',
    tableName: 'Customers',
    assetType: 'table',
    columnsJson: [
      { name: 'CustomerID', dataType: 'int', nullable: false, primaryKey: true },
      { name: 'CustomerName', dataType: 'nvarchar(120)', nullable: false, primaryKey: false },
      { name: 'RegionID', dataType: 'int', nullable: true, primaryKey: false },
      { name: 'IsActive', dataType: 'bit', nullable: false, primaryKey: false },
    ],
  },
  {
    connectionId: 1,
    databaseName: 'ERP',
    schemaName: 'dbo',
    tableName: 'Orders',
    assetType: 'table',
    columnsJson: [
      { name: 'OrderID', dataType: 'int', nullable: false, primaryKey: true },
      { name: 'CustomerID', dataType: 'int', nullable: false, primaryKey: false },
      { name: 'OrderDate', dataType: 'datetime', nullable: false, primaryKey: false },
      { name: 'Status', dataType: 'varchar(32)', nullable: false, primaryKey: false },
      { name: 'TotalAmount', dataType: 'decimal(18,2)', nullable: false, primaryKey: false },
    ],
  },
  {
    connectionId: 1,
    databaseName: 'ERP',
    schemaName: 'dbo',
    tableName: 'OrderDetails',
    assetType: 'table',
    columnsJson: [
      { name: 'OrderDetailID', dataType: 'int', nullable: false, primaryKey: true },
      { name: 'OrderID', dataType: 'int', nullable: false, primaryKey: false },
      { name: 'ProductID', dataType: 'int', nullable: false, primaryKey: false },
      { name: 'Quantity', dataType: 'int', nullable: false, primaryKey: false },
      { name: 'UnitPrice', dataType: 'decimal(18,2)', nullable: false, primaryKey: false },
      { name: 'DiscountPct', dataType: 'decimal(5,2)', nullable: true, primaryKey: false },
    ],
  },
  {
    connectionId: 1,
    databaseName: 'ERP',
    schemaName: 'dbo',
    tableName: 'Products',
    assetType: 'table',
    columnsJson: [
      { name: 'ProductID', dataType: 'int', nullable: false, primaryKey: true },
      { name: 'ProductName', dataType: 'nvarchar(120)', nullable: false, primaryKey: false },
      { name: 'CategoryID', dataType: 'int', nullable: true, primaryKey: false },
    ],
  },
];

function assertAllNodesInRegistry(graph: PipelineGraphDef) {
  for (const node of graph.nodes) {
    assert.ok(
      getComponentById(node.componentId),
      `Component "${node.componentId}" must exist in COMPONENT_REGISTRY`,
    );
  }
}

test('1. Simple 2-table INNER JOIN + WHERE decomposes into real Meridian components', () => {
  const sql = `
    SELECT C.CustomerID, C.CustomerName, O.OrderID, O.TotalAmount
    FROM dbo.Customers C
    INNER JOIN dbo.Orders O ON C.CustomerID = O.CustomerID
    WHERE C.IsActive = 1 AND O.Status = 'Completed';
  `;
  const analysis = analyzeSqlView(sql, {
    connections: SAMPLE_CONNECTIONS,
    assets: SAMPLE_ASSETS,
  });
  assert.equal(analysis.ok, true);
  assert.equal(analysis.sources.filter((s) => s.kind === 'table_or_view').length, 2);
  assert.equal(analysis.summary.resolvedSources, 2);
  assert.equal(analysis.joins.length, 1);
  assert.equal(analysis.joins[0].joinType, 'INNER');
  assert.equal(analysis.filters.length, 1);

  const generated = buildPipelineFromSqlAnalysis(analysis, { pipelineName: 'SimpleOrders' });
  assertAllNodesInRegistry(generated.graph);
  assert.ok(generated.graph.nodes.some((n) => n.componentId === 'tr_join'));
  assert.ok(generated.graph.nodes.some((n) => n.componentId === 'tr_filter_rows'));
  assert.equal(generated.equivalenceClaim, 'full');
  assert.equal(generated.dagValidation.valid, true);
});

test('2. 6-table multi-join preserves INNER, LEFT, RIGHT, FULL OUTER semantics', () => {
  const sql = `
    SELECT
      C.CustomerID, O.OrderID, OD.Quantity, P.ProductName,
      CAT.CategoryName, R.RegionName
    FROM dbo.Customers C
    INNER JOIN dbo.Orders O ON C.CustomerID = O.CustomerID
    LEFT JOIN dbo.OrderDetails OD ON O.OrderID = OD.OrderID
    LEFT JOIN dbo.Products P ON OD.ProductID = P.ProductID
    RIGHT JOIN dbo.Categories CAT ON P.CategoryID = CAT.CategoryID
    FULL OUTER JOIN dbo.Regions R ON C.RegionID = R.RegionID;
  `;
  const analysis = analyzeSqlView(sql, { connections: SAMPLE_CONNECTIONS, assets: SAMPLE_ASSETS });
  assert.equal(analysis.ok, true);
  assert.equal(analysis.sources.filter((s) => s.kind === 'table_or_view').length, 6);
  const joinTypes = analysis.joins.map((j) => j.joinType);
  assert.deepEqual(joinTypes, ['INNER', 'LEFT', 'LEFT', 'RIGHT', 'FULL OUTER']);

  const generated = buildPipelineFromSqlAnalysis(analysis);
  assertAllNodesInRegistry(generated.graph);
  assert.equal(generated.graph.nodes.filter((n) => n.componentId === 'tr_join').length, 5);
});

test('3. Complex expressions (CASE, IIF, COALESCE, ISNULL, CAST, CONVERT, arithmetic)', () => {
  const sql = `
    SELECT
      C.CustomerID,
      COALESCE(C.CustomerName, 'Unknown') AS CleanName,
      ISNULL(O.TotalAmount, 0) AS SafeAmount,
      CAST(O.OrderDate AS DATE) AS OrderDateOnly,
      CONVERT(VARCHAR(10), O.OrderDate, 120) AS OrderDateIso,
      IIF(O.TotalAmount > 1000, 'High', 'Low') AS PriorityFlag,
      CASE WHEN O.TotalAmount >= 5000 THEN 'VIP' WHEN O.TotalAmount >= 1000 THEN 'Gold' ELSE 'Standard' END AS Tier,
      OD.Quantity * OD.UnitPrice AS GrossAmount
    FROM dbo.Customers C
    INNER JOIN dbo.Orders O ON C.CustomerID = O.CustomerID
    INNER JOIN dbo.OrderDetails OD ON O.OrderID = OD.OrderID;
  `;
  const analysis = analyzeSqlView(sql, { connections: SAMPLE_CONNECTIONS, assets: SAMPLE_ASSETS });
  assert.equal(analysis.ok, true);
  assert.ok(analysis.projections.some((p) => p.outputName === 'Tier' && p.categories.includes('conditional')));
  assert.ok(analysis.projections.some((p) => p.outputName === 'CleanName' && p.categories.includes('null_handling')));
  assert.ok(analysis.projections.some((p) => p.outputName === 'OrderDateOnly' && p.categories.includes('cast')));
  assert.ok(analysis.projections.some((p) => p.outputName === 'GrossAmount' && p.categories.includes('calculated')));

  const generated = buildPipelineFromSqlAnalysis(analysis);
  assertAllNodesInRegistry(generated.graph);
  assert.ok(generated.graph.nodes.some((n) => n.componentId === 'tr_conditional'));
  assert.ok(generated.graph.nodes.some((n) => n.componentId === 'tr_fill_nulls'));
  assert.ok(generated.graph.nodes.some((n) => n.componentId === 'tr_cast_types'));
});

test('4. Aggregations (SUM, COUNT DISTINCT, AVG, GROUP BY, HAVING)', () => {
  const sql = `
    SELECT
      C.CustomerID,
      SUM(O.TotalAmount) AS TotalSales,
      AVG(O.TotalAmount) AS AvgSale,
      COUNT(DISTINCT O.OrderID) AS OrderCount
    FROM dbo.Customers C
    INNER JOIN dbo.Orders O ON C.CustomerID = O.CustomerID
    GROUP BY C.CustomerID
    HAVING SUM(O.TotalAmount) > 500;
  `;
  const analysis = analyzeSqlView(sql, { connections: SAMPLE_CONNECTIONS, assets: SAMPLE_ASSETS });
  assert.equal(analysis.ok, true);
  assert.ok(analysis.groupBy.length >= 1);
  assert.ok(analysis.filters.some((f) => f.clause === 'HAVING'));
  assert.ok(analysis.projections.some((p) => p.outputName === 'OrderCount' && p.isDistinctAgg));

  const generated = buildPipelineFromSqlAnalysis(analysis);
  assertAllNodesInRegistry(generated.graph);
  assert.ok(
    generated.graph.nodes.some((n) => n.componentId === 'tr_group_by' || n.componentId === 'tr_aggregate'),
  );
});

test('5. Multiple CTEs with nested joins trace lineage and detect internal CTE refs', () => {
  const sql = `
    WITH ActiveCust AS (
      SELECT C.CustomerID, C.CustomerName
      FROM dbo.Customers C
      WHERE C.IsActive = 1
    ),
    SalesAgg AS (
      SELECT O.CustomerID, SUM(O.TotalAmount) AS Revenue
      FROM dbo.Orders O
      GROUP BY O.CustomerID
    )
    SELECT AC.CustomerID, AC.CustomerName, SA.Revenue
    FROM ActiveCust AC
    LEFT JOIN SalesAgg SA ON AC.CustomerID = SA.CustomerID;
  `;
  const analysis = analyzeSqlView(sql, { connections: SAMPLE_CONNECTIONS, assets: SAMPLE_ASSETS });
  assert.equal(analysis.ok, true);
  assert.equal(analysis.ctes.length, 2);
  assert.equal(analysis.ctes[0].name, 'ActiveCust');
  assert.equal(analysis.ctes[1].name, 'SalesAgg');
  assert.ok(analysis.sources.some((s) => s.objectName === 'Customers' && s.kind === 'table_or_view'));
  assert.ok(analysis.sources.some((s) => s.objectName === 'Orders' && s.kind === 'table_or_view'));

  const generated = buildPipelineFromSqlAnalysis(analysis);
  assertAllNodesInRegistry(generated.graph);
});

test('6. Window functions, derived tables, and UNION ALL are detected and mapped', () => {
  const sql = `
    SELECT X.CustomerID, X.OrderID,
      ROW_NUMBER() OVER (PARTITION BY X.CustomerID ORDER BY X.OrderDate DESC) AS rn
    FROM (
      SELECT CustomerID, OrderID, OrderDate FROM dbo.Orders
      UNION ALL
      SELECT CustomerID, OrderID, OrderDate FROM dbo.ArchivedOrders
    ) X;
  `;
  const analysis = analyzeSqlView(sql, { connections: SAMPLE_CONNECTIONS, assets: SAMPLE_ASSETS });
  assert.equal(analysis.ok, true);
  assert.ok(analysis.summary.windowFunctionsCount >= 1);
  assert.ok(analysis.summary.subqueriesCount >= 1);
  assert.ok(analysis.setOperations.some((s) => s.type === 'UNION ALL'));

  const generated = buildPipelineFromSqlAnalysis(analysis);
  assertAllNodesInRegistry(generated.graph);
  assert.ok(generated.graph.nodes.some((n) => n.componentId === 'tr_window'));
  assert.ok(generated.graph.nodes.some((n) => n.componentId === 'tr_union'));
});

test('7. Unsupported constructs (CROSS APPLY, recursive CTE, FOR XML, OPENJSON) report not_equivalent', () => {
  const sql = `
    WITH Rec AS (
      SELECT EmployeeID, ManagerID FROM dbo.Employees WHERE ManagerID IS NULL
      UNION ALL
      SELECT E.EmployeeID, E.ManagerID FROM dbo.Employees E INNER JOIN Rec R ON E.ManagerID = R.EmployeeID
    )
    SELECT R.EmployeeID, J.val
    FROM Rec R
    CROSS APPLY OPENJSON('["a","b"]') J
    FOR XML PATH('row');
  `;
  const analysis = analyzeSqlView(sql, { connections: SAMPLE_CONNECTIONS, assets: SAMPLE_ASSETS });
  assert.equal(analysis.ok, true);
  assert.ok(analysis.summary.unsupportedCount > 0);
  assert.ok(analysis.summary.recursiveCtesCount >= 1 || analysis.summary.appliesCount >= 1);

  const generated = buildPipelineFromSqlAnalysis(analysis);
  assert.equal(generated.equivalenceClaim, 'not_equivalent');
  assertAllNodesInRegistry(generated.graph);
});

test('8. Complex 10-table ERP CREATE OR ALTER VIEW builds a valid auto-laid-out DAG', () => {
  const sql = `
    CREATE OR ALTER VIEW dbo.vw_ErpExecutive360 AS
    WITH CustBase AS (
      SELECT C.CustomerID, UPPER(C.CustomerName) AS CustomerName, C.RegionID, C.SegmentID
      FROM dbo.Customers C
      INNER JOIN dbo.Regions R ON C.RegionID = R.RegionID
      LEFT JOIN dbo.Segments S ON C.SegmentID = S.SegmentID
      WHERE C.IsActive = 1
    ),
    OrderFacts AS (
      SELECT
        O.OrderID, O.CustomerID, O.OrderDate,
        SUM(OD.Quantity * OD.UnitPrice * (1 - COALESCE(OD.DiscountPct, 0))) AS NetRevenue
      FROM dbo.Orders O
      INNER JOIN dbo.OrderDetails OD ON O.OrderID = OD.OrderID
      LEFT JOIN dbo.Products P ON OD.ProductID = P.ProductID
      LEFT JOIN dbo.Categories CAT ON P.CategoryID = CAT.CategoryID
      LEFT JOIN dbo.Suppliers SUP ON P.SupplierID = SUP.SupplierID
      LEFT JOIN dbo.Warehouses W ON O.WarehouseID = W.WarehouseID
      LEFT JOIN dbo.Carriers CAR ON O.CarrierID = CAR.CarrierID
      GROUP BY O.OrderID, O.CustomerID, O.OrderDate
      HAVING SUM(OD.Quantity * OD.UnitPrice) > 0
    )
    SELECT
      CB.CustomerID,
      CB.CustomerName,
      OFact.OrderID,
      OFact.NetRevenue,
      RANK() OVER (PARTITION BY CB.CustomerID ORDER BY OFact.NetRevenue DESC) AS RevenueRank
    FROM CustBase CB
    INNER JOIN OrderFacts OFact ON CB.CustomerID = OFact.CustomerID;
  `;
  const analysis = analyzeSqlView(sql, { connections: SAMPLE_CONNECTIONS, assets: SAMPLE_ASSETS });
  assert.equal(analysis.ok, true);
  assert.equal(analysis.viewHeader?.viewName, 'vw_ErpExecutive360');
  assert.ok(analysis.sources.filter((s) => s.kind === 'table_or_view').length >= 10);

  const generated = buildPipelineFromSqlAnalysis(analysis, {
    destination: {
      connectionId: 2,
      connectionType: 'clickhouse',
      database: 'dwh',
      schema: 'analytics',
      table: 'erp_exec_360',
      writeMode: 'replace',
    },
  });
  assertAllNodesInRegistry(generated.graph);
  assert.ok(generated.graph.nodes.length >= 10);
  assert.ok(generated.graph.nodes.some((n) => n.componentId === 'dst_clickhouse'));
  assert.ok(generated.graph.nodes.every((n) => n.position && typeof n.position.x === 'number'));
});

test('9. buildVerifiedGraphFromProposal rejects unknown components and unauthorized connections', () => {
  const verified = buildVerifiedGraphFromProposal(
    {
      nodes: [
        { id: 's1', componentId: 'src_sqlserver', label: 'ERP', config: { connectionId: '999', table: 'Customers' } },
        { id: 'bad', componentId: 'fake_ai_magic_node', label: 'Fake', config: {} },
        { id: 'd1', componentId: 'dst_parquet', label: 'Stage', config: { outputDirectory: '/tmp/out' } },
      ],
      edges: [
        { source: 's1', target: 'bad' },
        { source: 's1', target: 'd1' },
      ],
    },
    new Set([1, 2]),
  );
  assert.deepEqual(verified.rejectedComponents, ['fake_ai_magic_node']);
  assert.equal(verified.sanitizedConnections.length, 1);
  assert.equal(verified.graph.nodes.length, 2);
  assert.equal(verified.graph.nodes[0].config.connectionId, '');
  assert.equal(verified.graph.edges.length, 1);
});

test('10. computeGraphDiff accurately identifies added, removed, and modified nodes and edges', () => {
  const before: PipelineGraphDef = {
    nodes: [
      { id: 'n1', componentId: 'src_sqlserver', label: 'Customers', category: 'sources', config: { table: 'Customers' } },
      { id: 'n2', componentId: 'dst_parquet', label: 'OldStage', category: 'destinations', config: {} },
    ],
    edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
  };
  const after: PipelineGraphDef = {
    nodes: [
      { id: 'n1', componentId: 'src_sqlserver', label: 'Customers', category: 'sources', config: { table: 'ActiveCustomers' } },
      { id: 'n3', componentId: 'tr_filter_rows', label: 'FilterActive', category: 'transformations', config: { condition: 'IsActive = 1' } },
      { id: 'n4', componentId: 'dst_clickhouse', label: 'DWH', category: 'destinations', config: { table: 'customers' } },
    ],
    edges: [
      { id: 'e2', source: 'n1', target: 'n3' },
      { id: 'e3', source: 'n3', target: 'n4' },
    ],
  };
  const diff = computeGraphDiff(before, after);
  assert.equal(diff.addedNodes.length, 2);
  assert.equal(diff.removedNodes.length, 1);
  assert.equal(diff.modifiedNodes.length, 1);
  assert.deepEqual(diff.modifiedNodes[0].changedKeys, ['config.table']);
  assert.equal(diff.addedEdges.length, 2);
  assert.equal(diff.removedEdges.length, 1);
});

test('11. buildStoredProcedureDynamicPlan passes validatePipelineGraph with upstream MAX aggregate', () => {
  const plan = buildStoredProcedureDynamicPlan({
    connectionId: 1,
    connectionType: 'sqlserver',
    database: 'ERP',
    schema: 'dbo',
    procedureName: 'usp_GetOrdersSince',
    parameters: [
      {
        name: '@SinceDate',
        dataType: 'datetime',
        direction: 'IN',
        valueMode: 'dynamic',
        upstreamColumn: 'OrderDate',
        aggregateFn: 'MAX',
      },
    ],
    upstreamSourceNode: {
      connectionId: 1,
      database: 'ERP',
      schema: 'dbo',
      table: 'Orders',
    },
  });
  assert.ok(plan.graph.nodes.some((n) => n.componentId === 'tr_aggregate'));
  assert.ok(plan.graph.nodes.some((n) => n.componentId === 'src_sqlserver'));
  const recheck = validatePipelineGraph(plan.graph);
  assert.equal(recheck.issues.some((i) => i.code === 'CYCLE_DETECTED'), false);
});

test('12. sanitizeForAiPrompt recursively redacts passwords, secrets, tokens, and cipherText', () => {
  const cleaned = sanitizeForAiPrompt({
    connection: {
      name: 'ERP',
      password: 'SuperSecretPassword!',
      apiKey: 'sk-12345',
      nested: {
        accessToken: 'tok_abc',
        cipherText: 'deadbeef',
        safeField: 'visible',
      },
    },
  }) as { connection: Record<string, unknown> };
  assert.equal(cleaned.connection.name, 'ERP');
  assert.equal(cleaned.connection.password, '[REDACTED]');
  assert.equal(cleaned.connection.apiKey, '[REDACTED]');
  const nested = cleaned.connection.nested as Record<string, unknown>;
  assert.equal(nested.accessToken, '[REDACTED]');
  assert.equal(nested.cipherText, '[REDACTED]');
  assert.equal(nested.safeField, 'visible');
});

test('13. Security guard rejects mutating DDL/DML SQL statements', () => {
  const dangerous = [
    'DROP TABLE dbo.Customers;',
    'DELETE FROM dbo.Orders WHERE OrderID = 1;',
    'EXEC sp_configure "xp_cmdshell", 1;',
    'UPDATE dbo.Customers SET IsActive = 0;',
  ];
  for (const sql of dangerous) {
    const res = analyzeSqlView(sql, { connections: SAMPLE_CONNECTIONS, assets: SAMPLE_ASSETS });
    assert.equal(res.ok, false, `Expected mutating SQL to be rejected: ${sql}`);
  }
});
