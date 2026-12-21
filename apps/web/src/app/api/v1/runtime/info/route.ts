import { fetchWorkerRuntimeInfo } from '@/server/infrastructure/worker-client';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:read');
    const result = await fetchWorkerRuntimeInfo();
    return jsonOk(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
