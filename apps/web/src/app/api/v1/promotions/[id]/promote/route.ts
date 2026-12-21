import type { PromotionEnvironment } from '@legacy/shared/lib/phase6-release';
import {
  getPromotionRequestByIdScoped,
  updatePromotionRequestScoped,
} from '@/server/modules/governance/tenant-repo';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { promotePipelineEnvironmentScoped } from '@/server/modules/pipelines/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';
import { BadRequestError, ConflictError, NotFoundError } from '@/server/security/rbac';

const ALLOWED_ENVS = new Set<PromotionEnvironment>(['development', 'test', 'staging', 'production']);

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
    const id = parsePositiveIntId(rawId, 'promotionId');
    const scope = assertTenantScope(actor);

    const target = await getPromotionRequestByIdScoped(id, scope);
    if (!target) {
      throw new NotFoundError('Promotion request not found.');
    }
    if (target.status !== 'approved') {
      throw new ConflictError('Only approved promotion requests can be promoted.');
    }
    if (!ALLOWED_ENVS.has(target.toEnvironment as PromotionEnvironment)) {
      throw new BadRequestError(`Unsupported target environment "${target.toEnvironment}".`);
    }

    const promotedPipeline = await promotePipelineEnvironmentScoped({
      pipelineId: target.pipelineId,
      scope,
      toEnvironment: target.toEnvironment as PromotionEnvironment,
    });
    if (!promotedPipeline) {
      throw new NotFoundError('Target pipeline no longer exists.');
    }

    const updated = await updatePromotionRequestScoped(id, scope, {
      status: 'promoted',
    });
    await writeAuditLog({
      tenantId: promotedPipeline.tenantId,
      actorEmail: actor.email,
      action: 'PIPELINE_PROMOTED',
      resourceType: 'pipeline',
      resourceId: String(promotedPipeline.id),
      summary: `Promoted "${promotedPipeline.name}" v${target.versionNumber} from ${target.fromEnvironment} to ${target.toEnvironment}.`,
    });
    return jsonOk({
      promotion: updated ? { ...updated, pipelineName: target.pipelineName } : null,
      pipeline: promotedPipeline,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
