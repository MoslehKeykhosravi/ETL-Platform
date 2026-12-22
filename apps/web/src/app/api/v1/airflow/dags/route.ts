import { reconcileAirflowDags } from '@legacy/shared/lib/phase4-ops';
import { fetchAirflowDags } from '@/server/infrastructure/airflow-client';
import { getAirflowSyncStateScoped } from '@/server/modules/governance/tenant-ops-state';
import { listPipelinesScoped } from '@/server/modules/pipelines/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseOptionalTenantIdParam } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'execution:read');
    const tenantId = parseOptionalTenantIdParam(request);
    const scope = assertTenantScope(actor, tenantId);

    const [pipelineRows, remote, syncState] = await Promise.all([
      listPipelinesScoped(scope),
      fetchAirflowDags(),
      getAirflowSyncStateScoped(scope, tenantId),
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

    return jsonOk({
      configured: remote.configured,
      status,
      message: remote.message,
      syncState,
      dags: rows,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
