import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ForbiddenError,
  assertRoleChangeAuthorized,
  assertUserAccountActive,
} from '@/server/security/rbac';
import {
  generateWorkerCredential,
  hashWorkerToken,
  verifyWorkerCredentialSync,
} from '@/server/security/worker-auth';
import {
  isValidExecutionTransition,
  resolveJobCompletionTransition,
  validateLeaseOwnership,
} from '@/server/modules/executions/queue';
import { extractClientKey } from '@/server/security/rate-limit';

test('assertUserAccountActive allows only active accounts and rejects disabled/suspended/inactive users', () => {
  assert.doesNotThrow(() => assertUserAccountActive('active'));
  assert.doesNotThrow(() => assertUserAccountActive('ACTIVE'));
  for (const status of ['disabled', 'suspended', 'inactive', 'pending', '', null, undefined]) {
    assert.throws(() => assertUserAccountActive(status), ForbiddenError);
  }
});

test('assertRoleChangeAuthorized blocks self-edits, privilege escalation, and cross-tenant role updates', () => {
  // Self role change rejected even for platform_admin
  assert.throws(
    () =>
      assertRoleChangeAuthorized({
        actorRole: 'platform_admin',
        actorUserId: 10,
        actorMemberTenantIds: [1],
        targetUserId: 10,
        targetCurrentRole: 'platform_admin',
        targetMemberTenantIds: [1],
        nextRole: 'tenant_admin',
      }),
    ForbiddenError,
  );

  // tenant_admin cannot grant platform_admin
  assert.throws(
    () =>
      assertRoleChangeAuthorized({
        actorRole: 'tenant_admin',
        actorUserId: 2,
        actorMemberTenantIds: [1],
        targetUserId: 3,
        targetCurrentRole: 'data_analyst',
        targetMemberTenantIds: [1],
        nextRole: 'platform_admin',
      }),
    ForbiddenError,
  );

  // tenant_admin cannot modify existing platform_admin
  assert.throws(
    () =>
      assertRoleChangeAuthorized({
        actorRole: 'tenant_admin',
        actorUserId: 2,
        actorMemberTenantIds: [1],
        targetUserId: 1,
        targetCurrentRole: 'platform_admin',
        targetMemberTenantIds: [1],
        nextRole: 'data_analyst',
      }),
    ForbiddenError,
  );

  // tenant_admin cannot modify user outside their tenants
  assert.throws(
    () =>
      assertRoleChangeAuthorized({
        actorRole: 'tenant_admin',
        actorUserId: 2,
        actorMemberTenantIds: [1],
        targetUserId: 9,
        targetCurrentRole: 'data_analyst',
        targetMemberTenantIds: [2],
        nextRole: 'data_engineer',
      }),
    ForbiddenError,
  );

  // tenant_admin CAN update another non-admin user in shared tenant
  assert.doesNotThrow(() =>
    assertRoleChangeAuthorized({
      actorRole: 'tenant_admin',
      actorUserId: 2,
      actorMemberTenantIds: [1],
      targetUserId: 3,
      targetCurrentRole: 'data_analyst',
      targetMemberTenantIds: [1, 3],
      nextRole: 'data_engineer',
    }),
  );

  // platform_admin CAN promote another user
  assert.doesNotThrow(() =>
    assertRoleChangeAuthorized({
      actorRole: 'platform_admin',
      actorUserId: 1,
      actorMemberTenantIds: [],
      targetUserId: 4,
      targetCurrentRole: 'data_engineer',
      targetMemberTenantIds: [2],
      nextRole: 'tenant_admin',
    }),
  );
});

test('per-worker credentials bind identity cryptographically and reject spoofing', () => {
  const credA = generateWorkerCredential('worker-a');
  assert.equal(hashWorkerToken(credA.token), credA.tokenHash);
  assert.ok(credA.token.startsWith('mwrk_worker-a_'));

  const registryJson = JSON.stringify({
    'worker-a': credA.token,
    'worker-b': 'secret-b-token-value-123456',
  });

  const ok = verifyWorkerCredentialSync({
    authHeader: `Bearer ${credA.token}`,
    claimedWorkerId: 'worker-a',
    requiredScope: 'jobs:claim',
    envRegistryJson: registryJson,
    legacySharedToken: 'shared-legacy-token',
  });
  assert.ok(ok);
  assert.equal(ok.workerId, 'worker-a');
  assert.equal(ok.authMode, 'env_registry');

  // Spoofed workerId must be rejected with ForbiddenError
  assert.throws(
    () =>
      verifyWorkerCredentialSync({
        authHeader: `Bearer ${credA.token}`,
        claimedWorkerId: 'worker-b',
        requiredScope: 'jobs:claim',
        envRegistryJson: registryJson,
        legacySharedToken: 'shared-legacy-token',
      }),
    ForbiddenError,
  );

  // Legacy shared token is refused when per-worker registry is active
  const legacyBlocked = verifyWorkerCredentialSync({
    authHeader: 'Bearer shared-legacy-token',
    claimedWorkerId: 'worker-a',
    requiredScope: 'jobs:claim',
    envRegistryJson: registryJson,
    legacySharedToken: 'shared-legacy-token',
  });
  assert.equal(legacyBlocked, null);
});

