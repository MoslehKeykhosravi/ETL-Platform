import type { ActorContext } from '@/server/security/auth-boundary';
import { assertPermission, assertTenantScope } from '@/server/security/auth-service';
import { buildHealthReport } from '@/server/infrastructure/health';
import {
  getDashboardSummaryScoped,
  listApplicationLogsScoped,
  listAuditLogsScoped,
} from './repository';

export async function getDashboardSummaryForActor(actor: ActorContext, requestedTenantId?: number) {
  assertPermission(actor, 'monitoring:read');
  const scope = assertTenantScope(actor, requestedTenantId);
  const summary = await getDashboardSummaryScoped(scope);
  return {
    ...summary,
    infrastructure: buildHealthReport().infrastructure,
  };
}

export async function listLogsForActor(
  actor: ActorContext,
  options?: { tenantId?: number; level?: string; limit?: number },
) {
  assertPermission(actor, 'monitoring:read');
  const scope = assertTenantScope(actor, options?.tenantId);
  return listApplicationLogsScoped(scope, { level: options?.level, limit: options?.limit });
}

export async function listAuditForActor(
  actor: ActorContext,
  options?: { tenantId?: number; limit?: number },
) {
  assertPermission(actor, 'user:read');
  const scope = assertTenantScope(actor, options?.tenantId);
  return listAuditLogsScoped(scope, options?.limit);
}
