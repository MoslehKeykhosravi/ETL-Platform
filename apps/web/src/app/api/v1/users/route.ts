import { listUsersForActor } from '@/server/modules/users/service';
import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    const users = await listUsersForActor(actor);
    return jsonOk({ users });
  } catch (err) {
    return handleRouteError(err);
  }
}
