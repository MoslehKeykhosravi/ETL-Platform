import {
  evaluateDataContract,
  type DataContractDTO,
} from '@legacy/shared/lib/phase5-governance';
import { listExecutionsScoped } from '@/server/modules/executions/repository';
import {
  getDataContractByIdScoped,
  updateDataContractEvaluationScoped,
} from '@/server/modules/governance/tenant-repo';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import {
  listMetadataAssetsScoped,
  listSchemaChangesScoped,
} from '@/server/modules/quality/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';
import { NotFoundError } from '@/server/security/rbac';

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
    const id = parsePositiveIntId(rawId, 'contractId');
    const scope = assertTenantScope(actor);

    const [target, assets, executions, changes] = await Promise.all([
      getDataContractByIdScoped(id, scope),
      listMetadataAssetsScoped(scope),
      listExecutionsScoped(scope, 200),
      listSchemaChangesScoped(scope),
    ]);
    if (!target) {
      throw new NotFoundError('Data contract not found.');
    }
    const dto: DataContractDTO = {
      id: String(target.id),
      name: target.name,
      owner: target.owner,
      producerTeam: target.producerTeam,
      consumerTeam: target.consumerTeam,
      targetTable: target.targetTable,
      enforcementMode: target.enforcementMode,
      maxFreshnessMinutes: target.maxFreshnessMinutes,
      minRowCount: target.minRowCount,
      blockOnBreakingDrift: target.blockOnBreakingDrift,
      requiredColumns: target.requiredColumns,
      enabled: target.enabled,
      lastEvaluation: target.lastEvaluation as DataContractDTO['lastEvaluation'],
      createdAt: target.createdAtIso,
    };
    const evaluation = evaluateDataContract(
      dto,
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
    const updated = await updateDataContractEvaluationScoped(
      id,
      scope,
      evaluation as unknown as Record<string, unknown>,
    );
    await writeAuditLog({
      tenantId: target.tenantId,
      actorEmail: actor.email,
      action: 'DATA_CONTRACT_EVALUATED',
      resourceType: 'data_contract',
      resourceId: String(id),
      summary: `Evaluated "${target.name}": ${evaluation.status} (score ${evaluation.score}/100).`,
    });
    return jsonOk({ contract: updated, evaluation });
  } catch (err) {
    return handleRouteError(err);
  }
}
