import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareSchemas,
  computeIncrementalOverlapWindow,
  deduplicateOverlapRows,
  evaluateBackpressure,
  evaluateVolumeAnomaly,
  getDestinationIdempotencyRule,
  runPromotionPreflight,
  validatePluginCompatibility,
} from './phase11-engine.ts';

test('incremental overlap window recovers late-arriving rows, deduplicates, and blocks unsafe watermark advance', () => {
  const blocked = computeIncrementalOverlapWindow({
    lastCommittedWatermark: '2026-12-20T04:00:00Z',
    overlapMinutes: 15,
    stagedAndVerified: false,
    candidateWatermark: '2026-12-20T06:00:00Z',
  });
  assert.equal(blocked.effectiveStart, '2026-12-20T03:45:00.000Z');
  assert.equal(blocked.safeToAdvance, false);

  const regress = computeIncrementalOverlapWindow({
    lastCommittedWatermark: '2026-12-20T04:00:00Z',
    overlapMinutes: 15,
    stagedAndVerified: true,
    candidateWatermark: '2026-12-20T03:00:00Z',
  });
  assert.equal(regress.safeToAdvance, false);

  const dedup = deduplicateOverlapRows(
    [
      { id: 1, updated: '2026-12-20T03:50:00Z', amt: 10 },
      { id: 1, updated: '2026-12-20T04:10:00Z', amt: 25 },
      { id: 2, updated: '2026-12-20T04:05:00Z', amt: 40 },
    ],
    ['id'],
    'updated',
  );
  assert.equal(dedup.rows.length, 2);
  assert.equal(dedup.deduplicatedCount, 1);
  assert.equal(dedup.rows.find((r) => r.id === 1)?.amt, 25);
});

test('schema evolution detects renames, additions, drops, type changes without auto-dropping columns', () => {
  const diff = compareSchemas(
    [
      { name: 'id', dataType: 'BIGINT', nullable: false, primaryKey: true },
      { name: 'amount_eur', dataType: 'DECIMAL(18,2)', nullable: false, precision: 18, scale: 2 },
      { name: 'notes', dataType: 'TEXT', nullable: true },
    ],
    [
      { name: 'id', dataType: 'BIGINT', nullable: false, primaryKey: true },
      { name: 'amount_usd', dataType: 'DECIMAL(18,2)', nullable: false, precision: 18, scale: 2 },
      { name: 'legacy_flag', dataType: 'BOOLEAN', nullable: true },
    ],
  );
  assert.ok(diff.changes.some((c) => c.kind === 'renamed_candidate' && c.classification === 'requires_mapping'));
  assert.ok(diff.changes.some((c) => c.kind === 'added' && c.column === 'notes' && c.classification === 'compatible'));
  assert.ok(diff.changes.some((c) => c.kind === 'removed' && c.column === 'legacy_flag' && c.destructive === true));
  assert.equal(diff.safeAutoApply, false);

  const breaking = compareSchemas(
    [{ name: 'assay', dataType: 'TEXT', nullable: true }],
    [{ name: 'assay', dataType: 'NUMERIC(12,4)', nullable: true }],
  );
  assert.equal(breaking.classification, 'incompatible');
});

test('backpressure, idempotency rules, and observability anomaly detector enforce safety policies', () => {
  const bp = evaluateBackpressure({
    queueDepth: 15,
    maxQueueDepth: 16,
    memoryUsedMb: 3600,
    memoryLimitMb: 4096,
    configuredBatchSize: 50000,
  });
  assert.equal(bp.throttle, true);
  assert.ok(bp.recommendedBatchSize < 50000);

  assert.equal(getDestinationIdempotencyRule('upsert').retrySafe, true);
  assert.equal(getDestinationIdempotencyRule('append').retrySafe, false);

  const anomaly = evaluateVolumeAnomaly({
    datasetName: 'dbo.FactBatchSales',
    currentRowCount: 500,
    historicalRowCounts: [98000, 100000, 102000, 99500],
  });
  assert.equal(anomaly.anomalyFlag, true);
  assert.equal(anomaly.severity, 'warning');
  assert.equal(anomaly.baselineRowCount, 99750);
});

test('plugin compatibility and promotion preflight enforce engine versions and secret isolation', () => {
  const dep = validatePluginCompatibility(
    {
      componentId: 'old_tx',
      version: '0.9.0',
      category: 'transformations',
      displayName: 'Old',
      description: '',
      inputSchema: {},
      outputSchema: {},
      configSchema: {},
      dependencies: [],
      executionModes: ['batch'],
      resourceHints: {},
      minEngineVersion: '1.0.0',
      deprecated: true,
      deprecationMessage: 'Migrate to Polars',
      sourceType: 'example_plugin',
    },
    '1.2.0',
  );
  assert.equal(dep.compatible, true);
  assert.equal(dep.warnings.length, 1);

  const blocked = runPromotionPreflight({
    fromEnvironment: 'staging',
    toEnvironment: 'production',
    pipelineVersion: 3,
    isPublishedImmutable: true,
    referencedConnectionIds: [1],
    targetConnectionMappings: {},
    containsInlineSecrets: true,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.secretsExcluded, false);
  assert.ok(blocked.blockers.length >= 2);
});
