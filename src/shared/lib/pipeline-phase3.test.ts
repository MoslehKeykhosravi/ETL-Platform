import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PIPELINE_TEMPLATES,
  buildBackfillWindows,
  diffPipelineVersions,
  summarizeVersionDiff,
} from './pipeline-phase3.ts';

test('diffPipelineVersions detects breaking, warning, and compatible changes', () => {
  const base = {
    sourceTable: 'dbo.orders_v1',
    extractionStrategy: 'watermark',
    watermarkColumn: 'updated_at',
    batchSize: 25000,
    tags: ['erp'],
  };
  const next = {
    sourceTable: 'dbo.orders_v2',
    extractionStrategy: 'watermark',
    watermarkColumn: 'modified_at',
    batchSize: 50000,
    scheduleCron: '0 * * * *',
    tags: ['erp'],
  };

  const diff = diffPipelineVersions(base, next);
  const byField = new Map(diff.map((d) => [d.field, d]));
  assert.equal(byField.get('sourceTable')?.status, 'changed');
  assert.equal(byField.get('sourceTable')?.impact, 'breaking');
  assert.equal(byField.get('watermarkColumn')?.status, 'changed');
  assert.equal(byField.get('watermarkColumn')?.impact, 'warning');
  assert.equal(byField.get('batchSize')?.status, 'changed');
  assert.equal(byField.get('batchSize')?.impact, 'compatible');
  assert.equal(byField.get('scheduleCron')?.status, 'added');
  assert.equal(byField.get('extractionStrategy')?.status, 'unchanged');

  const summary = summarizeVersionDiff(diff);
  assert.equal(summary.breaking, 1);
  assert.equal(summary.warning, 2);
  assert.equal(summary.added, 1);
  assert.equal(summary.changed, 3);
});

test('buildBackfillWindows splits half-open ranges and guards limits', () => {
  const daily = buildBackfillWindows({
    windowStart: '2026-12-01T00:00:00Z',
    windowEnd: '2026-12-04T00:00:00Z',
    granularity: 'daily',
  });
  assert.equal(daily.valid, true);
  assert.equal(daily.chunks.length, 3);
  assert.equal(daily.chunks[0].windowStart, '2026-12-01T00:00:00Z');
  assert.equal(daily.chunks[0].windowEnd, '2026-12-02T00:00:00Z');
  assert.equal(daily.chunks[2].windowEnd, '2026-12-04T00:00:00Z');

  const monthly = buildBackfillWindows({
    windowStart: '2026-09-15T00:00:00Z',
    windowEnd: '2026-11-10T00:00:00Z',
    granularity: 'monthly',
  });
  assert.equal(monthly.valid, true);
  assert.equal(monthly.chunks.length, 3);
  assert.equal(monthly.chunks[0].partitionKey, '202609');
  assert.equal(monthly.chunks[1].windowStart, '2026-10-01T00:00:00Z');
  assert.equal(monthly.chunks[2].windowEnd, '2026-11-10T00:00:00Z');

  const invalid = buildBackfillWindows({
    windowStart: '2026-12-10T00:00:00Z',
    windowEnd: '2026-12-01T00:00:00Z',
    granularity: 'single',
  });
  assert.equal(invalid.valid, false);

  const tooLarge = buildBackfillWindows({
    windowStart: '2025-01-01T00:00:00Z',
    windowEnd: '2025-06-01T00:00:00Z',
    granularity: 'daily',
  });
  assert.equal(tooLarge.valid, false);
});

test('PIPELINE_TEMPLATES includes valid metadata-driven blueprints', () => {
  assert.ok(PIPELINE_TEMPLATES.length >= 6);
  const ids = new Set(PIPELINE_TEMPLATES.map((t) => t.id));
  assert.equal(ids.size, PIPELINE_TEMPLATES.length);
  for (const tpl of PIPELINE_TEMPLATES) {
    assert.ok(tpl.batchSize >= 1000);
    assert.ok(tpl.parallelism >= 1);
    assert.ok(tpl.sourceHint.length > 0 && tpl.destinationHint.length > 0);
  }
});
