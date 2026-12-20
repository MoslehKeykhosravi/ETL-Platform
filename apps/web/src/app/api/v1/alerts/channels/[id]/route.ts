import { deleteAlertChannel } from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';
import { BadRequestError, NotFoundError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:write');
    const { id: rawId } = await context.params;
    const id = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id) {
      throw new BadRequestError('Invalid alert channel identifier.');
    }
    const removed = await deleteAlertChannel(id, actor.email);
    if (!removed) {
      throw new NotFoundError('Alert channel not found.');
    }
    await writeAuditLog({
      actorEmail: actor.email,
      action: 'ALERT_CHANNEL_DELETED',
      resourceType: 'alert_channel',
      resourceId: id,
      summary: `Deleted ${removed.channelType} alert channel "${removed.name}".`,
    });
    return jsonOk({ deletedId: id });
  } catch (err) {
    return handleRouteError(err);
  }
}
