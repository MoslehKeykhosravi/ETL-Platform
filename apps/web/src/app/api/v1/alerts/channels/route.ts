import { validateAlertTarget } from '@legacy/shared/lib/phase4-ops';
import { createAlertChannelSchema } from '@legacy/shared/lib/validation';
import {
  createAlertChannelScoped,
  listAlertChannelsScoped,
  resolveGovernanceWriteTenantId,
} from '@/server/modules/governance/tenant-repo';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';
import { BadRequestError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:read');
    const scope = assertTenantScope(actor);
    const channels = await listAlertChannelsScoped(scope);
    return jsonOk({ channels });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:write');
    const raw = await parseJsonBody(request);
    const parsed = createAlertChannelSchema.parse(raw);
    const check = validateAlertTarget(parsed.channelType, parsed.target);
    if (!check.valid) {
      throw new BadRequestError(check.reason ?? 'Invalid alert destination.');
    }
    const requestedTenantId =
      typeof (raw as Record<string, unknown>)?.['tenantId'] === 'number'
        ? Number((raw as Record<string, unknown>)['tenantId'])
        : undefined;
    const scope = assertTenantScope(actor, requestedTenantId);
    const tenantId = await resolveGovernanceWriteTenantId(scope, requestedTenantId);

    const channel = await createAlertChannelScoped({
      tenantId,
      name: parsed.name,
      channelType: parsed.channelType,
      endpointUrl: parsed.target,
      eventsJson: parsed.events,
      enabled: true,
      createdBy: actor.email,
    });
    await writeAuditLog({
      tenantId,
      actorEmail: actor.email,
      action: 'ALERT_CHANNEL_CREATED',
      resourceType: 'alert_channel',
      resourceId: String(channel.id),
      summary: `Created ${channel.channelType} alert channel "${channel.name}" (${channel.targetMasked}).`,
    });
    return jsonOk({ channel }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
