import { listBenchmarkRunsScoped } from '@/server/modules/enterprise/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseOptionalTenantIdParam } from '@/server/security/http';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'monitoring:read');
    const requestedTenantId = parseOptionalTenantIdParam(request);
    const scope = assertTenantScope(actor, requestedTenantId);
    const benchmarks = await listBenchmarkRunsScoped(scope);
    return jsonOk({ benchmarks });
  } catch (err) {
    return handleRouteError(err);
  }
}
