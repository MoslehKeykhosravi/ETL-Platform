import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPONENT_REGISTRY,
  RUNTIME_PACKAGES,
  compareSemver,
  getComponentById,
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
