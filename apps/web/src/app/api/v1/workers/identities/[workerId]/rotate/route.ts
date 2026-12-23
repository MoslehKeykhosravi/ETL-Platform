import { rotateWorkerIdentityToken } from '@/server/modules/workers/identities';
import { requireActor } from '@/server/security/auth-service';
import { ForbiddenError } from '@/server/security/rbac';
import { handleRouteError, jsonOk } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Immediately rotates a worker identity token, invalidating the previous credential hash.
 * The new raw token is returned ONCE in this response.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ workerId: string }> },
) {
  try {
    const actor = await requireActor(request);
    if (actor.globalRole !== 'platform_admin') {
      throw new ForbiddenError('Forbidden: Only platform_admin may rotate worker credentials.');
    }
    const { workerId } = await context.params;
    const rotated = await rotateWorkerIdentityToken({ workerId });
    return jsonOk({
      identity: rotated.identity,
      token: rotated.token,
      warning: 'Store this rotated token securely now. The previous token is immediately invalid.',
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
