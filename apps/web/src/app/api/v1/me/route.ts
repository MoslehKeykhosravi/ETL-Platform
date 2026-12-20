import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    return jsonOk({
      user: {
        id: actor.userId,
        uid: actor.uid,
        email: actor.email,
        role: actor.globalRole,
        memberTenantIds: actor.memberTenantIds,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
