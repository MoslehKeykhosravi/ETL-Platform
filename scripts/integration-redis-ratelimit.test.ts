/**
 * Live Redis distributed rate-limiting integration test.
 *
 * Skips cleanly when `REDIS_URL` is not configured.
 * Run in staging/CI against a real Redis 7.4+ instance:
 *   REDIS_URL=redis://127.0.0.1:6379 npx tsx --tsconfig apps/web/tsconfig.json --test scripts/integration-redis-ratelimit.test.ts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  NodeRedisRateLimitStore,
  parseRedisUrl,
} from '../apps/web/src/server/security/rate-limit-redis-node';
import {
  checkRateLimitAsync,
  extractClientKey,
  resetRateLimitStoreForTests,
} from '../apps/web/src/server/security/rate-limit';

const REDIS_URL = process.env['REDIS_URL']?.trim();

test('Redis distributed rate limiting: multi-instance sharing, concurrency, expiration, proxy hops & failure mode', async (t) => {
  if (!REDIS_URL) {
    t.skip('REDIS_URL is not configured; live Redis rate-limit integration test skipped.');
    return;
  }

  const conn = parseRedisUrl(REDIS_URL);
  const runPrefix = `meridian:rl:it:${crypto.randomBytes(6).toString('hex')}`;
  const storeA = new NodeRedisRateLimitStore({ ...conn, timeoutMs: 2500 });
  const storeB = new NodeRedisRateLimitStore({ ...conn, timeoutMs: 2500 });

  // 1. Two independent instances share the same rate-limit quota.
  const sharedKey = `${runPrefix}:shared`;
  const r1 = await storeA.consume(sharedKey, 3, 5_000, Date.now());
  const r2 = await storeB.consume(sharedKey, 3, 5_000, Date.now());
  const r3 = await storeA.consume(sharedKey, 3, 5_000, Date.now());
  const r4 = await storeB.consume(sharedKey, 3, 5_000, Date.now());
  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, true);
  assert.equal(r4.allowed, false, 'Instance B must observe quota exhausted via instance A');

  // 2. Concurrent requests are counted atomically via Lua script.
  const concKey = `${runPrefix}:concurrent`;
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, idx) =>
      (idx % 2 === 0 ? storeA : storeB).consume(concKey, 5, 5_000, Date.now()),
    ),
  );
  const allowedCount = results.filter((r) => r.allowed).length;
  const blockedCount = results.filter((r) => !r.allowed).length;
  assert.equal(allowedCount, 5, 'Exactly 5 concurrent requests should succeed');
  assert.equal(blockedCount, 7, 'Remaining 7 concurrent requests should be throttled');

  // 3. Window expiration restores capacity cleanly (no permanent lockout).
  const expKey = `${runPrefix}:expiring`;
  const e1 = await storeA.consume(expKey, 1, 350, Date.now());
  const e2 = await storeB.consume(expKey, 1, 350, Date.now());
  assert.equal(e1.allowed, true);
  assert.equal(e2.allowed, false);
  await new Promise((resolve) => setTimeout(resolve, 450));
  const e3 = await storeB.consume(expKey, 1, 350, Date.now());
  assert.equal(e3.allowed, true, 'Quota must recover after sliding window expires');

  // 4. Client IP extraction & right-side proxy hop protection.
  const directReq = new Request('https://meridian.test/api/v1/pipelines', {
    headers: { 'x-forwarded-for': '203.0.113.99' },
  });
  assert.equal(extractClientKey(directReq, false, 1), 'local', 'Untrusted proxy headers must be ignored');
  const spoofedReq = new Request('https://meridian.test/api/v1/pipelines', {
    headers: { 'x-forwarded-for': '1.2.3.4, 198.51.100.10, 10.0.0.5' },
  });
  assert.equal(
    extractClientKey(spoofedReq, true, 1),
    '10.0.0.5',
    'Right-side hop selection must ignore spoofed leading X-Forwarded-For values',
  );
  assert.equal(extractClientKey(spoofedReq, true, 2), '198.51.100.10');

  // 5. Unreachable Redis endpoint triggers documented fail-closed mode without hanging.
  resetRateLimitStoreForTests();
  const unreachableStore = new NodeRedisRateLimitStore({
    host: '127.0.0.1',
    port: 1,
    timeoutMs: 500,
  });
  const broken = await checkRateLimitAsync('client-fallback-check', 'read', {
    store: unreachableStore,
    failureMode: 'fail_closed',
  });
  assert.equal(broken.allowed, false);
  assert.equal(broken.backend, 'redis_degraded_fail_closed');
  resetRateLimitStoreForTests();
});
