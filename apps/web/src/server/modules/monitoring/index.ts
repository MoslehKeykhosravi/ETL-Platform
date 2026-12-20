import type { ModuleReadinessItem } from '@/shared/types/api';

/**
 * Monitoring & Logs Module Boundary (Phase 1B Scaffold)
 *
 * Planned DDD layers (Phase 1C / 1F):
 * - domain/: StructuredLogEntry, AuditEvent, AlertWebhookRule
 * - application/: QueryLogsUseCase, QueryAuditTrailUseCase, DispatchAlertUseCase
 * - infrastructure/: DrizzleLogRepository (`application_logs`, `execution_logs`, `audit_logs`)
 */
export const MONITORING_MODULE: ModuleReadinessItem = {
  id: 'monitoring',
  label: 'Monitoring & Logs',
  domain: 'Operations',
  targetPhase: '1C',
  status: 'boundary_ready',
  legacySource: 'src/server/infrastructure/logger.ts, phase4-orchestration.ts',
  summary: 'PostgreSQL-backed application, execution, and audit logs plus alerting webhooks.',
};

export interface StructuredLoggerPort {
  moduleName: string;
}
