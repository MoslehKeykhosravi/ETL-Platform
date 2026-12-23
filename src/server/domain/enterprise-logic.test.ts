import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPONENT_REGISTRY,
  RUNTIME_PACKAGES,
  compareSemver,
  getComponentById,
  getSupportedDriversForComponent,
  getSupportedExtractionModesForComponent,
  isUpdateAvailable,
} from './component-registry.ts';
import {
  autoLayoutGraph,
  compileExecutionPlan,
  isNodeConfigured,
  validatePipelineGraph,
} from './dag-engine.ts';
import {
  buildCorrectionDiff,
  classifyErrorLayer,
  planIdempotentReprocessing,
  validateBatchWithQuarantine,
} from './quarantine-logic.ts';
import {
  compileScheduleToCron,
  describeSchedule,
  validateScheduleConfig,
} from './schedule-logic.ts';

test('component registry covers all 6 categories and avoids hardcoded package versions', () => {
  const categories = new Set(COMPONENT_REGISTRY.map((c) => c.category));
  assert.ok(categories.has('sources'));
  assert.ok(categories.has('transformations'));
  assert.ok(categories.has('data_quality'));
  assert.ok(categories.has('custom_code'));
  assert.ok(categories.has('destinations'));
  assert.ok(categories.has('utilities'));
  assert.ok(getComponentById('src_sqlserver'));
  assert.ok(getComponentById('tr_duckdb_sql'));
  assert.ok(getComponentById('dst_parquet'));
  assert.ok(RUNTIME_PACKAGES.some((p) => p.id === 'duckdb'));
  assert.equal(compareSemver('1.1.0', '1.2.0'), -1);
  assert.equal(isUpdateAvailable('1.1.0', '1.2.0'), true);
  assert.equal(isUpdateAvailable('1.2.0', '1.2.0'), false);
  assert.equal(isUpdateAvailable(null, '1.2.0'), false);
});

test('dag engine validates graphs, detects cycles, and compiles execution plan independent of coordinates', () => {
  const nodesA = [
    { id: 's1', componentId: 'src_sqlserver', label: 'Src', category: 'sources' as const, position: { x: 900, y: 10 }, config: { connectionId: '1', database: 'DB', table: 'T' } },
    { id: 't1', componentId: 'tr_duckdb_sql', label: 'Duck', category: 'transformations' as const, position: { x: 10, y: 900 }, config: { sql: 'SELECT 1' } },
    { id: 'd1', componentId: 'dst_clickhouse', label: 'CH', category: 'destinations' as const, position: { x: 500, y: 500 }, config: { connectionId: '2', database: 'DW', table: 'F' } },
  ];
  const edges = [
    { id: 'e1', source: 's1', target: 't1' },
    { id: 'e2', source: 't1', target: 'd1' },
  ];

  const val = validatePipelineGraph({ nodes: nodesA, edges });
  assert.equal(val.valid, true);
  assert.deepEqual(val.executionOrder, ['s1', 't1', 'd1']);

  const plan = compileExecutionPlan({ nodes: nodesA, edges });
  assert.equal(plan.valid, true);
  assert.equal(plan.steps.length, 3);

  const cycleVal = validatePipelineGraph({
    nodes: nodesA,
    edges: [...edges, { id: 'e3', source: 'd1', target: 's1' }],
  });
  assert.equal(cycleVal.valid, false);
  assert.ok(cycleVal.issues.some((i) => i.code === 'CYCLE_DETECTED'));

  const laidOut = autoLayoutGraph({ nodes: nodesA, edges });
  assert.equal(laidOut.nodes.length, 3);
  assert.ok((laidOut.nodes[0].position?.x ?? 0) < (laidOut.nodes[2].position?.x ?? 0));
  assert.equal(typeof isNodeConfigured(nodesA[0]), 'boolean');
});

