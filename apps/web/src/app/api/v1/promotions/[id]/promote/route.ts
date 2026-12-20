import {
  listPromotionRequests,
  updatePromotionRequest,
} from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { promotePipelineEnvironmentScoped } from '@/server/modules/pipelines/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';
import { BadRequestError, ConflictError, NotFoundError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:publish');
    const { id: rawId } = await context.params;
    const id = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id) {
      throw new BadRequestError('Invalid promotion identifier.');
    }
    const scope = assertTenantScope(actor);

    const requests = await listPromotionRequests();
    const target = requests.find((r) => r.id === id);
    if (!target) {
      throw new NotFoundError('Promotion request not found.');
    }
    if (target.status !== 'approved') {
      throw new ConflictError('Only approved promotion requests can be promoted.');
    }

    const pipelineId = parsePositiveIntId(target.pipelineId, 'pipelineId');
    const promotedPipeline = await promotePipelineEnvironmentScoped({
      pipelineId,
      scope,
      toEnvironment: target.toEnvironment,
    });
    if (!promotedPipeline) {
      throw new NotFoundError('Target pipeline no longer exists.');
    }

    const updated = await updatePromotionRequest(
      id,
      {
        status: 'promoted',
        promotedAt: new Date().toISOString(),
      },
      actor.email,
    );
    await writeAuditLog({
      tenantId: promotedPipeline.tenantId,
      actorEmail: actor.email,
      action: 'PIPELINE_PROMOTED',
      resourceType: 'pipeline',
      resourceId: String(promotedPipeline.id),
      summary: `Promoted "${promotedPipeline.name}" v${target.versionNumber} from ${target.fromEnvironment} to ${target.toEnvironment}.`,
    });
    return jsonOk({ promotion: updated, pipeline: promotedPipeline });
  } catch (err) {
    return handleRouteError(err);
  }
}
