import { createCdcStreamSchema } from '@legacy/shared/lib/validation';
import { createCdcStream, listCdcStreams } from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    const streams = await listCdcStreams();
    return jsonOk({
      workerConfigured: Boolean((process.env['ETL_WORKER_URL'] ?? process.env['ETL_WORKER_API_URL'])?.trim()),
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
    const parsed = createCdcStreamSchema.parse(await parseJsonBody(request));
    const stream = await createCdcStream(parsed, actor.email);
    await writeAuditLog({
      actorEmail: actor.email,
      action: 'CDC_STREAM_REGISTERED',
      resourceType: 'cdc_stream',
      resourceId: stream.id,
      summary: `Registered ${stream.sourceEngine} CDC stream "${stream.name}" (${stream.slotOrInstance}).`,
    });
    return jsonOk({ stream }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
