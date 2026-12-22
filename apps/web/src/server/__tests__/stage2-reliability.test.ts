import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchQuarantineReprocessToWorker } from '@/server/infrastructure/worker-client';
import { resolveJobCompletionTransition } from '@/server/modules/executions/queue';
import {
  buildTenantOpsSettingKey,
  resolveOpsTenantKeyId,
} from '@/server/modules/governance/tenant-ops-state';
import {
  createCredentialEnvelope,
  verifyAndDecryptCredentialEnvelope,
} from '@/server/security/credential-envelope';
import {
  resolveAirflowApiUrlFromEnv,
  resolveWorkerApiUrlFromEnv,
} from '@/shared/lib/env';

test('resolveJobCompletionTransition enforces idempotency, lease ownership, retries, and dead-lettering', () => {
  // Idempotent on already-terminal statuses
  assert.deepEqual(
    resolveJobCompletionTransition({
      currentStatus: 'succeeded',
      claimedBy: 'worker-a',
      attemptCount: 1,
      maxAttempts: 3,
      workerId: 'worker-a',
      succeeded: true,
    }),
    { action: 'already_completed' },
  );
  assert.deepEqual(
    resolveJobCompletionTransition({
      currentStatus: 'dead_letter',
      claimedBy: null,
      attemptCount: 3,
      maxAttempts: 3,
      succeeded: false,
    }),
    { action: 'already_completed' },
  );

  // Rejects foreign worker attempting to complete active lease
  const conflict = resolveJobCompletionTransition({
    currentStatus: 'claimed',
    claimedBy: 'worker-a',
    attemptCount: 1,
    maxAttempts: 3,
    workerId: 'worker-b',
    succeeded: true,
  });
  assert.equal(conflict.action, 'lease_conflict');

  // Requeues with exponential backoff before maxAttempts
  const retry = resolveJobCompletionTransition({
    currentStatus: 'claimed',
    claimedBy: 'worker-a',
    attemptCount: 2,
    maxAttempts: 3,
    workerId: 'worker-a',
    succeeded: false,
  });
  assert.deepEqual(retry, { action: 'complete', nextStatus: 'queued', backoffSeconds: 30 });

  // Dead-letters at maxAttempts
  const dlq = resolveJobCompletionTransition({
    currentStatus: 'claimed',
    claimedBy: 'worker-a',
    attemptCount: 3,
    maxAttempts: 3,
    workerId: 'worker-a',
    succeeded: false,
  });
  assert.deepEqual(dlq, { action: 'complete', nextStatus: 'dead_letter', backoffSeconds: 0 });

  // Cancellation transition
  const cancelled = resolveJobCompletionTransition({
    currentStatus: 'claimed',
    claimedBy: 'worker-a',
    attemptCount: 1,
    maxAttempts: 3,
    workerId: 'worker-a',
    succeeded: false,
    cancelled: true,
  });
  assert.deepEqual(cancelled, { action: 'complete', nextStatus: 'cancelled', backoffSeconds: 0 });
});

test('scoped credential envelopes round-trip and reject expiry, scope mismatch, and tampering', () => {
  const secret = 'test-master-envelope-secret-12345';
  const now = 1_700_000_000;
  const env = createCredentialEnvelope({
    tenantId: 42,
    purpose: 'execution',
    subject: 'exec-orders-1',
    payload: { username: 'svc_etl', password: 'super-secret-value' },
    ttlSeconds: 120,
    masterSecret: secret,
    nowEpochSeconds: now,
  });

  // Never leaks plaintext inside envelope fields
  assert.ok(!JSON.stringify(env).includes('super-secret-value'));

  const decrypted = verifyAndDecryptCredentialEnvelope(env, {
    tenantId: 42,
    purpose: 'execution',
    subject: 'exec-orders-1',
    masterSecret: secret,
    nowEpochSeconds: now + 60,
  });
  assert.equal(decrypted.username, 'svc_etl');
  assert.equal(decrypted.password, 'super-secret-value');

  // Expired
  assert.throws(() =>
    verifyAndDecryptCredentialEnvelope(env, {
      tenantId: 42,
      purpose: 'execution',
      subject: 'exec-orders-1',
      masterSecret: secret,
      nowEpochSeconds: now + 121,
    }),
  );

  // Wrong tenant
  assert.throws(() =>
    verifyAndDecryptCredentialEnvelope(env, {
      tenantId: 99,
      purpose: 'execution',
      subject: 'exec-orders-1',
      masterSecret: secret,
      nowEpochSeconds: now + 10,
    }),
  );

  // Tampered signature
  assert.throws(() =>
    verifyAndDecryptCredentialEnvelope(
      { ...env, signature: Buffer.from('tampered').toString('base64') },
      {
        tenantId: 42,
        purpose: 'execution',
        subject: 'exec-orders-1',
        masterSecret: secret,
        nowEpochSeconds: now + 10,
      },
    ),
  );
});

