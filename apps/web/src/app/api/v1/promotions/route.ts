import { validatePromotionRequest } from '@legacy/shared/lib/phase6-release';
import { createPromotionRequestSchema } from '@legacy/shared/lib/validation';
import {
  createPromotionRequestScoped,
  listPromotionRequestsScoped,
} from '@/server/modules/governance/tenant-repo';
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
    const scope = assertTenantScope(actor);
    const promotions = await listPromotionRequestsScoped(scope);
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

    const promotion = await createPromotionRequestScoped({
      tenantId: pipeline.tenantId,
      pipelineId: pipeline.id,
      versionNumber: parsed.versionNumber ?? pipeline.currentVersion ?? 1,
      fromEnvironment: pipeline.environment,
      toEnvironment: parsed.toEnvironment,
      requestedBy: actor.email,
      notes: parsed.summary,
    });
    if (!promotion) {
      throw new Error('Failed to create promotion request.');
    }
    await writeAuditLog({
      tenantId: pipeline.tenantId,
      actorEmail: actor.email,
      action: 'PROMOTION_REQUESTED',
      resourceType: 'promotion_request',
      resourceId: String(promotion.id),
      summary: `Requested promotion of "${pipeline.name}" v${promotion.versionNumber} from ${promotion.fromEnvironment} to ${promotion.toEnvironment}.`,
    });
    return jsonOk({ promotion: { ...promotion, pipelineName: pipeline.name } }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
