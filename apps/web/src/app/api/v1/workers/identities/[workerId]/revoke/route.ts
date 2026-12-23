import { revokeWorkerIdentity } from '@/server/modules/workers/identities';
import { requireActor } from '@/server/security/auth-service';
import { ForbiddenError } from '@/server/security/rbac';
import { handleRouteError, jsonOk } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Immediately revokes a worker identity so all subsequent requests with its token fail with 401.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ workerId: string }> },
) {
  try {
    const actor = await requireActor(request);
    if (actor.globalRole !== 'platform_admin') {
      throw new ForbiddenError('Forbidden: Only platform_admin may revoke worker credentials.');
    }
    const { workerId } = await context.params;
    const revoked = await revokeWorkerIdentity({ workerId });
    return jsonOk({ identity: revoked.identity });
  } catch (err) {
    return handleRouteError(err);
  }
}
