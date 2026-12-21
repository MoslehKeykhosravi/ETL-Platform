import { listCheckpointsScoped } from '@/server/modules/enterprise/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseOptionalTenantIdParam, parsePositiveIntId } from '@/server/security/http';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'execution:read');
    const requestedTenantId = parseOptionalTenantIdParam(request);
    const scope = assertTenantScope(actor, requestedTenantId);
    const rawPipelineId = new URL(request.url).searchParams.get('pipelineId')?.trim();
    const pipelineId = rawPipelineId ? parsePositiveIntId(rawPipelineId, 'pipelineId') : undefined;
    const checkpoints = await listCheckpointsScoped(scope, pipelineId);
    return jsonOk({ checkpoints });
  } catch (err) {
    return handleRouteError(err);
  }
}
