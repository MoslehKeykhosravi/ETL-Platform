import assert from 'node:assert/strict';
import test from 'node:test';
import {
  diffTableSchemas,
  evaluateDataContract,
  extractLineageFromTransformSteps,
  parseSqlColumnLineage,
  traceColumnImpact,
  type DataContractDTO,
} from './phase5-governance.ts';
import type { MetadataAssetDTO, SchemaChangeDTO } from '../types/platform.ts';

test('parseSqlColumnLineage extracts aliases, casts, expressions, and joins safely', () => {
  const sql = `
    SELECT
      e.EmployeeID,
      UPPER(TRIM(e.FullName)) AS full_name_clean,
      CAST(s.NetAmountEUR AS DECIMAL(18,2)) AS net_amount,
      COALESCE(s.TaxEUR, 0) + s.NetAmountEUR AS gross_amount
    FROM ERP_PROD.dbo.EmployeeMaster e
    INNER JOIN ERP_PROD.dbo.FactBatchSales s ON e.EmployeeID = s.EmployeeID
  `;
  const result = parseSqlColumnLineage(sql, 'analytics_dw.fact_sales_enriched');
  assert.equal(result.error, undefined);
  assert.deepEqual(result.sourceTables, [
    'ERP_PROD.dbo.EmployeeMaster',
    'ERP_PROD.dbo.FactBatchSales',
  ]);
  assert.ok(result.edges.some((e) => e.targetColumn === 'EmployeeID' && e.transformType === 'direct'));
  assert.ok(
    result.edges.some(
      (e) =>
        e.targetColumn === 'full_name_clean' &&
        e.sourceColumn === 'FullName' &&
        e.transformType === 'string_clean',
    ),
  );
  assert.ok(
    result.edges.some(
      (e) => e.targetColumn === 'net_amount' && e.sourceColumn === 'NetAmountEUR' && e.transformType === 'cast',
    ),
  );
  const grossRefs = result.edges.filter((e) => e.targetColumn === 'gross_amount');
  assert.equal(grossRefs.length, 2);
});

test('parseSqlColumnLineage blocks mutating SQL statements', () => {
  const result = parseSqlColumnLineage('DELETE FROM users WHERE id = 1', 'target');
  assert.ok(result.error);
  assert.equal(result.edges.length, 0);
});

test('extractLineageFromTransformSteps tracks renames, casts, and drops', () => {
  const edges = extractLineageFromTransformSteps(
    'dbo.EmployeeMaster',
    'dim_employee',
    ['EmployeeID', 'FullName', 'TempCol'],
    [
      { op: 'drop_columns', columns: ['TempCol'] },
      { op: 'rename', mapping: { FullName: 'employee_name' } },
      { op: 'cast', column: 'EmployeeID', dataType: 'BIGINT' },
    ],
    'ERP_EMP',
  );
  assert.equal(edges.length, 2);
  assert.ok(edges.some((e) => e.targetColumn === 'employee_name' && e.sourceColumn === 'FullName'));
  assert.ok(edges.some((e) => e.targetColumn === 'EmployeeID' && e.transformType === 'cast'));

  const impact = traceColumnImpact(edges, 'dbo.EmployeeMaster', 'FullName');
  assert.equal(impact.downstream.length, 1);
  assert.equal(impact.downstream[0]?.targetColumn, 'employee_name');
});

test('diffTableSchemas classifies compatible, warning, and breaking changes', () => {
  const prev = [
    { name: 'id', dataType: 'INT', nullable: false, primaryKey: true },
    { name: 'amount', dataType: 'DECIMAL(12,2)', nullable: true, primaryKey: false },
    { name: 'legacy_code', dataType: 'VARCHAR(10)', nullable: true, primaryKey: false },
  ];
  const curr = [
    { name: 'id', dataType: 'BIGINT', nullable: false, primaryKey: true },
    { name: 'amount', dataType: 'TEXT', nullable: true, primaryKey: false },
    { name: 'notes', dataType: 'VARCHAR(200)', nullable: true, primaryKey: false },
  ];
  const drifts = diffTableSchemas(prev, curr);
  assert.equal(drifts.find((d) => d.columnName === 'id')?.severity, 'warning');
  assert.equal(drifts.find((d) => d.columnName === 'amount')?.severity, 'breaking');
  assert.equal(drifts.find((d) => d.columnName === 'legacy_code')?.severity, 'breaking');
  assert.equal(drifts.find((d) => d.columnName === 'notes')?.severity, 'compatible');
});

test('evaluateDataContract flags violated contracts on breaking drift and SLA breach', () => {
  const nowMs = Date.parse('2026-12-20T12:00:00Z');
  const contract: DataContractDTO = {
    id: 'ctr_1',
    name: 'Clinical Samples Contract',
    owner: 'R&D Data Ops',
    producerTeam: 'Clinical Systems',
    consumerTeam: 'R&D Compliance',
    targetTable: 'public.lab_samples',
    enforcementMode: 'block_pipeline',
    maxFreshnessMinutes: 30,
    minRowCount: 1000,
    blockOnBreakingDrift: true,
    requiredColumns: [
      { name: 'sample_uuid', dataType: 'UUID', nullable: false, primaryKey: true },
      { name: 'assay_result', dataType: 'NUMERIC(12,4)', nullable: true },
    ],
    enabled: true,
    lastEvaluation: null,
    createdAt: '2026-12-01T00:00:00Z',
  };
  const assets: MetadataAssetDTO[] = [
    {
      id: 3,
      tenantId: 2,
      connectionId: 3,
      databaseName: 'clinical_ops',
      schemaName: 'public',
      tableName: 'lab_samples',
      assetType: 'table',
      columnsJson: [
        { name: 'sample_uuid', dataType: 'UUID', nullable: false, primaryKey: true },
        { name: 'assay_result', dataType: 'TEXT', nullable: true, primaryKey: false },
      ],
      rowCountEstimate: 3180000,
      sizeMb: 860,
      sensitivity: 'restricted',
      owner: 'Clinical Ops',
      domain: 'R&D',
      qualityStatus: 'failed',
      lastSyncedAt: '2026-12-20T10:00:00Z',
    },
  ];
  const drift: SchemaChangeDTO[] = [
    {
      id: 1,
      tenantId: 2,
      connectionId: 3,
      databaseName: 'clinical_ops',
      schemaName: 'public',
      tableName: 'lab_samples',
      columnName: 'assay_result',
      changeType: 'type_changed',
      previousDefinition: 'NUMERIC(12,4)',
      newDefinition: 'TEXT',
      severity: 'breaking',
      resolutionStatus: 'blocked',
      detectedAt: '2026-12-20T11:00:00Z',
    },
  ];

  const result = evaluateDataContract(contract, assets, [], drift, nowMs);
  assert.equal(result.status, 'violated');
  assert.ok(result.checks.some((c) => c.check === 'freshness_sla' && c.status === 'failed'));
  assert.ok(result.checks.some((c) => c.check === 'breaking_schema_drift' && c.status === 'failed'));
  assert.ok(result.checks.some((c) => c.check === 'column:assay_result:type' && c.status === 'failed'));
});
