import { dispatchAlertNotification } from '@/server/infrastructure/alert-dispatcher';
import {
  getAlertChannelForDispatch,
  updateAlertChannelDelivery,
} from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';
import { BadRequestError, NotFoundError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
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
    const record = await getAlertChannelForDispatch(id);
    if (!record) {
      throw new NotFoundError('Alert channel not found.');
    }

    const delivery = await dispatchAlertNotification({
      channelType: record.channel.channelType,
      target: record.target,
      event: 'test_notification',
      severity: 'INFO',
      title: 'Meridian DataOps Test Alert',
      message: `Connectivity verification requested by ${actor.email} for channel "${record.channel.name}".`,
      resource: record.channel.name,
    });
    const updated = await updateAlertChannelDelivery(
      id,
      delivery.status,
      delivery.message,
      actor.email,
    );
    await writeAuditLog({
      actorEmail: actor.email,
      action: 'ALERT_CHANNEL_TESTED',
      resourceType: 'alert_channel',
      resourceId: id,
      summary: `Test alert (${delivery.status}): ${delivery.message}`,
    });

    return jsonOk({
      channel: updated,
      delivery: { ...delivery, ok: delivery.status === 'delivered' },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