test('quarantine isolates invalid rows while valid rows proceed with partially_succeeded status', () => {
  const rules = [
    { column: 'RequestID', expectedType: 'BIGINT' as const, nullable: false },
    { column: 'Amount', expectedType: 'DECIMAL' as const, nullable: false, min: 0 },
    { column: 'RequestDate', expectedType: 'DATE' as const, nullable: false },
  ];
  const rows = [
    { RequestID: '1001', Amount: '142.50', RequestDate: '2026-12-19' },
    { RequestID: 'ABC123', Amount: '142.50', RequestDate: '2026-12-19' },
    { RequestID: '1002', Amount: 'N/A', RequestDate: '2026-12-19' },
    { RequestID: '1003', Amount: '80.00', RequestDate: '2026-13-45' },
  ];

  const summary = validateBatchWithQuarantine({
    rows,
    rules,
    businessKeyColumn: 'RequestID',
    policy: 'continue_and_quarantine',
    maxRejectPercent: 5,
  });

  assert.equal(summary.executionStatus, 'partially_succeeded');
  assert.equal(summary.rowsValidatedOk, 1);
  assert.equal(summary.rowsQuarantined, 3);
  assert.equal(summary.shouldAbort, false);

  const original = rows[1];
  const corrected = { RequestID: '1004', Amount: '142.50', RequestDate: '2026-12-19' };
  const diff = buildCorrectionDiff(original, corrected);
  assert.equal(diff.length, 1);
  assert.equal(diff[0].field, 'RequestID');

  const firstPlan = planIdempotentReprocessing({
    quarantinedRecordId: 101,
    businessKey: '1004',
    originalPayload: original,
    correctedPayload: corrected,
    rules,
    existingDestinationKeys: new Set(),
  });
  assert.equal(firstPlan.canReprocess, true);
  assert.equal(firstPlan.strategy, 'insert');

  const secondPlan = planIdempotentReprocessing({
    quarantinedRecordId: 101,
    businessKey: '1004',
    originalPayload: original,
    correctedPayload: corrected,
    rules,
    existingDestinationKeys: new Set(['1004']),
  });
  assert.equal(secondPlan.canReprocess, true);
  assert.equal(secondPlan.strategy, 'upsert_merge');

  assert.equal(classifyErrorLayer('Connection refused on port 1433'), 'infrastructure');
  assert.equal(classifyErrorLayer('Cannot cast ABC123 to BIGINT'), 'row_level');
});

test('schedule compiler and validator handle daily, interval, weekly, monthly, and invalid ranges', () => {
  const base = {
    mode: 'daily' as const,
    enabled: true,
    timezone: 'UTC',
    runAtTime: '03:30',
    retryCount: 2,
    retryDelaySeconds: 60,
    maxConcurrentRuns: 1,
    timeoutSeconds: 3600,
    catchup: false,
    backfillEnabled: true,
  };
  assert.equal(compileScheduleToCron(base), '30 3 * * *');
  assert.equal(validateScheduleConfig(base).valid, true);
  assert.ok(describeSchedule(base).includes('Daily'));

  assert.equal(compileScheduleToCron({ ...base, mode: 'interval', intervalMinutes: 15 }), '*/15 * * * *');
  assert.equal(compileScheduleToCron({ ...base, mode: 'weekly', dayOfWeek: 5 }), '30 3 * * 5');
  assert.equal(compileScheduleToCron({ ...base, mode: 'monthly', dayOfMonth: 10 }), '30 3 10 * *');
  assert.equal(
    validateScheduleConfig({ ...base, startDate: '2026-12-20', endDate: '2026-12-01' }).valid,
    false,
  );
});

test('source connectors expose only compatible drivers and extraction modes', () => {
  const sqlDrivers = getSupportedDriversForComponent('src_sqlserver').map((d) => d.value);
  assert.deepEqual(sqlDrivers, ['adbc', 'pyodbc']);

  const pgDrivers = getSupportedDriversForComponent('src_postgresql').map((d) => d.value);
  assert.deepEqual(pgDrivers, ['adbc', 'psycopg']);
  assert.equal(pgDrivers.includes('pyodbc'), false);

  const mysqlDrivers = getSupportedDriversForComponent('src_mysql').map((d) => d.value);
  assert.deepEqual(mysqlDrivers, ['pymysql', 'pyodbc']);

  const chDrivers = getSupportedDriversForComponent('src_clickhouse').map((d) => d.value);
  assert.deepEqual(chDrivers, ['clickhouse-connect']);
  const chModes = getSupportedExtractionModesForComponent('src_clickhouse').map((m) => m.value);
  assert.equal(chModes.includes('incremental'), false);

  const duckDrivers = getSupportedDriversForComponent('src_duckdb').map((d) => d.value);
  assert.deepEqual(duckDrivers, ['duckdb']);
});

