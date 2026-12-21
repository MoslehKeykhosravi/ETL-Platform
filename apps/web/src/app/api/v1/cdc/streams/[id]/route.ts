import { deleteCdcStreamScoped } from '@/server/modules/governance/tenant-repo';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';
import { NotFoundError } from '@/server/security/rbac';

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
    const id = parsePositiveIntId(rawId, 'cdcStreamId');
    const scope = assertTenantScope(actor);

    const removed = await deleteCdcStreamScoped(id, scope);
    if (!removed) {
      throw new NotFoundError('CDC stream not found.');
    }
    await writeAuditLog({
      tenantId: removed.tenantId,
      actorEmail: actor.email,
      action: 'CDC_STREAM_DELETED',
      resourceType: 'cdc_stream',
      resourceId: String(removed.id),
      summary: `Deleted CDC stream "${removed.name}".`,
    });
    return jsonOk({ deletedId: removed.id });
  } catch (err) {
    return handleRouteError(err);
  }
}
