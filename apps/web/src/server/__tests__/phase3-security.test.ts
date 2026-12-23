import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import {
  createCredentialEnvelope,
  validateEncryptionKeyReadiness,
  verifyAndDecryptCredentialEnvelope,
} from '@/server/security/credential-envelope';
import { decryptSecret, encryptSecret } from '@/server/security/crypto';
import {
  checkRateLimitAsync,
  extractClientKey,
  getRateLimitDiagnostics,
  hasEdgeRestStore,
  HttpRedisRateLimitStore,
  resetRateLimitStoreForTests,
  resolveRateLimitBucket,
  resolveRateLimitConfig,
  SharedInMemoryRateLimitStore,
  type DistributedRateLimitStore,
} from '@/server/security/rate-limit';
import {
  enforceNodeRedisRateLimit,
  INTERNAL_RL_ENFORCED_HEADER,
  probeNodeRedisHealth,
  resetNodeRedisStoreForTests,
} from '@/server/security/rate-limit-node';
import {
  NodeRedisRateLimitStore,
  parseRedisUrl,
} from '@/server/security/rate-limit-redis-node';
import { ForbiddenError, RateLimitExceededError, UnauthorizedError } from '@/server/security/rbac';
import {
  generateWorkerCredential,
  hashWorkerToken,
  requireAuthenticatedWorker,
  resetLegacyWarningFlagForTests,
  verifyWorkerCredentialSync,
  type DbWorkerIdentityRow,
} from '@/server/security/worker-auth';

function makeWorkerRequest(token: string | null, workerIdHeader?: string): Request {
  const headers = new Headers();
  if (token) headers.set('authorization', `Bearer ${token}`);
  if (workerIdHeader) headers.set('x-worker-id', workerIdHeader);
  return new Request('https://meridian.internal/api/internal/v1/jobs/claim', {
    method: 'POST',
    headers,
  });
}

// =========================================================================
// Worker Authentication Precedence & Fallback — All 12 Required Scenarios
// =========================================================================

test('1. valid database worker authenticates with db_identity mode and touches lastSeen', async () => {
  const cred = generateWorkerCredential('db-worker-1');
  let touchedId: number | null = null;
  const row: DbWorkerIdentityRow = {
    id: 42,
    workerId: cred.workerId,
    tokenHash: cred.tokenHash,
    scopesJson: ['jobs:claim', 'jobs:heartbeat'],
    status: 'active',
  };

  const worker = await requireAuthenticatedWorker(
    makeWorkerRequest(cred.token, cred.workerId),
    'jobs:claim',
    cred.workerId,
    {
      lookupDbIdentity: async (id) => (id === cred.workerId ? row : null),
      touchLastSeen: (id) => {
        touchedId = id;
      },
      envRegistryJson: '',
      nodeEnv: 'production',
    },
  );
  assert.equal(worker.workerId, cred.workerId);
  assert.equal(worker.authMode, 'db_identity');
  assert.equal(touchedId, 42);
});

test('2. invalid database token is rejected with 401 and never falls back to env registry or legacy token', async () => {
  const realCred = generateWorkerCredential('db-worker-2');
  const wrongCred = `mwrk_db-worker-2_${'a'.repeat(48)}`;
  const row: DbWorkerIdentityRow = {
    id: 7,
    workerId: realCred.workerId,
    tokenHash: realCred.tokenHash,
    scopesJson: ['jobs:claim'],
    status: 'active',
  };

  await assert.rejects(
    () =>
      requireAuthenticatedWorker(makeWorkerRequest(wrongCred, realCred.workerId), 'jobs:claim', realCred.workerId, {
        lookupDbIdentity: async (id) => (id === realCred.workerId ? row : null),
        envRegistryJson: JSON.stringify({ [realCred.workerId]: wrongCred }),
        legacySharedToken: wrongCred,
        allowLegacyShared: true,
        nodeEnv: 'production',
      }),
    UnauthorizedError,
  );
});

test('3. revoked database worker is rejected with 401 even with matching token hash', async () => {
  const cred = generateWorkerCredential('db-worker-revoked');
  const row: DbWorkerIdentityRow = {
    id: 9,
    workerId: cred.workerId,
    tokenHash: cred.tokenHash,
    scopesJson: ['jobs:claim'],
    status: 'revoked',
  };

  await assert.rejects(
    () =>
      requireAuthenticatedWorker(makeWorkerRequest(cred.token, cred.workerId), 'jobs:claim', cred.workerId, {
        lookupDbIdentity: async () => row,
        envRegistryJson: '',
        nodeEnv: 'production',
      }),
    UnauthorizedError,
  );
});

