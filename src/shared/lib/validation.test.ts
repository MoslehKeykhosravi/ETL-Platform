import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createConnectionSchema,
  createPipelineSchema,
  createTenantSchema,
  isAllowedConnectionHost,
  isValidCronExpression,
  updateTenantSchema,
} from './validation';
import { formatDateTime } from './format';

test('isAllowedConnectionHost blocks metadata and protocol-prefixed inputs', () => {
  assert.equal(isAllowedConnectionHost('169.254.169.254').valid, false);
  assert.equal(isAllowedConnectionHost('metadata.google.internal').valid, false);
  assert.equal(isAllowedConnectionHost('https://db.example.com').valid, false);
  assert.equal(isAllowedConnectionHost('sql-erp.example.com').valid, true);
});

test('isValidCronExpression validates standard 5-field cron schedules', () => {
  assert.equal(isValidCronExpression('0 */2 * * *'), true);
  assert.equal(isValidCronExpression('30 6 * * 1-5'), true);
  assert.equal(isValidCronExpression('invalid cron'), false);
  assert.equal(isValidCronExpression('0 0 * *'), false);
});

test('createTenantSchema requires only name and defaults description and status', () => {
  const minimal = createTenantSchema.safeParse({ name: 'Tehran Analytics' });
  assert.equal(minimal.success, true);
  if (minimal.success) {
    assert.equal(minimal.data.name, 'Tehran Analytics');
    assert.equal(minimal.data.description, '');
    assert.equal(minimal.data.status, 'active');
    assert.equal(minimal.data.code, undefined);
  }

  const withOverrides = createTenantSchema.safeParse({
    name: 'Legacy Client',
    timezone: 'UTC',
    language: 'fr',
    storageQuotaGb: 99999,
    maxConcurrentPipelines: 500,
    retentionDays: 1,
  });
  assert.equal(withOverrides.success, true);
  if (withOverrides.success) {
    assert.equal('timezone' in withOverrides.data, false);
    assert.equal('language' in withOverrides.data, false);
    assert.equal('storageQuotaGb' in withOverrides.data, false);
    assert.equal('maxConcurrentPipelines' in withOverrides.data, false);
    assert.equal('retentionDays' in withOverrides.data, false);
  }

  const tooShort = createTenantSchema.safeParse({ name: 'A' });
  assert.equal(tooShort.success, false);
});

test('createPipelineSchema allows omitting pipeline code and initial source/destination tables', () => {
  const designerPayload = createPipelineSchema.safeParse({
    tenantId: 1,
    name: 'ERP Orders Sync',
    description: 'Extracts orders',
    pipelineType: 'incremental',
    environment: 'production',
  });
  assert.equal(designerPayload.success, true);
  if (designerPayload.success) {
    assert.equal(designerPayload.data.code, undefined);
    assert.equal(designerPayload.data.sourceTable, '');
    assert.equal(designerPayload.data.destinationTable, '');
  }

  const legacyExplicit = createPipelineSchema.safeParse({
    tenantId: 1,
    code: 'ERP_ORDERS_LEGACY',
    name: 'Legacy Pipeline',
    sourceTable: 'dbo.Orders',
    destinationTable: 'dw.fact_orders',
  });
  assert.equal(legacyExplicit.success, true);
  if (legacyExplicit.success) {
    assert.equal(legacyExplicit.data.code, 'ERP_ORDERS_LEGACY');
  }

  const invalidCode = createPipelineSchema.safeParse({
    tenantId: 1,
    code: 'bad code!',
    name: 'Invalid Code Pipeline',
  });
  assert.equal(invalidCode.success, false);
});

test('createConnectionSchema allows omitting code, description, and extraParams', () => {
  const minimal = createConnectionSchema.safeParse({
    tenantId: 1,
    name: 'ERP SQL Server Primary',
    type: 'sqlserver',
    role: 'source',
    host: 'sql.corp.example.com',
    port: 1433,
  });
  assert.equal(minimal.success, true);
  if (minimal.success) {
    assert.equal(minimal.data.code, undefined);
    assert.equal(minimal.data.description, '');
    assert.deepEqual(minimal.data.extraParams, {});
  }

  const withCode = createConnectionSchema.safeParse({
    tenantId: 1,
    code: 'SQL_LEGACY_01',
    name: 'Legacy SQL',
    type: 'sqlserver',
    host: 'sql.corp.example.com',
    port: 1433,
  });
  assert.equal(withCode.success, true);
  if (withCode.success) {
    assert.equal(withCode.data.code, 'SQL_LEGACY_01');
  }

  const invalidCode = createConnectionSchema.safeParse({
    tenantId: 1,
    code: 'bad code!',
    name: 'Bad Code',
    type: 'sqlserver',
    host: 'sql.corp.example.com',
    port: 1433,
  });
  assert.equal(invalidCode.success, false);
});

test('updateTenantSchema ignores timezone and language overrides', () => {
  const parsed = updateTenantSchema.safeParse({
    name: 'Updated Name',
    description: 'Ops unit',
    timezone: 'America/New_York',
    language: 'de',
  });
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.description, 'Ops unit');
    assert.equal('timezone' in parsed.data, false);
    assert.equal('language' in parsed.data, false);
  }
});

test('formatDateTime formats UTC timestamps in Asia/Tehran timezone', () => {
  // 2026-06-15T10:00:00.000Z in Asia/Tehran (UTC+03:30) is 13:30.
  const formatted = formatDateTime('2026-06-15T10:00:00.000Z', 'en');
  assert.match(formatted, /13:30/);
});

