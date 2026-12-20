import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  ForbiddenError,
  canAccessTenant,
  hasPermission,
  resolveScopedTenantFilter,
} from '../security/rbac';
import { decryptSecret, encryptSecret } from '../security/crypto';
import { matchesWorkerBearerToken } from '../security/auth-service';
import { computeRealFreshnessMinutes } from '../modules/monitoring/repository';
import { isReservedSettingKey } from '../modules/settings/repository';
import { validatePipelineStrategyConfig } from '../modules/pipelines/domain';

test('RBAC restricts tenant:write and settings:write to platform_admin only', () => {
  assert.equal(hasPermission('platform_admin', 'tenant:write'), true);
  assert.equal(hasPermission('platform_admin', 'settings:write'), true);
  assert.equal(hasPermission('tenant_admin', 'tenant:write'), false);
  assert.equal(hasPermission('tenant_admin', 'settings:write'), false);
  assert.equal(hasPermission('data_engineer', 'pipeline:publish'), true);
  assert.equal(hasPermission('data_analyst', 'pipeline:write'), false);
  assert.equal(hasPermission('operator', 'execution:trigger'), true);
  assert.equal(hasPermission('auditor', 'connection:write'), false);
});

test('resolveScopedTenantFilter strictly blocks non-member tenantId requests', () => {
  assert.deepEqual(
    resolveScopedTenantFilter({ role: 'platform_admin', memberTenantIds: [], requestedTenantId: undefined }),
    { mode: 'all' },
  );
  assert.deepEqual(
    resolveScopedTenantFilter({ role: 'data_engineer', memberTenantIds: [1, 3], requestedTenantId: 3 }),
    { mode: 'ids', tenantIds: [3] },
  );
  assert.deepEqual(
    resolveScopedTenantFilter({ role: 'data_engineer', memberTenantIds: [1, 3], requestedTenantId: undefined }),
    { mode: 'ids', tenantIds: [1, 3] },
  );
  assert.throws(
    () => resolveScopedTenantFilter({ role: 'data_engineer', memberTenantIds: [1, 3], requestedTenantId: 99 }),
    ForbiddenError,
  );
  assert.equal(canAccessTenant('tenant_admin', [2], 2), true);
  assert.equal(canAccessTenant('tenant_admin', [2], 5), false);
});

test('AES-256-GCM crypto fails closed when SECRET_ENCRYPTION_KEY is unset and round-trips when set', () => {
  const previous = process.env['SECRET_ENCRYPTION_KEY'];
  try {
    delete process.env['SECRET_ENCRYPTION_KEY'];
    assert.throws(() => encryptSecret('s3cr3t'), /SECRET_ENCRYPTION_KEY/);

    process.env['SECRET_ENCRYPTION_KEY'] = crypto.randomBytes(32).toString('hex');
    const envelope = encryptSecret('top-secret-db-password');
    assert.notEqual(envelope.cipherText, 'top-secret-db-password');
    assert.equal(decryptSecret(envelope), 'top-secret-db-password');
  } finally {
    if (previous === undefined) {
      delete process.env['SECRET_ENCRYPTION_KEY'];
    } else {
      process.env['SECRET_ENCRYPTION_KEY'] = previous;
    }
  }
});

test('matchesWorkerBearerToken fails closed when token is unset and verifies constant-time', () => {
  assert.equal(matchesWorkerBearerToken('Bearer anything', undefined), false);
  assert.equal(matchesWorkerBearerToken('Bearer anything', '   '), false);
  assert.equal(matchesWorkerBearerToken(null, 'worker-secret-token-123'), false);
  assert.equal(matchesWorkerBearerToken('Basic abc', 'worker-secret-token-123'), false);
  assert.equal(matchesWorkerBearerToken('Bearer wrong-token-value', 'worker-secret-token-123'), false);
  assert.equal(matchesWorkerBearerToken('Bearer worker-secret-token-123', 'worker-secret-token-123'), true);
});

test('computeRealFreshnessMinutes returns elapsed minutes or null (no hardcoded 18)', () => {
  const now = new Date('2026-12-20T12:00:00Z');
  assert.equal(computeRealFreshnessMinutes([], now), null);
  assert.equal(
    computeRealFreshnessMinutes([{ status: 'failed', finishedAt: new Date('2026-12-20T11:42:00Z') }], now),
    null,
  );
  assert.equal(
    computeRealFreshnessMinutes(
      [
        { status: 'succeeded', finishedAt: new Date('2026-12-20T11:15:00Z') },
        { status: 'succeeded', finishedAt: new Date('2026-12-20T11:53:00Z') },
      ],
      now,
    ),
    7,
  );
});

test('isReservedSettingKey protects secret and internal keys', () => {
  assert.equal(isReservedSettingKey('alert_channel_secrets'), true);
  assert.equal(isReservedSettingKey('git_repository_secret'), true);
  assert.equal(isReservedSettingKey('worker_registry'), true);
  assert.equal(isReservedSettingKey('custom_api_secret'), true);
  assert.equal(isReservedSettingKey('retention_policy'), false);
});

test('validatePipelineStrategyConfig enforces watermark and primary key requirements', () => {
  assert.equal(
    validatePipelineStrategyConfig({
      extractionStrategy: 'watermark',
      watermarkColumn: null,
      primaryKeyColumn: 'id',
      loadStrategy: 'upsert',
    }).valid,
    false,
  );
  assert.equal(
    validatePipelineStrategyConfig({
      extractionStrategy: 'composite_watermark',
      watermarkColumn: 'updated_at',
      primaryKeyColumn: null,
      loadStrategy: 'append',
    }).valid,
    false,
  );
  assert.equal(
    validatePipelineStrategyConfig({
      extractionStrategy: 'watermark',
      watermarkColumn: 'updated_at',
      primaryKeyColumn: 'id',
      loadStrategy: 'upsert',
    }).valid,
    true,
  );
});
