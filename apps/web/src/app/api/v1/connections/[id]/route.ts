import { deleteConnectionForActor } from '@/server/modules/connections/service';
import { requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    const { id } = await context.params;
    const connectionId = parsePositiveIntId(id, 'connection id');
    const deleted = await deleteConnectionForActor(actor, connectionId);
    return jsonOk({ deleted });
  } catch (err) {
    return handleRouteError(err);
  }
}
