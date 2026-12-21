import {
  canApprovePromotion,
  type PromotionEnvironment,
} from '@legacy/shared/lib/phase6-release';
import { reviewPromotionSchema } from '@legacy/shared/lib/validation';
import {
  getPromotionRequestByIdScoped,
  updatePromotionRequestScoped,
} from '@/server/modules/governance/tenant-repo';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/server/security/rbac';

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

    const rawBody = await request.text();
    const parsed = reviewPromotionSchema.parse(rawBody.trim() ? JSON.parse(rawBody) : {});

    const target = await getPromotionRequestByIdScoped(id, scope);
    if (!target) {
      throw new NotFoundError('Promotion request not found.');
    }
    if (target.status !== 'pending_approval' && target.status !== 'pending') {
      throw new ConflictError(`Promotion request is already ${target.status.replace(/_/g, ' ')}.`);
    }
    if (!ALLOWED_ENVS.has(target.toEnvironment as PromotionEnvironment)) {
      throw new BadRequestError(`Unsupported target environment "${target.toEnvironment}".`);
    }

    if (parsed.decision === 'approve') {
      const sodCheck = canApprovePromotion({
        requesterEmail: target.requestedBy,
        approverEmail: actor.email,
        targetEnv: target.toEnvironment as PromotionEnvironment,
      });
      if (!sodCheck.allowed) {
        throw new ForbiddenError(sodCheck.reason);
      }
    }

    const nextStatus = parsed.decision === 'approve' ? 'approved' : 'rejected';
    const updated = await updatePromotionRequestScoped(id, scope, {
      status: nextStatus,
      approvedBy: actor.email,
      ...(parsed.note ? { notes: parsed.note } : {}),
    });
    await writeAuditLog({
      tenantId: target.tenantId,
      actorEmail: actor.email,
      action: nextStatus === 'approved' ? 'PROMOTION_APPROVED' : 'PROMOTION_REJECTED',
      resourceType: 'promotion_request',
      resourceId: String(id),
      summary: `${nextStatus === 'approved' ? 'Approved' : 'Rejected'} promotion of "${target.pipelineName}" to ${target.toEnvironment}.`,
    });
    return jsonOk({ promotion: updated ? { ...updated, pipelineName: target.pipelineName } : null });
  } catch (err) {
    return handleRouteError(err);
  }
}
