import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dispatchExecutionToWorker,
  dispatchQuarantineReprocessToWorker,
  fetchWorkerRuntimeInfo,
  testConnectionViaWorker,
} from '../infrastructure/worker-client';
import { computeRetryBackoffSeconds } from '../modules/executions/queue';
import { maskSecretTarget } from '../modules/governance/tenant-repo';
import { decryptSecret, encryptSecret } from '../security/crypto';

test('computeRetryBackoffSeconds grows exponentially and caps at 300s', () => {
  assert.equal(computeRetryBackoffSeconds(0), 15);
  assert.equal(computeRetryBackoffSeconds(1), 15);
  assert.equal(computeRetryBackoffSeconds(2), 30);
  assert.equal(computeRetryBackoffSeconds(3), 60);
  assert.equal(computeRetryBackoffSeconds(4), 120);
  assert.equal(computeRetryBackoffSeconds(5), 240);
  assert.equal(computeRetryBackoffSeconds(6), 300);
  assert.equal(computeRetryBackoffSeconds(20), 300);
});

test('maskSecretTarget redacts alert webhook paths, emails, and tokens', () => {
  assert.equal(
    maskSecretTarget('https://hooks.slack.com/services/T000/B000/SECRETKEY99'),
    'https://hooks.slack.com...EY99',
  );
  assert.equal(maskSecretTarget('ops-team@example.com'), 'op***@example.com');
  assert.equal(maskSecretTarget('super-secret-token'), 'sup***en');
  assert.equal(maskSecretTarget('abc'), '***');
});

test('AES-256-GCM supports multi-version key rotation and fails closed for unknown keyVersion', () => {
  const prevKey = process.env['SECRET_ENCRYPTION_KEY'];
  const prevVer = process.env['SECRET_ENCRYPTION_KEY_VERSION'];
  const prevOld = process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'];

  const keyV1 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const keyV2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

  try {
    process.env['SECRET_ENCRYPTION_KEY'] = keyV1;
    process.env['SECRET_ENCRYPTION_KEY_VERSION'] = '1';
    delete process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'];

    const envV1 = encryptSecret('db-password-v1');
    assert.equal(envV1.keyVersion, 1);

    // Rotate to key version 2 while keeping v1 in PREVIOUS_KEYS.
    process.env['SECRET_ENCRYPTION_KEY'] = keyV2;
    process.env['SECRET_ENCRYPTION_KEY_VERSION'] = '2';
    process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'] = `1:${keyV1}`;

    const envV2 = encryptSecret('db-password-v2');
    assert.equal(envV2.keyVersion, 2);

    assert.equal(decryptSecret(envV1), 'db-password-v1');
    assert.equal(decryptSecret(envV2), 'db-password-v2');

    // Dropping the old key must fail closed rather than silently corrupting output.
    delete process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'];
    assert.throws(() => decryptSecret(envV1), /keyVersion=1/);
  } finally {
    if (prevKey === undefined) delete process.env['SECRET_ENCRYPTION_KEY'];
    else process.env['SECRET_ENCRYPTION_KEY'] = prevKey;
    if (prevVer === undefined) delete process.env['SECRET_ENCRYPTION_KEY_VERSION'];
    else process.env['SECRET_ENCRYPTION_KEY_VERSION'] = prevVer;
    if (prevOld === undefined) delete process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'];
    else process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'] = prevOld;
  }
});

