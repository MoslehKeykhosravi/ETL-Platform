import assert from 'node:assert/strict';
import test from 'node:test';
import { hasPermission } from './etl-logic.ts';
import { compileExecutionPlan, validatePipelineGraph } from './dag-engine.ts';
import {
  estimateNextRunAt,
  formatScheduleRuntime,
  formatScheduleType,
} from './schedule-logic.ts';
import { validateCustomSqlReadOnly } from '../infrastructure/worker-client.ts';

test('workspace:read permission is granted to all standard roles while admin actions stay restricted', () => {
  for (const role of [
    'platform_admin',
    'tenant_admin',
    'data_engineer',
    'operator',
    'data_analyst',
    'data_steward',
    'auditor',
  ] as const) {
    assert.equal(hasPermission(role, 'workspace:read'), true, `${role} should have workspace:read`);
  }
  assert.equal(hasPermission('data_analyst', 'tenant:manage'), false);
  assert.equal(hasPermission('tenant_admin', 'tenant:manage'), false);
  assert.equal(hasPermission('platform_admin', 'tenant:manage'), true);
});

test('validateCustomSqlReadOnly accepts SELECT/WITH and rejects mutations or stacked statements', () => {
  assert.equal(validateCustomSqlReadOnly('SELECT OrderID, Total FROM dbo.Orders').valid, true);
  assert.equal(validateCustomSqlReadOnly('WITH cte AS (SELECT 1 AS a) SELECT * FROM cte').valid, true);
  assert.equal(validateCustomSqlReadOnly('DELETE FROM dbo.Orders').valid, false);
  assert.equal(validateCustomSqlReadOnly('DROP TABLE dbo.Orders').valid, false);
  assert.equal(validateCustomSqlReadOnly('SELECT 1; DROP TABLE dbo.Orders').valid, false);
  assert.equal(validateCustomSqlReadOnly('').valid, false);
});

test('DAG engine validates tr_join inputs, join types, and compiles joinSpec', () => {
  const missingSecondInput = validatePipelineGraph({
    nodes: [
      { id: 's1', componentId: 'src_sqlserver', label: 'Orders', category: 'sources', config: { connectionId: '1', database: 'ERP', table: 'Orders' } },
      { id: 'j1', componentId: 'tr_join', label: 'Join', category: 'transformations', config: { joinType: 'INNER', conditions: [{ leftColumn: 'CustomerID', operator: '=', rightColumn: 'ID' }] } },
    ],
    edges: [{ id: 'e1', source: 's1', target: 'j1' }],
  });
  assert.equal(missingSecondInput.valid, false);
  assert.equal(missingSecondInput.issues.some((i) => i.code === 'JOIN_NEEDS_TWO_INPUTS'), true);

  const validJoinPlan = compileExecutionPlan({
    nodes: [
      { id: 's1', componentId: 'src_sqlserver', label: 'Orders', category: 'sources', config: { connectionId: '1', database: 'ERP', table: 'Orders' } },
      { id: 's2', componentId: 'src_sqlserver', label: 'Customers', category: 'sources', config: { connectionId: '1', database: 'ERP', table: 'Customers' } },
      { id: 'j1', componentId: 'tr_join', label: 'Join Orders & Customers', category: 'transformations', config: { joinType: 'LEFT', leftInputId: 's1', rightInputId: 's2', conditions: [{ leftColumn: 'CustomerID', operator: '=', rightColumn: 'ID' }] } },
      { id: 'd1', componentId: 'dst_postgresql', label: 'DW', category: 'destinations', config: { connectionId: '2', database: 'dw', table: 'fact_orders' } },
    ],
    edges: [
      { id: 'e1', source: 's1', target: 'j1' },
      { id: 'e2', source: 's2', target: 'j1' },
      { id: 'e3', source: 'j1', target: 'd1' },
    ],
  });
  assert.equal(validJoinPlan.valid, true);
  const joinStep = validJoinPlan.steps.find((s) => s.nodeId === 'j1');
  assert.equal(joinStep?.joinSpec?.joinType, 'LEFT');
  assert.equal(joinStep?.joinSpec?.leftInputId, 's1');
  assert.equal(joinStep?.joinSpec?.rightInputId, 's2');
});

test('schedule formatting and next-run estimation produce readable labels', () => {
  assert.equal(formatScheduleType({ mode: 'interval', intervalMinutes: 60 }), 'Hourly');
  assert.equal(formatScheduleType({ mode: 'interval', intervalMinutes: 15 }), 'Every 15 Minutes');
  assert.equal(formatScheduleType({ mode: 'cron', intervalMinutes: null }), 'Custom Schedule');
  assert.equal(
    formatScheduleRuntime({
      mode: 'daily',
      intervalMinutes: null,
      runAtTime: '03:30',
      dayOfWeek: null,
      dayOfMonth: null,
      oneTimeAt: null,
      cronExpression: null,
      timezone: 'Europe/Berlin',
    }),
    '03:30 Europe/Berlin',
  );
  const now = new Date('2026-05-01T01:00:00.000Z');
  const next = estimateNextRunAt(
    {
      enabled: true,
      mode: 'daily',
      intervalMinutes: null,
      runAtTime: '03:30',
      dayOfWeek: null,
      dayOfMonth: null,
      oneTimeAt: null,
    },
    now,
  );
  assert.equal(next, '2026-05-01T03:30:00.000Z');
});
