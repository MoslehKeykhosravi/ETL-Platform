import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBoundedCredentialTtlSeconds,
  resolveJobCompletionTransition,
  validateLeaseOwnership,
} from '../modules/executions/queue';
import { createCredentialEnvelope } from '../security/credential-envelope';
import {
  generateWorkerCredential,
  isLegacySharedTokenAllowed,
  verifyWorkerCredentialSync,
} from '../security/worker-auth';

test('legacy shared worker token is disabled by default in production and requires explicit opt-in', () => {
  assert.equal(isLegacySharedTokenAllowed({ nodeEnv: 'production', registrySize: 0, allowEnv: '' }), false);
  assert.equal(isLegacySharedTokenAllowed({ nodeEnv: 'production', registrySize: 0, allowEnv: 'false' }), false);
  assert.equal(isLegacySharedTokenAllowed({ nodeEnv: 'production', registrySize: 0, allowEnv: 'true' }), true);
  // Even with explicit opt-in, configuring a per-worker registry disables shared fallback.
  assert.equal(isLegacySharedTokenAllowed({ nodeEnv: 'production', registrySize: 1, allowEnv: 'true' }), false);

  const rejected = verifyWorkerCredentialSync({
    authHeader: 'Bearer shared-prod-secret',
    claimedWorkerId: 'python-worker-01',
    requiredScope: 'jobs:claim',
    legacySharedToken: 'shared-prod-secret',
    envRegistryJson: '',
    nodeEnv: 'production',
  });
  assert.equal(rejected, null);
});

test('per-worker credential generation binds identity and blocks spoofing', () => {
  const alpha = generateWorkerCredential('worker-alpha');
  const beta = generateWorkerCredential('worker-beta');
  const registry = JSON.stringify({
    [alpha.workerId]: alpha.token,
    [beta.workerId]: beta.token,
  });

  const ok = verifyWorkerCredentialSync({
    authHeader: `Bearer ${alpha.token}`,
    claimedWorkerId: 'worker-alpha',
    requiredScope: 'jobs:claim',
    envRegistryJson: registry,
    nodeEnv: 'production',
  });
  assert.equal(ok?.workerId, 'worker-alpha');
  assert.equal(ok?.authMode, 'env_registry');

  assert.throws(() => {
    verifyWorkerCredentialSync({
      authHeader: `Bearer ${alpha.token}`,
      claimedWorkerId: 'worker-beta',
      requiredScope: 'jobs:claim',
      envRegistryJson: registry,
      nodeEnv: 'production',
    });
  }, /identity mismatch/i);
});

test('validateLeaseOwnership fails closed when leaseGeneration is omitted on a fenced job', () => {
  const now = Date.now();
  const res = validateLeaseOwnership({
    jobStatus: 'claimed',
    claimedBy: 'worker-alpha',
    storedLeaseToken: 'tok-gen-2',
    storedLeaseGeneration: 2,
    leaseExpiresAt: new Date(now + 60_000),
    workerId: 'worker-alpha',
    leaseToken: 'tok-gen-2',
    // leaseGeneration intentionally omitted
    nowMs: now,
  });
  assert.deepEqual(res, { ok: false, reason: 'missing_lease_generation' });

  const stale = validateLeaseOwnership({
    jobStatus: 'claimed',
    claimedBy: 'worker-alpha',
    storedLeaseToken: 'tok-gen-2',
    storedLeaseGeneration: 2,
    leaseExpiresAt: new Date(now + 60_000),
    workerId: 'worker-alpha',
    leaseToken: 'tok-gen-2',
    leaseGeneration: 1,
    nowMs: now,
  });
  assert.deepEqual(stale, { ok: false, reason: 'stale_lease_generation' });
});

test('computeBoundedCredentialTtlSeconds caps envelope lifetime to remaining lease window', () => {
  const now = 1_700_000_000_000;
  assert.equal(computeBoundedCredentialTtlSeconds(300, new Date(now + 45_000), now), 45);
  assert.equal(computeBoundedCredentialTtlSeconds(300, new Date(now + 600_000), now), 300);
  assert.equal(computeBoundedCredentialTtlSeconds(300, new Date(now - 1_000), now), null);
  assert.equal(computeBoundedCredentialTtlSeconds(300, new Date(now), now), null);
});

test('credential envelope refuses shared worker token fallback in production', () => {
  const prevNodeEnv = process.env['NODE_ENV'];
  const prevEnvKey = process.env['CREDENTIAL_ENVELOPE_KEY'];
  const prevShared = process.env['ETL_WORKER_API_TOKEN'];
  try {
    (process.env as Record<string, string | undefined>)['NODE_ENV'] = 'production';
    delete process.env['CREDENTIAL_ENVELOPE_KEY'];
    process.env['ETL_WORKER_API_TOKEN'] = 'shared-token-must-not-be-used';
    assert.throws(
      () =>
        createCredentialEnvelope({
          tenantId: 1,
          purpose: 'execution',
          subject: 'exec-001',
          payload: { password: 'secret' },
        }),
      /CREDENTIAL_ENVELOPE_KEY must be explicitly configured in production/i,
    );
  } finally {
    if (prevNodeEnv === undefined) delete (process.env as Record<string, string | undefined>)['NODE_ENV'];
    else (process.env as Record<string, string | undefined>)['NODE_ENV'] = prevNodeEnv;
    if (prevEnvKey === undefined) delete process.env['CREDENTIAL_ENVELOPE_KEY'];
    else process.env['CREDENTIAL_ENVELOPE_KEY'] = prevEnvKey;
    if (prevShared === undefined) delete process.env['ETL_WORKER_API_TOKEN'];
    else process.env['ETL_WORKER_API_TOKEN'] = prevShared;
  }
});

test('two-worker lease expiry reclaim fences stale worker completion and dead-letters exhausted jobs', () => {
  // Worker A held gen 1, lease expired, Worker B reclaimed with gen 2.
  const staleCompletion = resolveJobCompletionTransition({
    currentStatus: 'claimed',
    claimedBy: 'worker-beta',
    storedLeaseToken: 'tok-beta-2',
    storedLeaseGeneration: 2,
    attemptCount: 2,
    maxAttempts: 3,
    workerId: 'worker-alpha',
    leaseToken: 'tok-alpha-1',
    leaseGeneration: 1,
    succeeded: true,
  });
  assert.equal(staleCompletion.action, 'lease_conflict');

  // Worker B fails attempt 2/3 -> requeued with bounded backoff.
  const retry = resolveJobCompletionTransition({
    currentStatus: 'claimed',
    claimedBy: 'worker-beta',
    storedLeaseToken: 'tok-beta-2',
    storedLeaseGeneration: 2,
    attemptCount: 2,
    maxAttempts: 3,
    workerId: 'worker-beta',
    leaseToken: 'tok-beta-2',
    leaseGeneration: 2,
    succeeded: false,
  });
  assert.deepEqual(retry, { action: 'complete', nextStatus: 'queued', backoffSeconds: 30 });

  // Attempt 3/3 fails -> dead-lettered.
  const dead = resolveJobCompletionTransition({
    currentStatus: 'claimed',
    claimedBy: 'worker-beta',
    storedLeaseToken: 'tok-beta-3',
    storedLeaseGeneration: 3,
    attemptCount: 3,
    maxAttempts: 3,
    workerId: 'worker-beta',
    leaseToken: 'tok-beta-3',
    leaseGeneration: 3,
    succeeded: false,
  });
  assert.deepEqual(dead, { action: 'complete', nextStatus: 'dead_letter', backoffSeconds: 0 });
});
