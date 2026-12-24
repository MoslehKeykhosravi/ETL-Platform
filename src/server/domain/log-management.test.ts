import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_LOG_RETENTION_DAYS,
  computeRetentionCutoff,
  isProtectedAuditRecord,
  isWithinRetentionWindow,
  normalizeRetentionDays,
  parseBeforeDate,
  validateDeletionReason,
} from './log-management.ts';
import {
  isNotificationReadSettingKey,
  notificationReadSettingKey,
  sanitizeNotificationId,
} from '../infrastructure/notification-read-store.ts';
import { createAccess } from '../middleware/access.ts';

const testRoles = [
  { id: 'platform_admin', name: 'Administrator', description: '', system: true, permissions: [] },
  { id: 'tenant_admin', name: 'Tenant Admin', description: '', system: true, permissions: ['logs:read', 'audit:read', 'logs:delete', 'audit:delete'] },
  { id: 'auditor', name: 'Auditor', description: '', system: true, permissions: ['logs:read', 'audit:read'] },
];

test('protected audit records cannot be classified as deletable', () => {
  assert.equal(isProtectedAuditRecord({ action: 'AUDIT_LOG_DELETED', resourceType: 'audit' }), true);
  assert.equal(isProtectedAuditRecord({ action: 'AUDIT_LOGS_BULK_DELETED', resourceType: 'audit' }), true);
  assert.equal(isProtectedAuditRecord({ action: 'AUDIT_LOGS_CLEARED', resourceType: 'audit' }), true);
  assert.equal(isProtectedAuditRecord({ action: 'LOGS_CLEARED', resourceType: 'logs' }), true);
  assert.equal(isProtectedAuditRecord({ action: 'LOGS_BULK_DELETED', resourceType: 'logs' }), true);
  assert.equal(isProtectedAuditRecord({ action: 'AUTH_ADMIN_INITIALIZED', resourceType: 'user' }), true);
  assert.equal(isProtectedAuditRecord({ action: 'CUSTOM_ACTION', resourceType: 'protected_audit' }), true);
  assert.equal(isProtectedAuditRecord({ action: 'CONNECTION_TESTED', resourceType: 'connection' }), false);
  assert.equal(isProtectedAuditRecord({ action: 'AUTH_LOGIN', resourceType: 'session' }), false);
});

test('retention window accurately guards recent records', () => {
  const now = new Date('2026-12-24T12:00:00Z');
  const tenDaysAgo = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
  const hundredDaysAgo = new Date(now.getTime() - 100 * 24 * 60 * 60 * 1000);

  assert.equal(normalizeRetentionDays(undefined), DEFAULT_LOG_RETENTION_DAYS);
  assert.equal(normalizeRetentionDays(-5), DEFAULT_LOG_RETENTION_DAYS);
  assert.equal(normalizeRetentionDays(30), 30);
  assert.ok(computeRetentionCutoff(90, now).getTime() < tenDaysAgo.getTime());
  assert.equal(isWithinRetentionWindow(tenDaysAgo, 90, now), true);
  assert.equal(isWithinRetentionWindow(hundredDaysAgo, 90, now), false);
});

test('deletion reason and cutoff date validation enforce safeguards', () => {
  assert.equal(validateDeletionReason('').ok, false);
  assert.equal(validateDeletionReason('short').ok, false);
  const ok = validateDeletionReason('Quarterly retention cleanup for staging');
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.reason, 'Quarterly retention cleanup for staging');
  assert.equal(parseBeforeDate('not-a-date'), undefined);
  assert.ok(parseBeforeDate('2026-01-01') instanceof Date);
});

test('only platform administrators hold logs:delete and audit:delete permissions', () => {
  const adminAccess = createAccess('platform_admin', [], testRoles);
  assert.deepEqual(adminAccess.scopeFor('audit:delete'), { mode: 'all' });
  assert.deepEqual(adminAccess.scopeFor('logs:delete'), { mode: 'all' });

  const tenantAdminAccess = createAccess('tenant_admin', [{ tenantId: 1, role: 'tenant_admin' }], testRoles, 1);
  assert.equal(tenantAdminAccess.scopeFor('audit:delete'), null);
  assert.equal(tenantAdminAccess.scopeFor('logs:delete'), null);
  assert.deepEqual(tenantAdminAccess.scopeFor('audit:read'), { mode: 'ids', tenantIds: [1] });

  const auditorAccess = createAccess('auditor', [{ tenantId: 1, role: 'auditor' }], testRoles, 1);
  assert.equal(auditorAccess.scopeFor('audit:delete'), null);
  assert.equal(auditorAccess.scopeFor('logs:delete'), null);
});

test('notification read-state keys and IDs are safely normalized', () => {
  const key = notificationReadSettingKey('Admin@Example.com');
  assert.equal(key, 'notification_feed_reads:admin@example.com');
  assert.equal(isNotificationReadSettingKey(key), true);
  assert.equal(isNotificationReadSettingKey('etl_defaults'), false);
  assert.equal(sanitizeNotificationId('exec-fail-42'), 'exec-fail-42');
  assert.equal(sanitizeNotificationId('sched-1-0 * * * *'), 'sched-1-0 * * * *');
  assert.equal(sanitizeNotificationId('sched-2-0,30 9-17 * * 1-5'), 'sched-2-0,30 9-17 * * 1-5');
  assert.equal(sanitizeNotificationId('<script>alert(1)</script>'), null);
  assert.equal(sanitizeNotificationId('bad\nid'), null);
  assert.equal(sanitizeNotificationId('a'.repeat(201)), null);
  assert.equal(sanitizeNotificationId(''), null);
});
