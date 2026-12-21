import type { AlertChannelType } from '@legacy/shared/lib/phase4-ops';
import { dispatchAlertNotification } from '@/server/infrastructure/alert-dispatcher';
import {
  getAlertChannelForDispatchScoped,
  touchAlertChannelDeliveryScoped,
} from '@/server/modules/governance/tenant-repo';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';
import { BadRequestError, NotFoundError } from '@/server/security/rbac';

const ALLOWED_CHANNEL_TYPES = new Set<AlertChannelType>(['slack', 'teams', 'webhook', 'email']);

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
    const id = parsePositiveIntId(rawId, 'alertChannelId');
    const scope = assertTenantScope(actor);

    const record = await getAlertChannelForDispatchScoped(id, scope);
    if (!record) {
      throw new NotFoundError('Alert channel not found.');
    }
    if (!ALLOWED_CHANNEL_TYPES.has(record.channel.channelType as AlertChannelType)) {
      throw new BadRequestError(`Unsupported alert channel type "${record.channel.channelType}".`);
    }

    const delivery = await dispatchAlertNotification({
      channelType: record.channel.channelType as AlertChannelType,
      target: record.target,
      event: 'test_notification',
      severity: 'INFO',
      title: 'Meridian DataOps Test Alert',
      message: `Connectivity verification requested by ${actor.email} for channel "${record.channel.name}".`,
      resource: record.channel.name,
    });
    const updated = await touchAlertChannelDeliveryScoped(
      id,
      scope,
      delivery.status,
      delivery.message,
    );
    await writeAuditLog({
      tenantId: record.channel.tenantId,
      actorEmail: actor.email,
      action: 'ALERT_CHANNEL_TESTED',
      resourceType: 'alert_channel',
      resourceId: String(id),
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
