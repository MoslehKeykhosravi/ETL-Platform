import { listQuarantinedRecordsScoped } from '@/server/modules/enterprise/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseOptionalTenantIdParam, parsePositiveIntId } from '@/server/security/http';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'quality:read');
    const requestedTenantId = parseOptionalTenantIdParam(request);
    const scope = assertTenantScope(actor, requestedTenantId);

    const url = new URL(request.url);
    const status = url.searchParams.get('status')?.trim() || undefined;
    const rawPipelineId = url.searchParams.get('pipelineId')?.trim();
    const pipelineId = rawPipelineId ? parsePositiveIntId(rawPipelineId, 'pipelineId') : undefined;
    const rawLimit = url.searchParams.get('limit')?.trim();
    const limit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;

    const records = await listQuarantinedRecordsScoped({
      scope,
      status,
      pipelineId,
      limit: Number.isFinite(limit) ? limit : undefined,
    });
    return jsonOk({ records });
  } catch (err) {
    return handleRouteError(err);
  }
}
