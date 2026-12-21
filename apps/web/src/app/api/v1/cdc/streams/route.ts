import { createCdcStreamSchema } from '@legacy/shared/lib/validation';
import {
  createCdcStreamScoped,
  listCdcStreamsScoped,
  resolveGovernanceWriteTenantId,
} from '@/server/modules/governance/tenant-repo';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    const scope = assertTenantScope(actor);
    const streams = await listCdcStreamsScoped(scope);
    return jsonOk({
      workerConfigured: Boolean(
        (process.env['ETL_WORKER_API_URL'] ?? process.env['ETL_WORKER_URL'])?.trim(),
      ),
      streams,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:write');
    const raw = await parseJsonBody(request);
    const parsed = createCdcStreamSchema.parse(raw);
    const requestedTenantId =
      typeof (raw as Record<string, unknown>)?.['tenantId'] === 'number'
        ? Number((raw as Record<string, unknown>)['tenantId'])
        : undefined;
    const scope = assertTenantScope(actor, requestedTenantId);
    const tenantId = await resolveGovernanceWriteTenantId(scope, requestedTenantId);

    const stream = await createCdcStreamScoped({
      tenantId,
      name: parsed.name,
      sourceEngine: parsed.sourceEngine,
      slotOrCaptureName: parsed.slotOrInstance,
      createdBy: actor.email,
    });
    if (!stream) {
      throw new Error('Failed to register CDC stream.');
    }
    await writeAuditLog({
      tenantId,
      actorEmail: actor.email,
      action: 'CDC_STREAM_REGISTERED',
      resourceType: 'cdc_stream',
      resourceId: String(stream.id),
      summary: `Registered ${stream.sourceEngine} CDC stream "${stream.name}" (${stream.slotOrInstance}).`,
    });
    return jsonOk({ stream }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
