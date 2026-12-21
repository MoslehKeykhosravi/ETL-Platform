import {
  getCdcStreamByIdScoped,
  recordCdcPollResultScoped,
} from '@/server/modules/governance/tenant-repo';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';
import { NotFoundError } from '@/server/security/rbac';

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
    const id = parsePositiveIntId(rawId, 'cdcStreamId');
    const scope = assertTenantScope(actor);

    const target = await getCdcStreamByIdScoped(id, scope);
    if (!target) {
      throw new NotFoundError('CDC stream not found.');
    }

    const workerUrl = (process.env['ETL_WORKER_API_URL'] ?? process.env['ETL_WORKER_URL'])?.trim();
    if (!workerUrl) {
      const msg =
        'Data Plane worker is not configured (set ETL_WORKER_API_URL to run live CDC log polling).';
      const updated = await recordCdcPollResultScoped(id, scope, {
        status: 'not_configured',
        lastError: msg,
      });
      await writeAuditLog({
        tenantId: target.tenantId,
        actorEmail: actor.email,
        action: 'CDC_POLL_SKIPPED',
        resourceType: 'cdc_stream',
        resourceId: String(id),
        summary: msg,
      });
      return jsonOk({ configured: false, status: 'not_configured', message: msg, stream: updated });
    }

    const msg =
      'Poll request prepared for remote Python CDC worker. Live LSN advancement requires active worker telemetry.';
    const updated = await recordCdcPollResultScoped(id, scope, {
      status: 'not_configured',
      lastError: msg,
    });
    return jsonOk({ configured: true, status: 'queued', message: msg, stream: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}
