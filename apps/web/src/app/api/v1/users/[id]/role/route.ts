import { changeUserRoleForActor } from '@/server/modules/users/service';
import { requireActor } from '@/server/security/auth-service';
import {
  handleRouteError,
  jsonOk,
  parseJsonBody,
  parsePositiveIntId,
} from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const userId = parsePositiveIntId(id, 'user id');
    const body = (await parseJsonBody(request)) as { role?: unknown };
    const user = await changeUserRoleForActor(actor, userId, body?.role);
    return jsonOk({ user });
  } catch (err) {
    return handleRouteError(err);
  }
}
