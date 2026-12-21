import { deleteAlertChannelScoped } from '@/server/modules/governance/tenant-repo';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';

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
    const id = parsePositiveIntId(rawId, 'alertChannelId');
    const scope = assertTenantScope(actor);

    const removed = await deleteAlertChannelScoped(id, scope);
    await writeAuditLog({
      tenantId: removed.tenantId,
      actorEmail: actor.email,
      action: 'ALERT_CHANNEL_DELETED',
      resourceType: 'alert_channel',
      resourceId: String(removed.id),
      summary: `Deleted ${removed.channelType} alert channel "${removed.name}".`,
    });
    return jsonOk({ deletedId: removed.id });
  } catch (err) {
    return handleRouteError(err);
  }
}
