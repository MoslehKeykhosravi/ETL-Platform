import {
  validatePromotionRequest,
  type PromotionEnvironment,
} from '@legacy/shared/lib/phase6-release';
import { createPromotionRequestSchema } from '@legacy/shared/lib/validation';
import {
  createPromotionRequest,
  listPromotionRequests,
} from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { getPipelineByIdScoped } from '@/server/modules/pipelines/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';
import { BadRequestError, NotFoundError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    const promotions = await listPromotionRequests();
    return jsonOk({ promotions });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:publish');
    const parsed = createPromotionRequestSchema.parse(await parseJsonBody(request));
    const scope = assertTenantScope(actor);

    const pipeline = await getPipelineByIdScoped(parsed.pipelineId, scope);
    if (!pipeline) {
      throw new NotFoundError(`Pipeline #${parsed.pipelineId} not found.`);
    }
    const stageCheck = validatePromotionRequest(pipeline.environment, parsed.toEnvironment);
    if (!stageCheck.valid) {
      throw new BadRequestError(stageCheck.reason);
    }

    const promotion = await createPromotionRequest(
      {
        pipelineId: pipeline.id,
        pipelineName: pipeline.name,
        versionNumber: parsed.versionNumber ?? pipeline.currentVersion ?? 1,
        fromEnvironment: pipeline.environment as PromotionEnvironment,
        toEnvironment: parsed.toEnvironment,
        summary: parsed.summary,
      },
      actor.email,
    );
    await writeAuditLog({
      tenantId: pipeline.tenantId,
      actorEmail: actor.email,
      action: 'PROMOTION_REQUESTED',
      resourceType: 'promotion_request',
      resourceId: promotion.id,
      summary: `Requested promotion of "${pipeline.name}" v${promotion.versionNumber} from ${promotion.fromEnvironment} to ${promotion.toEnvironment}.`,
    });
    return jsonOk({ promotion }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