test('4. valid environment worker authenticates when not present in DB', async () => {
  const cred = generateWorkerCredential('env-worker-1');
  const worker = await requireAuthenticatedWorker(
    makeWorkerRequest(cred.token, cred.workerId),
    'jobs:claim',
    cred.workerId,
    {
      lookupDbIdentity: async () => null,
      envRegistryJson: JSON.stringify({ [cred.workerId]: cred.token }),
      nodeEnv: 'production',
    },
  );
  assert.equal(worker.workerId, cred.workerId);
  assert.equal(worker.authMode, 'env_registry');
});

test('5. environment worker with incorrect claimed worker ID is rejected with 403', async () => {
  const cred = generateWorkerCredential('env-worker-a');
  await assert.rejects(
    () =>
      requireAuthenticatedWorker(makeWorkerRequest(cred.token, 'env-worker-b'), 'jobs:claim', 'env-worker-b', {
        lookupDbIdentity: async () => null,
        envRegistryJson: JSON.stringify({
          'env-worker-a': cred.token,
          'env-worker-b': 'mwrk_env-worker-b_' + 'b'.repeat(48),
        }),
        nodeEnv: 'production',
      }),
    ForbiddenError,
  );
});

test('6. environment worker with insufficient scope is rejected with 403', async () => {
  const cred = generateWorkerCredential('env-scoped');
  await assert.rejects(
    () =>
      requireAuthenticatedWorker(makeWorkerRequest(cred.token, cred.workerId), 'logs:purge', cred.workerId, {
        lookupDbIdentity: async () => null,
        envRegistryJson: JSON.stringify({
          [cred.workerId]: { token: cred.token, scopes: ['jobs:claim'] },
        }),
        nodeEnv: 'production',
      }),
    ForbiddenError,
  );
});

test('7. database identity missing falls back to matching environment registry entry safely', async () => {
  const cred = generateWorkerCredential('fallback-worker');
  let lookedUp = false;
  const worker = await requireAuthenticatedWorker(
    makeWorkerRequest(cred.token, cred.workerId),
    'executions:events',
    cred.workerId,
    {
      lookupDbIdentity: async () => {
        lookedUp = true;
        return null;
      },
      envRegistryJson: JSON.stringify({
        [cred.workerId]: { token: cred.token, scopes: ['executions:events', 'jobs:heartbeat'] },
      }),
      nodeEnv: 'production',
    },
  );
  assert.equal(lookedUp, true);
  assert.equal(worker.authMode, 'env_registry');
  assert.equal(worker.workerId, cred.workerId);
});

test('8. revoked DB identity cannot be bypassed even when environment registry contains the same worker ID and token', async () => {
  const cred = generateWorkerCredential('revoked-shadow');
  const revokedRow: DbWorkerIdentityRow = {
    id: 12,
    workerId: cred.workerId,
    tokenHash: hashWorkerToken(cred.token),
    scopesJson: ['jobs:claim'],
    status: 'revoked',
  };

  await assert.rejects(
    () =>
      requireAuthenticatedWorker(makeWorkerRequest(cred.token, cred.workerId), 'jobs:claim', cred.workerId, {
        lookupDbIdentity: async (id) => (id === cred.workerId ? revokedRow : null),
        envRegistryJson: JSON.stringify({ [cred.workerId]: cred.token }),
        legacySharedToken: 'legacy-override-token',
        allowLegacyShared: true,
        nodeEnv: 'production',
      }),
    UnauthorizedError,
  );
});

test('9. same token configured for multiple workers in env registry fails closed as ambiguous', async () => {
  const sharedToken = 'duplicate-secret-token-value-123456';
  assert.throws(
    () =>
      verifyWorkerCredentialSync({
        authHeader: `Bearer ${sharedToken}`,
        claimedWorkerId: 'w1',
        requiredScope: 'jobs:claim',
        envRegistryJson: JSON.stringify({ w1: sharedToken, w2: sharedToken }),
        nodeEnv: 'production',
      }),
    UnauthorizedError,
  );
});

