import assert from 'node:assert/strict';
import test from 'node:test';
import { CANONICAL_TABLE_COUNT, CANONICAL_TABLE_NAMES } from '../database';
import { isBlockedOutboundAddress } from '../infrastructure/connectivity';
import {
  dispatchCancelToWorker,
  dispatchExecutionToWorker,
  type ExecutionSpecV2Payload,
} from '../infrastructure/worker-client';
import { buildImmutablePipelineSnapshot } from '../modules/pipelines/repository';

const SAMPLE_V2_SPEC: ExecutionSpecV2Payload = {
  schemaVersion: '2.0',
  executionCode: 'exec-orders-20261221-ab12',
  tenantId: 1,
  pipelineId: 10,
  pipelineVersionNumber: 3,
  extractionStrategy: 'watermark',
  loadStrategy: 'upsert',
  sourceTable: 'dbo.orders',
  destinationTable: 'analytics.orders',
  watermarkColumn: 'updated_at',
  primaryKeyColumn: 'order_id',
  batchSize: 25000,
  parallelism: 2,
  dag: {
    nodes: [{ id: 'src-1', type: 'source' }, { id: 'dst-1', type: 'destination' }],
    edges: [{ id: 'e-1', source: 'src-1', target: 'dst-1' }],
    executionPlan: { layers: [['src-1'], ['dst-1']] },
  },
  limits: {
    maxWorkers: 4,
    memoryLimitMb: 4096,
    maxBatchSize: 100000,
    executionTimeoutSeconds: 1800,
    backpressureQueueMax: 16,
  },
  callbackUrl: 'https://control.example.com/api/internal/v1/executions/exec-orders-20261221-ab12/events',
};

test('CANONICAL_TABLE_COUNT includes baseline, enterprise, phase11, tenant-scoped governance, durable queue, tags, and worker identities tables', () => {
  assert.equal(CANONICAL_TABLE_COUNT, 43);
  assert.equal(CANONICAL_TABLE_NAMES.length, 43);
  for (const required of [
    'alert_channels',
    'data_contracts',
    'cdc_streams',
    'git_repositories',
    'promotion_requests',
    'pipeline_graphs',
    'extraction_checkpoints',
    'quarantined_records',
    'execution_jobs',
    'worker_identities',
    'tags',
    'entity_tags',
  ] as const) {
    assert.ok(CANONICAL_TABLE_NAMES.includes(required), `missing ${required}`);
  }
});

test('isBlockedOutboundAddress blocks IPv4 private, metadata, IPv6 ULA, and IPv4-mapped IPv6 addresses', () => {
  const blocked = [
    'localhost',
    'sub.localhost',
    'metadata.google.internal',
    '127.0.0.1',
    '10.0.0.5',
    '192.168.1.10',
    '172.16.0.1',
    '169.254.169.254',
    '::1',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:10.0.0.1',
  ];
  for (const host of blocked) {
    assert.equal(isBlockedOutboundAddress(host), true, `expected ${host} to be blocked`);
  }
  assert.equal(isBlockedOutboundAddress('db.public.example.com'), false);
  assert.equal(isBlockedOutboundAddress('8.8.8.8'), false);
});

test('buildImmutablePipelineSnapshot preserves all metadata and connection references', () => {
  const snapshot = buildImmutablePipelineSnapshot({
    name: 'Orders Sync',
    description: 'Incremental orders load',
    pipelineType: 'incremental',
    environment: 'production',
    owner: 'data-platform',
    tags: ['tier-1', 'orders'],
    sourceConnectionId: 4,
    destinationConnectionId: 7,
    sourceTable: 'dbo.orders',
    destinationTable: 'analytics.orders',
    extractionStrategy: 'watermark',
    watermarkColumn: 'updated_at',
    primaryKeyColumn: 'order_id',
    loadStrategy: 'upsert',
    batchSize: 50000,
    parallelism: 4,
    scheduleCron: '0 * * * *',
  });
  assert.equal(snapshot['name'], 'Orders Sync');
  assert.equal(snapshot['description'], 'Incremental orders load');
  assert.equal(snapshot['pipelineType'], 'incremental');
  assert.equal(snapshot['environment'], 'production');
  assert.equal(snapshot['owner'], 'data-platform');
  assert.deepEqual(snapshot['tags'], ['tier-1', 'orders']);
  assert.equal(snapshot['sourceConnectionId'], 4);
  assert.equal(snapshot['destinationConnectionId'], 7);
});

