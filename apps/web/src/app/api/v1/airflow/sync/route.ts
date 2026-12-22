import { reconcileAirflowDags } from '@legacy/shared/lib/phase4-ops';
import { fetchAirflowDags } from '@/server/infrastructure/airflow-client';
import {
  resolveOpsTenantKeyId,
  saveAirflowSyncStateScoped,
} from '@/server/modules/governance/tenant-ops-state';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { listPipelinesScoped } from '@/server/modules/pipelines/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseOptionalTenantIdParam } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'execution:trigger');
    const tenantId = parseOptionalTenantIdParam(request);
    const scope = assertTenantScope(actor, tenantId);
    const opsTenantId = resolveOpsTenantKeyId(scope, tenantId);

    const [pipelineRows, remote] = await Promise.all([
      listPipelinesScoped(scope),
      fetchAirflowDags(),
    ]);
    const rows = reconcileAirflowDags(
      pipelineRows.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        scheduleCron: p.scheduleCron,
      })),
      remote.configured && remote.ok ? remote.dags : null,
    );
    const status = !remote.configured ? 'not_configured' : remote.ok ? 'ok' : 'error';
    const state = {
      tenantId: opsTenantId,
      lastSyncedAt: new Date().toISOString(),
      status: !remote.configured
        ? ('not_configured' as const)
        : remote.ok
          ? ('synced' as const)
          : ('error' as const),
      message: remote.message,
      remoteDagCount: remote.dags?.length ?? 0,
      syncedCount: rows.filter((r) => r.syncStatus === 'synced').length,
      missingCount: rows.filter((r) => r.syncStatus === 'missing_in_airflow').length,
      mismatchCount: rows.filter((r) => r.syncStatus === 'schedule_mismatch').length,
      pausedCount: rows.filter((r) => r.syncStatus === 'paused_in_airflow').length,
    };

    await saveAirflowSyncStateScoped(state, actor.email);
    await writeAuditLog({
      tenantId: opsTenantId ?? undefined,
      actorEmail: actor.email,
      action: 'AIRFLOW_SYNC_EXECUTED',
      resourceType: 'airflow',
      resourceId: opsTenantId !== null ? `tenant:${opsTenantId}` : 'platform-dag-registry',
      summary: `Airflow sync (${state.status}): ${remote.message}`,
    });

    return jsonOk({
      configured: remote.configured,
      status,
      message: remote.message,
      syncState: state,
      dags: rows,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
