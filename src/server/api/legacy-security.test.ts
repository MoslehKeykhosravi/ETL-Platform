import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { v1Router } from './v1-router.ts';
import {
  buildTenantScopeCondition,
  canAccessTenant,
  resolveEffectiveTenantFilter,
} from '../middleware/tenant-scope.ts';
import { isBlockedOutboundAddress, probeTcpConnection } from '../infrastructure/connectivity.ts';
import { isAllowedConnectionHost } from '../../shared/lib/validation.ts';
import {
  SecretConfigurationError,
  decryptSecret,
  encryptSecret,
  isSecretEncryptionConfigured,
} from '../infrastructure/crypto.ts';
import { connections } from '../../db/schema.ts';

function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1', v1Router);
  return new Promise<{ server: http.Server; baseUrl: string }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/api/v1` });
    });
  });
}

test('v1Router leaves /health public and returns 401 for all previously exposed enterprise & phase11 routes', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);

    const protectedEndpoints: Array<{ method: string; path: string; body?: object }> = [
      // Previously unauthenticated enterpriseRouter routes
      { method: 'GET', path: '/connections/1/dependencies' },
      { method: 'PATCH', path: '/connections/1', body: { name: 'Test' } },
      { method: 'POST', path: '/connections/test-draft', body: { type: 'postgresql', host: 'example.com', port: 5432 } },
      { method: 'GET', path: '/components' },
      { method: 'GET', path: '/runtime/packages' },
      { method: 'POST', path: '/runtime/check-updates', body: {} },
      { method: 'GET', path: '/runtime/duckdb' },
      { method: 'POST', path: '/runtime/updates/duckdb/approve', body: { targetVersion: '1.1.0' } },
      { method: 'POST', path: '/runtime/updates/duckdb/rollback', body: {} },
      { method: 'GET', path: '/runtime/notifications' },
      { method: 'PATCH', path: '/runtime/notifications/1', body: { status: 'reviewed' } },
      { method: 'GET', path: '/pipelines/1/graph' },
      { method: 'PUT', path: '/pipelines/1/graph', body: { nodes: [], edges: [] } },
      { method: 'POST', path: '/pipelines/1/graph/validate', body: { nodes: [], edges: [] } },
      { method: 'POST', path: '/pipelines/1/graph/auto-layout', body: { nodes: [], edges: [] } },
      { method: 'GET', path: '/schedules' },
      { method: 'GET', path: '/pipelines/1/schedule' },
      { method: 'PUT', path: '/pipelines/1/schedule', body: { mode: 'manual' } },
      { method: 'GET', path: '/executions/1/nodes' },
      { method: 'POST', path: '/executions/1/cancel' },
      { method: 'GET', path: '/data-quality/quarantine' },
      { method: 'GET', path: '/data-quality/quarantine/1' },
      { method: 'POST', path: '/data-quality/quarantine/1/correct', body: { correctedPayload: {}, note: 'fix' } },
      { method: 'POST', path: '/data-quality/quarantine/1/reprocess', body: { strategy: 'upsert_merge' } },
      { method: 'GET', path: '/data-quality/reports' },
      // Previously misplaced phase11Router routes
      { method: 'GET', path: '/phase11/checkpoints' },
      { method: 'POST', path: '/phase11/executions/1/resume' },
      { method: 'GET', path: '/phase11/schema-evolution' },
      { method: 'POST', path: '/phase11/schema-evolution/compare', body: {} },
      { method: 'POST', path: '/phase11/schema-evolution/1/approve', body: {} },
      { method: 'GET', path: '/phase11/quotas' },
      { method: 'PUT', path: '/phase11/quotas/1', body: {} },
      { method: 'GET', path: '/phase11/observability' },
      { method: 'POST', path: '/phase11/observability/evaluate', body: {} },
      { method: 'GET', path: '/phase11/benchmarks' },
      { method: 'POST', path: '/phase11/benchmarks', body: {} },
      { method: 'GET', path: '/phase11/lineage' },
      { method: 'GET', path: '/phase11/plugins' },
      { method: 'POST', path: '/phase11/promotions/preflight', body: {} },
      // Core v1Router endpoints
      { method: 'GET', path: '/connections' },
      { method: 'GET', path: '/pipelines' },
      { method: 'GET', path: '/executions' },
      { method: 'GET', path: '/metadata' },
      { method: 'GET', path: '/quality-rules' },
      { method: 'GET', path: '/logs' },
      { method: 'GET', path: '/audit' },
      { method: 'POST', path: '/workers/heartbeat', body: { workerId: 'w1' } },
    ];

    for (const ep of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : undefined,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 (no token) for ${ep.method} ${ep.path}, got ${res.status}`);

      const badHeaderRes = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: {
          Authorization: 'Basic abc123',
          ...(ep.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(
        badHeaderRes.status,
        401,
        `Expected 401 (malformed auth header) for ${ep.method} ${ep.path}, got ${badHeaderRes.status}`,
      );
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('tenant scope helpers isolate foreign tenants and zero-membership users', () => {
  const adminScope = { mode: 'all' as const };
  const tenantOneScope = { mode: 'ids' as const, tenantIds: [1] };
  const emptyScope = { mode: 'ids' as const, tenantIds: [] };

  assert.equal(canAccessTenant(adminScope, 99), true);
  assert.equal(canAccessTenant(tenantOneScope, 1), true);
  assert.equal(canAccessTenant(tenantOneScope, 2), false);
  assert.equal(canAccessTenant(tenantOneScope, null), false);
  assert.equal(canAccessTenant(emptyScope, 1), false);

  assert.equal(resolveEffectiveTenantFilter(tenantOneScope, 2).allowed, false);
  assert.equal(resolveEffectiveTenantFilter(tenantOneScope, 1).filterTenantId, 1);

  assert.equal(buildTenantScopeCondition(connections.tenantId, adminScope), undefined);
  assert.ok(buildTenantScopeCondition(connections.tenantId, tenantOneScope));
  assert.ok(buildTenantScopeCondition(connections.tenantId, emptyScope));
});

test('legacy SSRF protections block IPv4-mapped IPv6, link-local, ULA, and metadata hosts', () => {
  const blocked = [
    'localhost',
    'sub.localhost',
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '192.168.1.10',
    '169.254.169.254',
    'metadata.google.internal',
    'metadata.goog',
    'metadata',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
  ];
  for (const host of blocked) {
    assert.equal(isBlockedOutboundAddress(host), true, `Expected ${host} to be blocked`);
  }
  assert.equal(isBlockedOutboundAddress('db.example.com'), false);
  assert.equal(isAllowedConnectionHost('[fe80::1]').valid, false);
  assert.equal(isAllowedConnectionHost('::ffff:169.254.169.254').valid, false);
  assert.equal(isAllowedConnectionHost('metadata').valid, false);
});

test('legacy crypto.ts supports multi-version AES-256-GCM key rotation and fails closed', () => {
  const prevKey = process.env['SECRET_ENCRYPTION_KEY'];
  const prevVer = process.env['SECRET_ENCRYPTION_KEY_VERSION'];
  const prevOld = process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'];
  const keyV1 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const keyV2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

  try {
    delete process.env['SECRET_ENCRYPTION_KEY'];
    assert.equal(isSecretEncryptionConfigured(), false);
    assert.throws(
      () => encryptSecret('secret'),
      (err: unknown) => err instanceof SecretConfigurationError && /SECRET_ENCRYPTION_KEY/.test(err.message),
    );

    process.env['SECRET_ENCRYPTION_KEY'] = keyV1;
    assert.equal(isSecretEncryptionConfigured(), true);
    process.env['SECRET_ENCRYPTION_KEY_VERSION'] = '1';
    delete process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'];
    const envV1 = encryptSecret('legacy-secret-v1');
    assert.equal(envV1.keyVersion, 1);

    process.env['SECRET_ENCRYPTION_KEY'] = keyV2;
    process.env['SECRET_ENCRYPTION_KEY_VERSION'] = '2';
    process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'] = `1:${keyV1}`;
    const envV2 = encryptSecret('legacy-secret-v2');
    assert.equal(envV2.keyVersion, 2);
    assert.equal(decryptSecret(envV1), 'legacy-secret-v1');
    assert.equal(decryptSecret(envV2), 'legacy-secret-v2');

    assert.throws(
      () => decryptSecret({ ...envV1, keyVersion: 99 }),
      /keyVersion=99/,
    );
  } finally {
    if (prevKey === undefined) delete process.env['SECRET_ENCRYPTION_KEY'];
    else process.env['SECRET_ENCRYPTION_KEY'] = prevKey;
    if (prevVer === undefined) delete process.env['SECRET_ENCRYPTION_KEY_VERSION'];
    else process.env['SECRET_ENCRYPTION_KEY_VERSION'] = prevVer;
    if (prevOld === undefined) delete process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'];
    else process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS'] = prevOld;
  }
});

test('probeTcpConnection handles SQL Server named instances safely and blocks private instance hosts', async () => {
  const privateInst = await probeTcpConnection('127.0.0.1\\SQLEXPRESS', 1433, 500);
  assert.equal(privateInst.reachable, false);
  assert.equal(privateInst.status, 'warning');
  assert.match(privateInst.message, /Private\/loopback/);

  const emptyHost = await probeTcpConnection('\\SQLEXPRESS', 1433, 500);
  assert.equal(emptyHost.reachable, false);
  assert.equal(emptyHost.status, 'error');
  assert.match(emptyHost.message, /empty/i);

  const unresolvedInst = await probeTcpConnection('nonexistent-sql-instance.invalid\\gradian', 1433, 500);
  assert.equal(unresolvedInst.reachable, false);
  assert.equal(unresolvedInst.status, 'error');
  assert.match(unresolvedInst.message, /named instance/i);
});
