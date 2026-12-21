import { deleteDataContractScoped } from '@/server/modules/governance/tenant-repo';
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
    assertPermission(actor, 'quality:write');
    const { id: rawId } = await context.params;
    const id = parsePositiveIntId(rawId, 'contractId');
    const scope = assertTenantScope(actor);

    const removed = await deleteDataContractScoped(id, scope);
    if (!removed) {
      throw new NotFoundError('Data contract not found.');
    }
    await writeAuditLog({
      tenantId: removed.tenantId,
      actorEmail: actor.email,
      action: 'DATA_CONTRACT_DELETED',
      resourceType: 'data_contract',
      resourceId: String(removed.id),
      summary: `Deleted data contract "${removed.name}".`,
    });
    return jsonOk({ deletedId: removed.id });
  } catch (err) {
    return handleRouteError(err);
  }
}
