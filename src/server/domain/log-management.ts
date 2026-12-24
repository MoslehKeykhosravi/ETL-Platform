/**
 * Shared domain rules for log retention, protected audit record classification,
 * and compliance safeguards across audit_logs, application_logs, and execution_logs.
 */

export const DEFAULT_LOG_RETENTION_DAYS = 90;
export const MAX_BULK_DELETE_IDS = 500;
export const MIN_DELETION_REASON_LENGTH = 8;

export type LogSource = 'application_logs' | 'execution_logs';

/**
 * Audit actions that form the chain-of-custody for destructive operations and
 * platform initialization. These records can never be deleted through the API.
 */
export const PROTECTED_AUDIT_ACTIONS: readonly string[] = [
  'AUDIT_LOG_DELETED',
  'AUDIT_LOGS_BULK_DELETED',
  'AUDIT_LOGS_CLEARED',
  'LOG_DELETED',
  'LOGS_BULK_DELETED',
  'LOGS_CLEARED',
  'APPLICATION_LOG_DELETED',
  'APPLICATION_LOGS_DELETED',
  'EXECUTION_LOG_DELETED',
  'EXECUTION_LOGS_DELETED',
  'AUTH_ADMIN_INITIALIZED',
  'TENANT_PERMANENTLY_DELETED',
];

export const PROTECTED_AUDIT_RESOURCE_TYPES: readonly string[] = [
  'protected_audit',
  'audit_log',
  'log_retention',
];

const PROTECTED_ACTION_SET = new Set(PROTECTED_AUDIT_ACTIONS);
const PROTECTED_RESOURCE_SET = new Set(PROTECTED_AUDIT_RESOURCE_TYPES);

export function isProtectedAuditRecord(record: { action: string; resourceType: string }): boolean {
  const action = record.action.trim();
  const resourceType = record.resourceType.trim().toLowerCase();
  if (PROTECTED_ACTION_SET.has(action)) return true;
  if (PROTECTED_RESOURCE_SET.has(resourceType)) return true;
  if (/^PROTECTED_AUDIT_/i.test(action)) return true;
  if (/^AUDIT_LOG(S)?_(DELETE|CLEAR|PURGE)/i.test(action)) return true;
  if (/^LOG(S)?_(DELETE|CLEAR|PURGE)/i.test(action)) return true;
  return false;
}

export function normalizeRetentionDays(value: unknown, fallback = DEFAULT_LOG_RETENTION_DAYS): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(Math.floor(parsed), 3650);
}

export function computeRetentionCutoff(retentionDays: number, now = new Date()): Date {
  const safeDays = normalizeRetentionDays(retentionDays);
  return new Date(now.getTime() - safeDays * 24 * 60 * 60 * 1000);
}

export function isWithinRetentionWindow(
  timestamp: Date | string,
  retentionDays: number,
  now = new Date(),
): boolean {
  const ts = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(ts.getTime())) return true;
  return ts.getTime() > computeRetentionCutoff(retentionDays, now).getTime();
}

export function validateDeletionReason(raw: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  if (reason.length < MIN_DELETION_REASON_LENGTH) {
    return {
      ok: false,
      error: `Provide a deletion reason of at least ${MIN_DELETION_REASON_LENGTH} characters for the protected audit trail.`,
    };
  }
  if (reason.length > 500) {
    return { ok: false, error: 'Deletion reason must be 500 characters or fewer.' };
  }
  return { ok: true, reason };
}

export function parseBeforeDate(raw: unknown): Date | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const parsed = new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed;
}
