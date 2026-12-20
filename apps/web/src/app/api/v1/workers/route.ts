import { listWorkersForActor } from '@/server/modules/executions/service';
import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const workers = await listWorkersForActor(actor);
    return jsonOk({ workers });
  } catch (err) {
    return handleRouteError(err);
  }
}
