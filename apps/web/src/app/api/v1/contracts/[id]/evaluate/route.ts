import { evaluateDataContract } from '@legacy/shared/lib/phase5-governance';
import { listExecutionsScoped } from '@/server/modules/executions/repository';
import {
  listDataContracts,
  updateDataContractEvaluation,
} from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import {
  listMetadataAssetsScoped,
  listSchemaChangesScoped,
} from '@/server/modules/quality/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';
import { BadRequestError, NotFoundError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'quality:write');
    const { id: rawId } = await context.params;
    const id = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id) {
      throw new BadRequestError('Invalid data contract identifier.');
    }
    const scope = assertTenantScope(actor);

    const [contracts, assets, executions, changes] = await Promise.all([
      listDataContracts(),
      listMetadataAssetsScoped(scope),
      listExecutionsScoped(scope, 200),
      listSchemaChangesScoped(scope),
    ]);
    const target = contracts.find((c) => c.id === id);
    if (!target) {
      throw new NotFoundError('Data contract not found.');
    }
    const evaluation = evaluateDataContract(
      target,
      assets.map((a) => ({
        databaseName: a.databaseName,
        schemaName: a.schemaName,
        tableName: a.tableName,
        columnsJson: a.columnsJson,
        rowCountEstimate: a.rowCountEstimate,
        lastSyncedAt: a.lastSyncedAt.toISOString(),
      })),
      executions.map((e) => ({
        status: e.status,
        finishedAt: e.finishedAt ? e.finishedAt.toISOString() : null,
      })),
      changes,
    );
    const updated = await updateDataContractEvaluation(id, evaluation, actor.email);
    await writeAuditLog({
      actorEmail: actor.email,
      action: 'DATA_CONTRACT_EVALUATED',
      resourceType: 'data_contract',
      resourceId: id,
      summary: `Evaluated "${target.name}": ${evaluation.status} (score ${evaluation.score}/100).`,
    });
    return jsonOk({ contract: updated, evaluation });
  } catch (err) {
    return handleRouteError(err);
  }
}
