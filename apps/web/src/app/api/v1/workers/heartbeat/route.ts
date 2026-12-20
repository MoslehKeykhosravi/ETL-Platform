import { recordWorkerHeartbeat } from '@/server/modules/executions/service';
import { requireWorkerOrActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Accepts either a valid constant-time `ETL_WORKER_API_TOKEN` bearer token
 * (fails closed when unset) OR an authenticated Firebase user actor.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireWorkerOrActor(request);
    const body = await parseJsonBody(request);
    const updatedBy = auth.mode === 'worker' ? 'etl-worker-token' : (auth.actor?.email ?? 'unknown');
    const worker = await recordWorkerHeartbeat(body, updatedBy);
    return jsonOk({ worker });
  } catch (err) {
    return handleRouteError(err);
  }
}