test('10. legacy shared token is disabled by default in production', async () => {
  const res = verifyWorkerCredentialSync({
    authHeader: 'Bearer legacy-prod-secret-token',
    claimedWorkerId: 'worker-legacy',
    requiredScope: 'jobs:claim',
    envRegistryJson: '',
    legacySharedToken: 'legacy-prod-secret-token',
    nodeEnv: 'production',
  });
  assert.equal(res, null);
});

test('11. legacy shared token works when explicitly enabled and emits security warning', async () => {
  resetLegacyWarningFlagForTests();
  const warnings: string[] = [];
  const worker = verifyWorkerCredentialSync({
    authHeader: 'Bearer legacy-explicit-token',
    claimedWorkerId: 'legacy-w1',
    requiredScope: 'jobs:claim',
    envRegistryJson: '',
    legacySharedToken: 'legacy-explicit-token',
    allowLegacyShared: true,
    nodeEnv: 'production',
    warn: (msg) => warnings.push(msg),
  });
  assert.ok(worker);
  assert.equal(worker.authMode, 'legacy_shared');
  assert.equal(worker.workerId, 'legacy-w1');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /SECURITY WARNING/i);
});

test('12. when PostgreSQL is unavailable, env registry fallback works with warning while legacy prod token stays blocked', async () => {
  const cred = generateWorkerCredential('ha-env-worker');
  const warnings: string[] = [];

  const envOk = await requireAuthenticatedWorker(
    makeWorkerRequest(cred.token, cred.workerId),
    'jobs:claim',
    cred.workerId,
    {
      lookupDbIdentity: async () => {
        throw new Error('ECONNREFUSED');
      },
      envRegistryJson: JSON.stringify({ [cred.workerId]: cred.token }),
      nodeEnv: 'production',
      warn: (msg) => warnings.push(msg),
    },
  );
  assert.equal(envOk.authMode, 'env_registry');
  assert.ok(warnings.some((w) => w.includes('unavailable')));

  // Legacy shared token is refused during DB outage in production.
  await assert.rejects(
    () =>
      requireAuthenticatedWorker(makeWorkerRequest('legacy-shared-tok', 'w-legacy'), 'jobs:claim', 'w-legacy', {
        lookupDbIdentity: async () => {
          throw new Error('ECONNREFUSED');
        },
        envRegistryJson: '',
        legacySharedToken: 'legacy-shared-tok',
        nodeEnv: 'production',
        warn: () => {},
      }),
    UnauthorizedError,
  );
});

// =========================================================================
// Distributed Rate Limiting — Shared Store, Concurrency, Failures, Proxies
// =========================================================================

test('distributed rate limiter shares quota across two independent instances and expires window cleanly', async () => {
  resetRateLimitStoreForTests();
  const sharedStore = new SharedInMemoryRateLimitStore();
  const base = 1_700_000_000_000;

  // Instance A consumes 2, Instance B consumes 1 -> limit 3 reached.
  const r1 = await checkRateLimitAsync('client-42', 'mutation', { store: sharedStore, now: base, limitOverride: 3 });
  const r2 = await checkRateLimitAsync('client-42', 'mutation', { store: sharedStore, now: base + 100, limitOverride: 3 });
  const r3 = await checkRateLimitAsync('client-42', 'mutation', { store: sharedStore, now: base + 200, limitOverride: 3 });
  const r4 = await checkRateLimitAsync('client-42', 'mutation', { store: sharedStore, now: base + 300, limitOverride: 3 });

  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, true);
  assert.equal(r4.allowed, false);
  assert.equal(r4.backend, 'redis_distributed');

  // After 60s window expires, quota resets.
  const rAfter = await checkRateLimitAsync('client-42', 'mutation', { store: sharedStore, now: base + 61_000, limitOverride: 3 });
  assert.equal(rAfter.allowed, true);
});

test('concurrent requests respect atomic shared limit', async () => {
  const sharedStore = new SharedInMemoryRateLimitStore();
  const base = 1_700_000_100_000;
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, idx) =>
      checkRateLimitAsync('burst-client', 'probe', { store: sharedStore, now: base + idx, limitOverride: 4 }),
    ),
  );
  const allowedCount = results.filter((r) => r.allowed).length;
  const blockedCount = results.filter((r) => !r.allowed).length;
  assert.equal(allowedCount, 4);
  assert.equal(blockedCount, 6);
});