test('dispatchQuarantineReprocessToWorker reports verified success and honest failures', async () => {
  const prevUrl = process.env['ETL_WORKER_API_URL'];
  const prevToken = process.env['ETL_WORKER_API_TOKEN'];
  process.env['ETL_WORKER_API_URL'] = 'https://worker.internal:8080';
  process.env['ETL_WORKER_API_TOKEN'] = 'worker-token';

  try {
    const basePayload = {
      quarantinedRecordId: 7,
      tenantId: 1,
      pipelineId: 3,
      destinationTable: 'public.orders',
      businessKey: 'order_id',
      strategy: 'upsert_merge' as const,
      idempotencyKey: 'reproc-7-abc',
      correctedPayload: { order_id: 'O-100', amount: 49.5 },
    };

    const okRes = await dispatchQuarantineReprocessToWorker(basePayload, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            status: 'succeeded',
            applied: true,
            verified: true,
            rowsAffected: 1,
            message: 'Committed and verified.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    assert.equal(okRes.status, 'succeeded');
    assert.equal(okRes.applied, true);
    assert.equal(okRes.verified, true);
    assert.equal(okRes.rowsAffected, 1);

    const drvRes = await dispatchQuarantineReprocessToWorker(basePayload, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            status: 'driver_not_installed',
            applied: false,
            verified: false,
            rowsAffected: 0,
            message: 'psycopg missing',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    assert.equal(drvRes.status, 'driver_not_installed');
    assert.equal(drvRes.applied, false);
    assert.equal(drvRes.verified, false);
  } finally {
    if (prevUrl === undefined) delete process.env['ETL_WORKER_API_URL'];
    else process.env['ETL_WORKER_API_URL'] = prevUrl;
    if (prevToken === undefined) delete process.env['ETL_WORKER_API_TOKEN'];
    else process.env['ETL_WORKER_API_TOKEN'] = prevToken;
  }
});

test('tenant ops state keys isolate per-tenant Airflow and drift polling state', () => {
  assert.equal(buildTenantOpsSettingKey('airflow_sync_state', 5), 'airflow_sync_state:tenant:5');
  assert.equal(buildTenantOpsSettingKey('airflow_sync_state', null), 'airflow_sync_state:platform');
  assert.equal(buildTenantOpsSettingKey('schema_drift_poll_state', 9), 'schema_drift_poll_state:tenant:9');

  assert.equal(resolveOpsTenantKeyId({ mode: 'ids', tenantIds: [7] }), 7);
  assert.equal(resolveOpsTenantKeyId({ mode: 'all' }, 12), 12);
  assert.equal(resolveOpsTenantKeyId({ mode: 'all' }), null);
});

test('environment variable standardization prioritizes canonical names and preserves aliases', () => {
  const keys = [
    'ETL_WORKER_API_URL',
    'ETL_WORKER_URL',
    'AIRFLOW_API_URL',
    'AIRFLOW_BASE_URL',
    'AIRFLOW_URL',
  ] as const;
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) saved[k] = process.env[k];

  try {
    for (const k of keys) delete process.env[k];
    assert.deepEqual(resolveWorkerApiUrlFromEnv(), { url: null, sourceVar: null });
    assert.deepEqual(resolveAirflowApiUrlFromEnv(), { url: null, sourceVar: null });

    // Backward-compatible aliases work
    process.env['ETL_WORKER_URL'] = 'https://legacy-worker.local/';
    assert.deepEqual(resolveWorkerApiUrlFromEnv(), {
      url: 'https://legacy-worker.local',
      sourceVar: 'ETL_WORKER_URL',
    });
    process.env['AIRFLOW_BASE_URL'] = 'https://legacy-airflow.local/';
    assert.deepEqual(resolveAirflowApiUrlFromEnv(), {
      url: 'https://legacy-airflow.local',
      sourceVar: 'AIRFLOW_BASE_URL',
    });

    // Canonical names always win over aliases
    process.env['ETL_WORKER_API_URL'] = 'https://canonical-worker.local///';
    assert.deepEqual(resolveWorkerApiUrlFromEnv(), {
      url: 'https://canonical-worker.local',
      sourceVar: 'ETL_WORKER_API_URL',
    });
    process.env['AIRFLOW_API_URL'] = 'https://canonical-airflow.local/';
    assert.deepEqual(resolveAirflowApiUrlFromEnv(), {
      url: 'https://canonical-airflow.local',
      sourceVar: 'AIRFLOW_API_URL',
    });
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});
