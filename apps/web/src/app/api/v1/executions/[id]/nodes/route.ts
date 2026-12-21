import { listNodeExecutionsScoped } from '@/server/modules/enterprise/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'execution:read');
    const scope = assertTenantScope(actor);
    const { id } = await context.params;
    const executionId = parsePositiveIntId(id, 'executionId');
    const nodes = await listNodeExecutionsScoped(executionId, scope);
    return jsonOk({ nodes });
  } catch (err) {
    return handleRouteError(err);
  }
}