test('Redis failure surfaces degraded mode explicitly and supports fail_closed policy', async () => {
  resetRateLimitStoreForTests();
  const failingStore: DistributedRateLimitStore = {
    name: 'failing-redis',
    consume: async () => {
      throw new Error('redis_timeout');
    },
  };

  const fallbackRes = await checkRateLimitAsync('c1', 'read', {
    store: failingStore,
    failureMode: 'fail_open_local',
    now: 1_700_000_200_000,
    limitOverride: 5,
  });
  assert.equal(fallbackRes.allowed, true);
  assert.equal(fallbackRes.backend, 'redis_degraded_local_fallback');

  const closedRes = await checkRateLimitAsync('c2', 'read', {
    store: failingStore,
    failureMode: 'fail_closed',
    now: 1_700_000_200_000,
    limitOverride: 5,
  });
  assert.equal(closedRes.allowed, false);
  assert.equal(closedRes.backend, 'redis_degraded_fail_closed');

  const restErrStore = new HttpRedisRateLimitStore({
    restUrl: 'https://redis.invalid',
    restToken: 'bad',
    fetchImpl: async () => new Response('unauthorized', { status: 401 }),
  });
  const authFailRes = await checkRateLimitAsync('c3', 'read', {
    store: restErrStore,
    failureMode: 'fail_closed',
    now: 1_700_000_200_000,
  });
  assert.equal(authFailRes.allowed, false);
  assert.equal(authFailRes.backend, 'redis_degraded_fail_closed');
});

test('extractClientKey blocks spoofed headers and supports trustedProxyHops selection', () => {
  const spoofedChain = new Request('https://meridian.local/api/v1/pipelines', {
    headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.99' },
  });
  assert.equal(extractClientKey(spoofedChain, false), 'local');
  assert.equal(extractClientKey(spoofedChain, true, 0), '1.2.3.4');
  // Behind 1 trusted proxy hop, the proxy-appended right-most IP is trustworthy.
  assert.equal(extractClientKey(spoofedChain, true, 1), '203.0.113.99');
});

test('production rate limit config validation flags missing Redis and disabled proxy headers; worker traffic isolated', () => {
  const prodMissing = resolveRateLimitConfig({
    NODE_ENV: 'production',
    RATE_LIMIT_BACKEND: 'redis',
    TRUST_PROXY_HEADERS: 'false',
  });
  assert.equal(prodMissing.issues.length, 2);

  const prodMemory = resolveRateLimitConfig({
    NODE_ENV: 'production',
    RATE_LIMIT_BACKEND: 'memory',
    TRUST_PROXY_HEADERS: 'true',
  });
  assert.ok(prodMemory.issues.some((i) => i.includes('single-instance')));

  assert.equal(resolveRateLimitBucket('/api/v1/workers/heartbeat', 'POST'), 'worker');
  assert.equal(resolveRateLimitBucket('/api/internal/v1/jobs/claim', 'POST'), 'worker');
  assert.equal(resolveRateLimitBucket('/api/v1/pipelines', 'POST'), 'mutation');
  assert.ok(getRateLimitDiagnostics().activeMode);
});

