import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkRateLimit,
  resetRateLimitStoreForTests,
  resolveRateLimitBucket,
} from '../security/rate-limit';
import { isBlockedOutboundAddress } from '../infrastructure/connectivity';
import { isReservedSettingKey } from '../modules/settings/repository';
import { parseSqlColumnLineage } from '@legacy/shared/lib/phase5-governance';
import { validateAlertTarget } from '@legacy/shared/lib/phase4-ops';
import {
  buildPipelineGitManifest,
  canApprovePromotion,
  validateGitRepositoryConfig,
} from '@legacy/shared/lib/phase6-release';

test('resolveRateLimitBucket assigns strict probe and worker buckets accurately', () => {
  assert.equal(resolveRateLimitBucket('/api/v1/health', 'GET'), 'health');
  assert.equal(resolveRateLimitBucket('/api/v1/workers/heartbeat', 'POST'), 'worker');
  assert.equal(resolveRateLimitBucket('/api/v1/connections/12/test', 'POST'), 'probe');
  assert.equal(resolveRateLimitBucket('/api/v1/airflow/sync', 'POST'), 'probe');
  assert.equal(resolveRateLimitBucket('/api/v1/pipelines/4/backfill', 'POST'), 'probe');
  assert.equal(resolveRateLimitBucket('/api/v1/tenants', 'GET'), 'read');
  assert.equal(resolveRateLimitBucket('/api/v1/tenants', 'POST'), 'mutation');
});

test('checkRateLimit enforces probe limit and resets cleanly after window expires', () => {
  resetRateLimitStoreForTests();
  const baseTime = 1_700_000_000_000;
  for (let i = 0; i < 15; i += 1) {
    const res = checkRateLimit('203.0.113.10', 'probe', baseTime + i * 10);
    assert.equal(res.allowed, true);
  }
  const blocked = checkRateLimit('203.0.113.10', 'probe', baseTime + 500);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSeconds >= 1);

  const otherClient = checkRateLimit('203.0.113.11', 'probe', baseTime + 500);
  assert.equal(otherClient.allowed, true);

  const afterReset = checkRateLimit('203.0.113.10', 'probe', baseTime + 61_000);
  assert.equal(afterReset.allowed, true);
});

test('isBlockedOutboundAddress blocks loopback, private CIDRs, and cloud metadata endpoints', () => {
  assert.equal(isBlockedOutboundAddress('localhost'), true);
  assert.equal(isBlockedOutboundAddress('127.0.0.1'), true);
  assert.equal(isBlockedOutboundAddress('10.2.3.4'), true);
  assert.equal(isBlockedOutboundAddress('192.168.1.25'), true);
  assert.equal(isBlockedOutboundAddress('172.16.0.5'), true);
  assert.equal(isBlockedOutboundAddress('169.254.169.254'), true);
  assert.equal(isBlockedOutboundAddress('metadata.google.internal'), true);
  assert.equal(isBlockedOutboundAddress('::1'), true);
  assert.equal(isBlockedOutboundAddress('db.example-warehouse.com'), false);
});

test('isReservedSettingKey protects secret, token, password, and internal keys', () => {
  assert.equal(isReservedSettingKey('alert_channel_secrets'), true);
  assert.equal(isReservedSettingKey('git_repository_secret'), true);
  assert.equal(isReservedSettingKey('worker_registry'), true);
  assert.equal(isReservedSettingKey('custom_api_token'), true);
  assert.equal(isReservedSettingKey('smtp_password'), true);
  assert.equal(isReservedSettingKey('retention_policy'), false);
});

test('Phase 1E governance & release checks block unsafe SQL, non-HTTPS webhooks, and self-approved prod promotions', () => {
  const sqlBlocked = parseSqlColumnLineage('DROP TABLE sales.orders', 'mart.orders');
  assert.ok(sqlBlocked.error && sqlBlocked.error.length > 0);

  const badWebhook = validateAlertTarget('slack', 'http://127.0.0.1/hook');
  assert.equal(badWebhook.valid, false);

  const badGit = validateGitRepositoryConfig({
    repoUrl: 'http://github.com/org/repo.git',
    branch: 'main',
    rootPath: '../secrets',
  });
  assert.equal(badGit.valid, false);

  const selfApprove = canApprovePromotion({
    requesterEmail: 'alice@company.com',
    approverEmail: 'alice@company.com',
    targetEnv: 'production',
  });
  assert.equal(selfApprove.allowed, false);

  const manifest = buildPipelineGitManifest(
    {
      name: 'Orders Sync',
      description: 'Test',
      environment: 'staging',
      extractionMode: 'incremental',
      sourceTable: 'sales.orders',
      targetTable: 'mart.orders',
      scheduleCron: '0 * * * *',
      watermarkColumn: 'updated_at',
      configJson: { apiKey: 'should-redact', batchSize: 1000 },
    },
    2,
    'pipelines',
  );
  assert.equal(manifest.content.includes('should-redact'), false);
});