test('multi-schema and multi-source object nodes compile independently without duplicating credentials', () => {
  const draftNode = {
    id: 'draft',
    componentId: 'src_sqlserver',
    label: 'SQL Server',
    category: 'sources' as const,
    config: { connectionId: '1', database: 'ERP', _sourceSetup: true },
  };
  assert.equal(isNodeConfigured(draftNode), false);

  const plan = compileExecutionPlan({
    nodes: [
      {
        id: 's1',
        componentId: 'src_sqlserver',
        label: 'Customers',
        category: 'sources',
        config: {
          connectionId: '1',
          database: 'ERP',
          schema: 'dbo',
          table: 'Customers',
          objectType: 'table',
          driver: 'adbc',
          extractionMode: 'full',
          columns: 'CustomerID, Name',
        },
      },
      {
        id: 's2',
        componentId: 'src_sqlserver',
        label: 'FactSales',
        category: 'sources',
        config: {
          connectionId: '1',
          database: 'ERP',
          schema: 'Sales',
          table: 'FactSales',
          objectType: 'table',
          driver: 'pyodbc',
          extractionMode: 'incremental',
          watermarkColumn: 'UpdatedAt',
        },
      },
      {
        id: 's3',
        componentId: 'src_postgresql',
        label: 'vwPayments',
        category: 'sources',
        config: {
          connectionId: '2',
          database: 'Billing',
          schema: 'public',
          table: 'vwPayments',
          objectType: 'view',
          driver: 'psycopg',
          extractionMode: 'full',
        },
      },
      {
        id: 'u1',
        componentId: 'tr_union',
        label: 'Combine',
        category: 'transformations',
        config: { mode: 'all' },
      },
      {
        id: 'd1',
        componentId: 'dst_clickhouse',
        label: 'DW',
        category: 'destinations',
        config: { connectionId: '3', database: 'dw', table: 'fact_all' },
      },
    ],
    edges: [
      { id: 'e1', source: 's1', target: 'u1' },
      { id: 'e2', source: 's2', target: 'u1' },
      { id: 'e3', source: 's3', target: 'u1' },
      { id: 'e4', source: 'u1', target: 'd1' },
    ],
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.sourceObjects.length, 3);
  assert.equal(plan.sourceObjects[0].schema, 'dbo');
  assert.equal(plan.sourceObjects[0].driver, 'adbc');
  assert.deepEqual(plan.sourceObjects[0].selectedColumns, ['CustomerID', 'Name']);
  assert.equal(plan.sourceObjects[1].schema, 'Sales');
  assert.equal(plan.sourceObjects[1].connectionId, 1);
  assert.equal(plan.sourceObjects[1].driver, 'pyodbc');
  assert.equal(plan.sourceObjects[2].sourceType, 'postgresql');
  assert.equal(plan.sourceObjects[2].objectType, 'view');
  assert.equal(plan.sourceObjects[2].connectionId, 2);

  // Unsupported driver and extraction mode should fail validation
  const invalidDriver = validatePipelineGraph({
    nodes: [
      {
        id: 'bad_drv',
        componentId: 'src_postgresql',
        label: 'Bad Driver',
        category: 'sources',
        config: { connectionId: '2', database: 'Billing', schema: 'public', table: 'Payments', driver: 'pyodbc', extractionMode: 'full' },
      },
    ],
    edges: [],
  });
  assert.equal(invalidDriver.valid, false);
  assert.ok(invalidDriver.issues.some((i) => i.code === 'UNSUPPORTED_DRIVER'));

  const invalidMode = validatePipelineGraph({
    nodes: [
      {
        id: 'bad_mode',
        componentId: 'src_clickhouse',
        label: 'Bad Mode',
        category: 'sources',
        config: { connectionId: '3', database: 'dw', schema: 'default', table: 'events', driver: 'clickhouse-connect', extractionMode: 'incremental' },
      },
    ],
    edges: [],
  });
  assert.equal(invalidMode.valid, false);
  assert.ok(invalidMode.issues.some((i) => i.code === 'UNSUPPORTED_EXTRACTION_MODE'));
});

test('timeline component registers in transformations and validates chronological configuration', () => {
  const def = getComponentById('tr_timeline');
  assert.ok(def);
  assert.equal(def.name, 'Timeline');
  assert.equal(def.category, 'transformations');
  assert.equal(def.icon, 'GanttChart');
  assert.equal(
    def.shortDescription,
    'Organize, filter, and process records based on chronological information.',
  );

  const validGraph = {
    nodes: [
      {
        id: 's1',
        componentId: 'src_sqlserver',
        label: 'Orders',
        category: 'sources' as const,
        config: { connectionId: '1', database: 'ERP', schema: 'dbo', table: 'Orders', driver: 'adbc', extractionMode: 'full' },
      },
      {
        id: 'tl1',
        componentId: 'tr_timeline',
        label: 'Order Timeline',
        category: 'transformations' as const,
        config: {
          dateColumn: 'order_date',
          sortOrder: 'desc',
          interval: 'month',
          groupByInterval: true,
          startDate: '2026-01-01',
          endDate: '2026-12-31',
          nullHandling: 'quarantine',
        },
      },
      {
        id: 'd1',
        componentId: 'dst_clickhouse',
        label: 'DW',
        category: 'destinations' as const,
        config: { connectionId: '2', database: 'dw', table: 'orders_monthly' },
      },
    ],
    edges: [
      { id: 'e1', source: 's1', target: 'tl1' },
      { id: 'e2', source: 'tl1', target: 'd1' },
    ],
  };

  const validRes = validatePipelineGraph(validGraph);
  assert.equal(validRes.valid, true);
  assert.deepEqual(validRes.executionOrder, ['s1', 'tl1', 'd1']);
  const plan = compileExecutionPlan(validGraph);
  assert.equal(plan.valid, true);
  assert.equal(plan.steps.length, 3);

  const invalidRes = validatePipelineGraph({
    nodes: [
      {
        id: 'tl_bad_1',
        componentId: 'tr_timeline',
        label: 'Bad Timeline 1',
        category: 'transformations',
        config: {
          dateColumn: '   ',
          sortOrder: 'sideways',
          interval: 'none',
          groupByInterval: true,
          nullHandling: 'ignore',
          startDate: 'not-a-date',
          endDate: 'also-invalid',
        },
      },
      {
        id: 'tl_bad_2',
        componentId: 'tr_timeline',
        label: 'Bad Timeline 2',
        category: 'transformations',
        config: {
          dateColumn: 'event_at',
          sortOrder: 'asc',
          interval: 'decade',
          groupByInterval: false,
          nullHandling: 'last',
          startDate: '2026-12-31',
          endDate: '2026-01-01',
        },
      },
    ],
    edges: [],
  });
  assert.equal(invalidRes.valid, false);
  const codes = new Set(invalidRes.issues.map((i) => i.code));
  assert.equal(codes.has('TIMELINE_MISSING_DATE_COLUMN'), true);
  assert.equal(codes.has('TIMELINE_INVALID_SORT_ORDER'), true);
  assert.equal(codes.has('TIMELINE_INVALID_INTERVAL'), true);
  assert.equal(codes.has('TIMELINE_GROUP_REQUIRES_INTERVAL'), true);
  assert.equal(codes.has('TIMELINE_INVALID_NULL_HANDLING'), true);
  assert.equal(codes.has('TIMELINE_INVALID_START_DATE'), true);
  assert.equal(codes.has('TIMELINE_INVALID_END_DATE'), true);
  assert.equal(codes.has('TIMELINE_INVALID_DATE_RANGE'), true);
});