test('NodeRedisRateLimitStore parses redis URL and executes atomic EVAL over RESP2 TCP', async () => {
  const opts = parseRedisUrl('redis://default:s3cr3t@127.0.0.1:6380');
  assert.equal(opts.host, '127.0.0.1');
  assert.equal(opts.port, 6380);
  assert.equal(opts.password, 's3cr3t');

  // Spin up an ephemeral RESP2 fake Redis server to test wire protocol end-to-end.
  let seenCommands = 0;
  const server = net.createServer((socket) => {
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      seenCommands += 1;
      if (text.includes('AUTH')) {
        socket.write('+OK\r\n');
      } else if (text.includes('EVAL')) {
        socket.write('*2\r\n:1\r\n:2\r\n');
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as net.AddressInfo;

  try {
    const store = new NodeRedisRateLimitStore({
      host: '127.0.0.1',
      port: addr.port,
      password: 'ci-redis-password',
      timeoutMs: 1000,
    });
    const res = await store.consume('meridian:rl:read:1.2.3.4', 5, 60_000, Date.now());
    assert.equal(res.allowed, true);
    assert.equal(res.remaining, 3);
    assert.equal(res.backend, 'redis_distributed');
    assert.equal(seenCommands, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// =========================================================================
// Production Encryption Key Separation & Zero-Downtime Rotation
// =========================================================================

test('credential envelope enforces prod key presence, independence from worker token, and supports key rotation', () => {
  const oldKey = 'old-envelope-master-key-1234567890abcdef';
  const newKey = 'new-envelope-master-key-fedcba0987654321';

  const readinessBad = validateEncryptionKeyReadiness({
    NODE_ENV: 'production',
    SECRET_ENCRYPTION_KEY: 'secret-key-at-least-24-chars-long',
    CREDENTIAL_ENVELOPE_KEY: 'same-token-value-1234567890',
    ETL_WORKER_API_TOKEN: 'same-token-value-1234567890',
  });
  assert.equal(readinessBad.ok, false);
  assert.equal(readinessBad.credentialEnvelopeKeyIndependent, false);

  const readinessMissing = validateEncryptionKeyReadiness({ NODE_ENV: 'production' });
  assert.equal(readinessMissing.ok, false);
  assert.ok(readinessMissing.issues.length >= 2);

  // Mint envelope with old key, decrypt successfully during rotation with new key + previousSecrets.
  const envelope = createCredentialEnvelope({
    tenantId: 10,
    purpose: 'execution',
    subject: 'exec-rot-1',
    payload: { host: 'sql.internal', password: 'demo-password' },
    masterSecret: oldKey,
    nowEpochSeconds: 1_700_000_000,
    nodeEnv: 'production',
  });

  const decrypted = verifyAndDecryptCredentialEnvelope(envelope, {
    tenantId: 10,
    purpose: 'execution',
    subject: 'exec-rot-1',
    masterSecret: newKey,
    previousSecrets: [oldKey],
    nowEpochSeconds: 1_700_000_010,
    nodeEnv: 'production',
  });
  assert.equal(decrypted['host'], 'sql.internal');

  // After old key is retired, decryption fails cleanly.
  assert.throws(() =>
    verifyAndDecryptCredentialEnvelope(envelope, {
      tenantId: 10,
      purpose: 'execution',
      subject: 'exec-rot-1',
      masterSecret: newKey,
      previousSecrets: [],
      nowEpochSeconds: 1_700_000_010,
      nodeEnv: 'production',
    }),
  );

  // Verify SECRET_ENCRYPTION_KEY rotation compatibility too.
  const prevSecretKey = process.env['SECRET_ENCRYPTION_KEY'];
  const prevVersion = process.env['SECRET_ENCRYPTION_KEY_VERSION'];
  const prevList = process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'];
  try {
    process.env['SECRET_ENCRYPTION_KEY'] = 'a'.repeat(64);
    process.env['SECRET_ENCRYPTION_KEY_VERSION'] = '1';
    delete process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'];
    const encV1 = encryptSecret('connection-secret-v1');
    assert.equal(encV1.keyVersion, 1);

    process.env['SECRET_ENCRYPTION_KEY'] = 'b'.repeat(64);
    process.env['SECRET_ENCRYPTION_KEY_VERSION'] = '2';
    process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'] = `1:${'a'.repeat(64)}`;
    assert.equal(decryptSecret(encV1), 'connection-secret-v1');

    const encV2 = encryptSecret('connection-secret-v2');
    assert.equal(encV2.keyVersion, 2);
    assert.equal(decryptSecret(encV2), 'connection-secret-v2');
  } finally {
    if (prevSecretKey === undefined) delete process.env['SECRET_ENCRYPTION_KEY'];
    else process.env['SECRET_ENCRYPTION_KEY'] = prevSecretKey;
    if (prevVersion === undefined) delete process.env['SECRET_ENCRYPTION_KEY_VERSION'];
    else process.env['SECRET_ENCRYPTION_KEY_VERSION'] = prevVersion;
    if (prevList === undefined) delete process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'];
    else process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'] = prevList;
  }
});

// =========================================================================
// Edge Middleware -> Node.js TCP Redis Delegation & Health Probes
// =========================================================================

test('hasEdgeRestStore detects REDIS_REST_URL and REDIS_REST_TOKEN accurately', () => {
  const prevUrl = process.env['REDIS_REST_URL'];
  const prevTok = process.env['REDIS_REST_TOKEN'];
  try {
    delete process.env['REDIS_REST_URL'];
    delete process.env['REDIS_REST_TOKEN'];
    assert.equal(hasEdgeRestStore(), false);

    process.env['REDIS_REST_URL'] = 'https://edge-redis.example.test';
    assert.equal(hasEdgeRestStore(), false);

    process.env['REDIS_REST_TOKEN'] = 'edge-secret-token';
    assert.equal(hasEdgeRestStore(), true);
  } finally {
    if (prevUrl === undefined) delete process.env['REDIS_REST_URL'];
    else process.env['REDIS_REST_URL'] = prevUrl;
    if (prevTok === undefined) delete process.env['REDIS_REST_TOKEN'];
    else process.env['REDIS_REST_TOKEN'] = prevTok;
  }
});

test('enforceNodeRedisRateLimit enforces RESP2 Redis, throws 429 on deny, skips Edge-stamped requests, and probes health', async () => {
  const prevKeys = [
    'RATE_LIMIT_BACKEND',
    'RATE_LIMIT_FAILURE_MODE',
    'REDIS_URL',
    'REDIS_HOST',
    'REDIS_PORT',
    'REDIS_REST_URL',
    'REDIS_REST_TOKEN',
  ] as const;
  const saved = new Map<string, string | undefined>();
  for (const k of prevKeys) saved.set(k, process.env[k]);

  let evalCalls = 0;
  let allowNext = true;
  const server = net.createServer((socket) => {
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (text.includes('PING')) {
        socket.write('+PONG\r\n');
      } else if (text.includes('AUTH')) {
        socket.write('+OK\r\n');
      } else if (text.includes('EVAL')) {
        evalCalls += 1;
        socket.write(allowNext ? '*2\r\n:1\r\n:4\r\n' : '*2\r\n:0\r\n:6\r\n');
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as net.AddressInfo;

  try {
    resetNodeRedisStoreForTests();
    resetRateLimitStoreForTests();
    delete process.env['REDIS_REST_URL'];
    delete process.env['REDIS_REST_TOKEN'];
    delete process.env['REDIS_HOST'];
    delete process.env['REDIS_PORT'];
    delete process.env['REDIS_URL'];
    process.env['RATE_LIMIT_BACKEND'] = 'redis';
    process.env['RATE_LIMIT_FAILURE_MODE'] = 'fail_closed';

    // Missing URL reports redis_configured_unattached.
    const unattached = await probeNodeRedisHealth();
    assert.equal(unattached.reachable, false);
    assert.equal(unattached.mode, 'redis_configured_unattached');

    // Point at ephemeral RESP2 Redis server.
    process.env['REDIS_URL'] = `redis://127.0.0.1:${addr.port}`;
    resetNodeRedisStoreForTests();

    const healthy = await probeNodeRedisHealth();
    assert.equal(healthy.reachable, true);
    assert.equal(healthy.mode, 'redis_distributed');

    // Allowed request consumes Redis quota.
    allowNext = true;
    const allowedRes = await enforceNodeRedisRateLimit(
      new Request('https://meridian.internal/api/v1/pipelines', { method: 'GET' }),
    );
    assert.ok(allowedRes);
    assert.equal(allowedRes.allowed, true);
    assert.equal(allowedRes.backend, 'redis_distributed');
    assert.equal(evalCalls, 1);

    // Request already enforced at Edge via HTTP Redis REST is not double-counted.
    const skippedRes = await enforceNodeRedisRateLimit(
      new Request('https://meridian.internal/api/v1/pipelines', {
        method: 'GET',
        headers: { [INTERNAL_RL_ENFORCED_HEADER]: 'redis_distributed' },
      }),
    );
    assert.equal(skippedRes, null);
    assert.equal(evalCalls, 1);

    // Denied request throws RateLimitExceededError (HTTP 429 + Retry-After/Mode headers).
    allowNext = false;
    await assert.rejects(
      () =>
        enforceNodeRedisRateLimit(
          new Request('https://meridian.internal/api/v1/pipelines', { method: 'POST' }),
        ),
      (err: unknown) => {
        assert.ok(err instanceof RateLimitExceededError);
        assert.equal(err.status, 429);
        assert.ok(err.headers['Retry-After']);
        assert.equal(err.headers['X-RateLimit-Bucket'], 'mutation');
        assert.equal(err.headers['X-RateLimit-Mode'], 'redis_distributed');
        return true;
      },
    );
    assert.equal(evalCalls, 2);

    // After server stops, probeNodeRedisHealth surfaces redis_degraded_fail_closed.
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const down = await probeNodeRedisHealth();
    assert.equal(down.reachable, false);
    assert.equal(down.mode, 'redis_degraded_fail_closed');
  } finally {
    resetNodeRedisStoreForTests();
    resetRateLimitStoreForTests();
    for (const k of prevKeys) {
      const val = saved.get(k);
      if (val === undefined) delete process.env[k];
      else process.env[k] = val;
    }
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});