test('validateLeaseOwnership enforces workerId, leaseToken, leaseGeneration, and expiration', () => {
  const future = new Date(Date.now() + 60_000);
  const past = new Date(Date.now() - 10_000);

  assert.deepEqual(
    validateLeaseOwnership({
      jobStatus: 'claimed',
      claimedBy: 'worker-1',
      storedLeaseToken: 'tok-abc',
      storedLeaseGeneration: 3,
      leaseExpiresAt: future,
      workerId: 'worker-1',
      leaseToken: 'tok-abc',
      leaseGeneration: 3,
    }),
    { ok: true },
  );

  assert.equal(
    validateLeaseOwnership({
      jobStatus: 'claimed',
      claimedBy: 'worker-2',
      storedLeaseToken: 'tok-abc',
      storedLeaseGeneration: 3,
      leaseExpiresAt: future,
      workerId: 'worker-1',
      leaseToken: 'tok-abc',
      leaseGeneration: 3,
    }).ok,
    false,
  );

  assert.equal(
    validateLeaseOwnership({
      jobStatus: 'claimed',
      claimedBy: 'worker-1',
      storedLeaseToken: 'tok-new',
      storedLeaseGeneration: 4,
      leaseExpiresAt: future,
      workerId: 'worker-1',
      leaseToken: 'tok-old',
      leaseGeneration: 4,
    }).ok,
    false,
  );

  assert.equal(
    validateLeaseOwnership({
      jobStatus: 'claimed',
      claimedBy: 'worker-1',
      storedLeaseToken: 'tok-new',
      storedLeaseGeneration: 4,
      leaseExpiresAt: future,
      workerId: 'worker-1',
      leaseToken: 'tok-new',
      leaseGeneration: 3,
    }).ok,
    false,
  );

  assert.equal(
    validateLeaseOwnership({
      jobStatus: 'claimed',
      claimedBy: 'worker-1',
      storedLeaseToken: 'tok-abc',
      storedLeaseGeneration: 3,
      leaseExpiresAt: past,
      workerId: 'worker-1',
      leaseToken: 'tok-abc',
      leaseGeneration: 3,
    }).ok,
    false,
  );
});

test('isValidExecutionTransition prevents stale workers from overwriting terminal or cancelled states', () => {
  assert.equal(isValidExecutionTransition('queued', 'running'), true);
  assert.equal(isValidExecutionTransition('running', 'succeeded'), true);
  assert.equal(isValidExecutionTransition('cancelling', 'cancelled'), true);
  assert.equal(isValidExecutionTransition('cancelling', 'succeeded'), false);
  assert.equal(isValidExecutionTransition('cancelled', 'succeeded'), false);
  assert.equal(isValidExecutionTransition('succeeded', 'running'), false);
  assert.equal(isValidExecutionTransition('failed', 'succeeded'), false);
});

test('resolveJobCompletionTransition enforces workerId, fencing token, retry backoff, and dead-lettering', () => {
  const missingWorker = resolveJobCompletionTransition({
    currentStatus: 'claimed',
    claimedBy: 'w1',
    storedLeaseToken: 't1',
    storedLeaseGeneration: 1,
    attemptCount: 1,
    maxAttempts: 3,
    succeeded: true,
  });
  assert.equal(missingWorker.action, 'lease_conflict');

  const staleGen = resolveJobCompletionTransition({
    currentStatus: 'claimed',
    claimedBy: 'w1',
    storedLeaseToken: 't2',
    storedLeaseGeneration: 2,
    attemptCount: 2,
    maxAttempts: 3,
    workerId: 'w1',
    leaseToken: 't1',
    leaseGeneration: 1,
    succeeded: true,
  });
  assert.equal(staleGen.action, 'lease_conflict');

  const retry = resolveJobCompletionTransition({
    currentStatus: 'claimed',
    claimedBy: 'w1',
    storedLeaseToken: 't1',
    storedLeaseGeneration: 1,
    attemptCount: 1,
    maxAttempts: 3,
    workerId: 'w1',
    leaseToken: 't1',
    leaseGeneration: 1,
    succeeded: false,
  });
  assert.equal(retry.action, 'complete');
  if (retry.action === 'complete') {
    assert.equal(retry.nextStatus, 'queued');
    assert.equal(retry.backoffSeconds, 15);
  }

  const deadLetter = resolveJobCompletionTransition({
    currentStatus: 'claimed',
    claimedBy: 'w1',
    storedLeaseToken: 't1',
    storedLeaseGeneration: 3,
    attemptCount: 3,
    maxAttempts: 3,
    workerId: 'w1',
    leaseToken: 't1',
    leaseGeneration: 3,
    succeeded: false,
  });
  assert.equal(deadLetter.action, 'complete');
  if (deadLetter.action === 'complete') {
    assert.equal(deadLetter.nextStatus, 'dead_letter');
  }
});

test('extractClientKey ignores spoofed X-Forwarded-For unless proxy headers are explicitly trusted', () => {
  const req = new Request('https://meridian.local/api/v1/health', {
    headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' },
  });
  assert.equal(extractClientKey(req, false), 'local');
  assert.equal(extractClientKey(req, true), '203.0.113.10');
});
