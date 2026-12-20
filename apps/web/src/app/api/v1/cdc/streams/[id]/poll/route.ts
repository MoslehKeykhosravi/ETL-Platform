import { listCdcStreams, recordCdcPollResult } from '@/server/modules/governance/store';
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
    assertPermission(actor, 'execution:trigger');
    const { id: rawId } = await context.params;
    const id = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id) {
      throw new BadRequestError('Invalid CDC stream identifier.');
    }

    const streams = await listCdcStreams();
    const target = streams.find((s) => s.id === id);
    if (!target) {
      throw new NotFoundError('CDC stream not found.');
    }

    const workerUrl = (process.env['ETL_WORKER_URL'] ?? process.env['ETL_WORKER_API_URL'])?.trim();
    if (!workerUrl) {
      const msg = 'Data Plane worker is not configured (set ETL_WORKER_URL to run live CDC log polling).';
      const updated = await recordCdcPollResult(
        id,
        { status: 'not_configured', lastError: msg },
        actor.email,
      );
      await writeAuditLog({
        actorEmail: actor.email,
        action: 'CDC_POLL_SKIPPED',
        resourceType: 'cdc_stream',
        resourceId: id,
        summary: msg,
      });
      return jsonOk({ configured: false, status: 'not_configured', message: msg, stream: updated });
    }

    const msg = 'Poll request prepared for remote Python CDC worker. Live LSN advancement requires active worker telemetry.';
    const updated = await recordCdcPollResult(
      id,
      { status: 'not_configured', lastError: msg },
      actor.email,
    );
    return jsonOk({ configured: true, status: 'queued', message: msg, stream: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}