test('dispatchExecutionToWorker handles unconfigured URL, fails closed without token, and sends v2 payload with Bearer auth', async () => {
  const prevUrl = process.env['ETL_WORKER_API_URL'];
  const prevLegacyUrl = process.env['ETL_WORKER_URL'];
  const prevToken = process.env['ETL_WORKER_API_TOKEN'];

  try {
    delete process.env['ETL_WORKER_API_URL'];
    delete process.env['ETL_WORKER_URL'];
    delete process.env['ETL_WORKER_API_TOKEN'];

    const unconfigured = await dispatchExecutionToWorker(SAMPLE_V2_SPEC);
    assert.equal(unconfigured.dispatched, false);
    assert.equal(unconfigured.dispatchStatus, 'worker_not_configured');

    process.env['ETL_WORKER_API_URL'] = 'https://worker.internal:8080/';
    const missingToken = await dispatchExecutionToWorker(SAMPLE_V2_SPEC);
    assert.equal(missingToken.dispatched, false);
    assert.equal(missingToken.dispatchStatus, 'misconfigured_missing_token');

    process.env['ETL_WORKER_API_TOKEN'] = 'super-secret-worker-token';
    let seenUrl = '';
    let seenAuth = '';
    let seenBody = '';
    const mockFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenAuth = String((init?.headers as Record<string, string>)?.['Authorization'] ?? '');
      seenBody = String(init?.body ?? '');
      return new Response(JSON.stringify({ worker_id: 'python-worker-01' }), { status: 202 });
    };

    const ok = await dispatchExecutionToWorker(SAMPLE_V2_SPEC, { fetchImpl: mockFetch });
    assert.equal(ok.dispatched, true);
    assert.equal(ok.dispatchStatus, 'dispatched');
    assert.equal(ok.workerId, 'python-worker-01');
    assert.equal(seenUrl, 'https://worker.internal:8080/v2/executions');
    assert.equal(seenAuth, 'Bearer super-secret-worker-token');
    const parsed = JSON.parse(seenBody) as ExecutionSpecV2Payload;
    assert.equal(parsed.schemaVersion, '2.0');
    assert.equal(parsed.dag?.nodes.length, 2);

    const cancelRes = await dispatchCancelToWorker(SAMPLE_V2_SPEC.executionCode, {
      fetchImpl: async () => new Response('{}', { status: 200 }),
    });
    assert.equal(cancelRes.ok, true);

    const failing = await dispatchExecutionToWorker(SAMPLE_V2_SPEC, {
      fetchImpl: async () => new Response('boom', { status: 503 }),
    });
    assert.equal(failing.dispatched, false);
    assert.equal(failing.dispatchStatus, 'dispatch_failed');
    assert.match(failing.detail, /HTTP 503/);
  } finally {
    if (prevUrl === undefined) delete process.env['ETL_WORKER_API_URL'];
    else process.env['ETL_WORKER_API_URL'] = prevUrl;
    if (prevLegacyUrl === undefined) delete process.env['ETL_WORKER_URL'];
    else process.env['ETL_WORKER_URL'] = prevLegacyUrl;
    if (prevToken === undefined) delete process.env['ETL_WORKER_API_TOKEN'];
    else process.env['ETL_WORKER_API_TOKEN'] = prevToken;
  }
});
