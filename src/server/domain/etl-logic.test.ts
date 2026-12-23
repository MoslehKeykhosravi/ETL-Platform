import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canCommitWatermark,
  classifySchemaChangeSeverity,
  defaultStrategiesForPipelineType,
  hasPermission,
  validateStrategyConfiguration,
} from './etl-logic';

test('defaultStrategiesForPipelineType keeps incremental drafts on watermark upsert', () => {
  assert.deepEqual(defaultStrategiesForPipelineType('incremental'), {
    extractionStrategy: 'watermark',
    loadStrategy: 'upsert',
  });
  assert.deepEqual(defaultStrategiesForPipelineType('full'), {
    extractionStrategy: 'full',
    loadStrategy: 'replace',
  });
  assert.deepEqual(defaultStrategiesForPipelineType('cdc'), {
    extractionStrategy: 'cdc',
    loadStrategy: 'upsert',
  });
});

test('validateStrategyConfiguration requires watermark column for incremental strategies', () => {
  const invalid = validateStrategyConfiguration({
    extractionStrategy: 'watermark',
    watermarkColumn: '',
    loadStrategy: 'append',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((e) => e.includes('watermark')));

  const valid = validateStrategyConfiguration({
    extractionStrategy: 'composite_watermark',
    watermarkColumn: 'updated_at',
    primaryKeyColumn: 'employee_id',
    loadStrategy: 'upsert',
  });
  assert.equal(valid.valid, true);
});

test('classifySchemaChangeSeverity distinguishes compatible, warning, and breaking changes', () => {
  assert.equal(classifySchemaChangeSeverity('column_added', true), 'compatible');
  assert.equal(classifySchemaChangeSeverity('column_added', false), 'warning');
  assert.equal(classifySchemaChangeSeverity('type_changed'), 'warning');
  assert.equal(classifySchemaChangeSeverity('column_removed'), 'breaking');
  assert.equal(classifySchemaChangeSeverity('pk_changed'), 'breaking');
});

test('canCommitWatermark prevents backward regression and uncommitted reconciliation', () => {
  assert.equal(
    canCommitWatermark({
      executionStatus: 'failed',
      reconciled: true,
      previousWatermark: '2026-01-01',
      nextWatermark: '2026-01-02',
    }).allowed,
    false,
  );
  assert.equal(
    canCommitWatermark({
      executionStatus: 'succeeded',
      reconciled: false,
      previousWatermark: '2026-01-01',
      nextWatermark: '2026-01-02',
    }).allowed,
    false,
  );
  assert.equal(
    canCommitWatermark({
      executionStatus: 'succeeded',
      reconciled: true,
      previousWatermark: '2026-02-01',
      nextWatermark: '2026-01-15',
    }).allowed,
    false,
  );
  assert.equal(
    canCommitWatermark({
      executionStatus: 'succeeded',
      reconciled: true,
      previousWatermark: '2026-01-01',
      nextWatermark: '2026-01-02',
    }).allowed,
    true,
  );
});

test('RBAC matrix restricts sensitive actions by role', () => {
  assert.equal(hasPermission('platform_admin', 'tenant:manage'), true);
  assert.equal(hasPermission('data_engineer', 'tenant:manage'), false);
  assert.equal(hasPermission('data_engineer', 'pipeline:publish'), true);
  assert.equal(hasPermission('auditor', 'audit:read'), true);
  assert.equal(hasPermission('auditor', 'pipeline:write'), false);
});