test('worker-client forwards traceparent header and handles quarantine, runtime info, and connection tests honestly', async () => {
  const prevUrl = process.env['ETL_WORKER_API_URL'];
  const prevLegacyUrl = process.env['ETL_WORKER_URL'];
  const prevToken = process.env['ETL_WORKER_API_TOKEN'];

  const sampleReprocess = {
    quarantinedRecordId: 7,
    tenantId: 1,
    pipelineId: 2,
    destinationTable: 'analytics.orders',
    businessKey: 'order-101',
    strategy: 'upsert_merge' as const,
    idempotencyKey: 'idem-7-v1',
    correctedPayload: { order_id: '101', amount: 42.5 },
  };

  try {
    delete process.env['ETL_WORKER_API_URL'];
    delete process.env['ETL_WORKER_URL'];
    delete process.env['ETL_WORKER_API_TOKEN'];

    assert.equal((await dispatchQuarantineReprocessToWorker(sampleReprocess)).status, 'worker_not_configured');
    assert.equal((await fetchWorkerRuntimeInfo()).status, 'worker_not_configured');
    assert.equal(
      (await testConnectionViaWorker({ connectorType: 'duckdb', host: 'localhost', port: 5432 })).status,
      'worker_not_configured',
    );

    process.env['ETL_WORKER_API_URL'] = 'https://worker.internal:8080';
    assert.equal(
      (await dispatchQuarantineReprocessToWorker(sampleReprocess)).status,
      'misconfigured_missing_token',
    );
    assert.equal((await fetchWorkerRuntimeInfo()).status, 'misconfigured_missing_token');

    process.env['ETL_WORKER_API_TOKEN'] = 'tok-123';

    const traceparent = '00-0123456789abcdef0123456789abcdef-0123456789abcdef-01';
    let seenTraceparent = '';
    const dispatchRes = await dispatchExecutionToWorker(
      {
        schemaVersion: '2.0',
        executionCode: 'exec-trace-1',
        tenantId: 1,
        pipelineId: 2,
        pipelineVersionNumber: 1,
        extractionStrategy: 'full',
        loadStrategy: 'append',
        sourceTable: 'dbo.t',
        destinationTable: 'analytics.t',
        batchSize: 1000,
        parallelism: 1,
        traceId: traceparent,
      },
      {
        fetchImpl: async (_input, init) => {
          seenTraceparent = String((init?.headers as Record<string, string>)?.['traceparent'] ?? '');
          return new Response(JSON.stringify({ worker_id: 'w-1' }), { status: 202 });
        },
      },
    );
    assert.equal(dispatchRes.dispatched, true);
    assert.equal(seenTraceparent, traceparent);

    const reprocOk = await dispatchQuarantineReprocessToWorker(sampleReprocess, {
      fetchImpl: async () => new Response('{}', { status: 200 }),
    });
    assert.equal(reprocOk.status, 'accepted');

    const reprocFail = await dispatchQuarantineReprocessToWorker(sampleReprocess, {
      fetchImpl: async () => new Response('down', { status: 500 }),
    });
    assert.equal(reprocFail.status, 'failed');
    assert.match(reprocFail.detail, /HTTP 500/);

    const runtimeOk = await fetchWorkerRuntimeInfo({
      fetchImpl: async () => new Response(JSON.stringify({ python_version: '3.11.0' }), { status: 200 }),
    });
    assert.equal(runtimeOk.status, 'connected');
    assert.equal(runtimeOk.runtime?.['python_version'], '3.11.0');

    const testWarn = await testConnectionViaWorker(
      { connectorType: 'sqlserver', host: 'db.example.com', port: 1433 },
      {
        fetchImpl: async () =>
          new Response(JSON.stringify({ status: 'warning', message: 'driver missing', driver: null }), {
            status: 200,
          }),
      },
    );
    assert.equal(testWarn.attempted, true);
    assert.equal(testWarn.status, 'warning');
    assert.equal(testWarn.driver, null);
  } finally {
    if (prevUrl === undefined) delete process.env['ETL_WORKER_API_URL'];
    else process.env['ETL_WORKER_API_URL'] = prevUrl;
    if (prevLegacyUrl === undefined) delete process.env['ETL_WORKER_URL'];
    else process.env['ETL_WORKER_URL'] = prevLegacyUrl;
    if (prevToken === undefined) delete process.env['ETL_WORKER_API_TOKEN'];
    else process.env['ETL_WORKER_API_TOKEN'] = prevToken;
  }
});
