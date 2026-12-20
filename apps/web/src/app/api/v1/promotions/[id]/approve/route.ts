import { canApprovePromotion } from '@legacy/shared/lib/phase6-release';
import { reviewPromotionSchema } from '@legacy/shared/lib/validation';
import {
  listPromotionRequests,
  updatePromotionRequest,
} from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '@/server/security/rbac';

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

    const rawBody = await request.text();
    const parsed = reviewPromotionSchema.parse(rawBody.trim() ? JSON.parse(rawBody) : {});

    const requests = await listPromotionRequests();
    const target = requests.find((r) => r.id === id);
    if (!target) {
      throw new NotFoundError('Promotion request not found.');
    }
    if (target.status !== 'pending_approval') {
      throw new ConflictError(`Promotion request is already ${target.status.replace(/_/g, ' ')}.`);
    }

    if (parsed.decision === 'approve') {
      const sodCheck = canApprovePromotion({
        requesterEmail: target.requestedBy,
        approverEmail: actor.email,
        targetEnv: target.toEnvironment,
      });
      if (!sodCheck.allowed) {
        throw new ForbiddenError(sodCheck.reason);
      }
    }

    const nextStatus = parsed.decision === 'approve' ? 'approved' : 'rejected';
    const updated = await updatePromotionRequest(
      id,
      {
        status: nextStatus,
        reviewedBy: actor.email,
        reviewedAt: new Date().toISOString(),
        reviewNote: parsed.note ?? null,
      },
      actor.email,
    );
    await writeAuditLog({
      actorEmail: actor.email,
      action: nextStatus === 'approved' ? 'PROMOTION_APPROVED' : 'PROMOTION_REJECTED',
      resourceType: 'promotion_request',
      resourceId: id,
      summary: `${nextStatus === 'approved' ? 'Approved' : 'Rejected'} promotion of "${target.pipelineName}" to ${target.toEnvironment}.`,
    });
    return jsonOk({ promotion: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}
