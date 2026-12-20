import { deleteCdcStream } from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';
import { BadRequestError, NotFoundError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:write');
    const { id: rawId } = await context.params;
    const id = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id) {
      throw new BadRequestError('Invalid CDC stream identifier.');
    }
    const removed = await deleteCdcStream(id, actor.email);
    if (!removed) {
      throw new NotFoundError('CDC stream not found.');
    }
    await writeAuditLog({
      actorEmail: actor.email,
      action: 'CDC_STREAM_DELETED',
      resourceType: 'cdc_stream',
      resourceId: id,
      summary: `Deleted CDC stream "${removed.name}".`,
    });
    return jsonOk({ deletedId: id });
  } catch (err) {
    return handleRouteError(err);
  }
}
