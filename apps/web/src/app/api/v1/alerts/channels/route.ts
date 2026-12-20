import { validateAlertTarget } from '@legacy/shared/lib/phase4-ops';
import { createAlertChannelSchema } from '@legacy/shared/lib/validation';
import { createAlertChannel, listAlertChannels } from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';
import { BadRequestError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:read');
    const channels = await listAlertChannels();
    return jsonOk({ channels });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:write');
    const parsed = createAlertChannelSchema.parse(await parseJsonBody(request));
    const check = validateAlertTarget(parsed.channelType, parsed.target);
    if (!check.valid) {
      throw new BadRequestError(check.reason ?? 'Invalid alert destination.');
    }

    const channel = await createAlertChannel(parsed, actor.email);
    await writeAuditLog({
      actorEmail: actor.email,
      action: 'ALERT_CHANNEL_CREATED',
      resourceType: 'alert_channel',
      resourceId: channel.id,
      summary: `Created ${channel.channelType} alert channel "${channel.name}" (${channel.targetMasked}).`,
    });
    return jsonOk({ channel }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
