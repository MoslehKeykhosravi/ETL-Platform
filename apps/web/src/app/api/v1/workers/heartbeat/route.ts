import { recordWorkerHeartbeat } from '@/server/modules/executions/service';
import { requireWorkerOrActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Accepts an authenticated per-worker credential (DB `worker_identities` or
 * `ETL_WORKER_TOKENS_JSON`) OR an authenticated active Firebase user actor.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireWorkerOrActor(request);
    const body = await parseJsonBody(request);
    const updatedBy =
      auth.mode === 'worker' ? (auth.workerId ?? 'worker') : (auth.actor?.email ?? 'unknown');
    const worker = await recordWorkerHeartbeat(body, updatedBy);
    return jsonOk({ worker });
  } catch (err) {
    return handleRouteError(err);
  }
}
