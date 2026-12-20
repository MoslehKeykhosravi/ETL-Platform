import { evaluateDataContract } from '@legacy/shared/lib/phase5-governance';
import { createDataContractSchema } from '@legacy/shared/lib/validation';
import { listExecutionsScoped } from '@/server/modules/executions/repository';
import {
  createDataContract,
  listDataContracts,
  updateDataContractEvaluation,
} from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import {
  listMetadataAssetsScoped,
  listSchemaChangesScoped,
} from '@/server/modules/quality/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function serializeForContract(
  assets: Awaited<ReturnType<typeof listMetadataAssetsScoped>>,
  executions: Awaited<ReturnType<typeof listExecutionsScoped>>,
) {
  return {
    assets: assets.map((a) => ({
      databaseName: a.databaseName,
      schemaName: a.schemaName,
      tableName: a.tableName,
      columnsJson: a.columnsJson,
      rowCountEstimate: a.rowCountEstimate,
      lastSyncedAt: a.lastSyncedAt.toISOString(),
    })),
    executions: executions.map((e) => ({
      status: e.status,
      finishedAt: e.finishedAt ? e.finishedAt.toISOString() : null,
    })),
  };
}

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'quality:read');
    const scope = assertTenantScope(actor);

    const [contracts, assets, executions, changes] = await Promise.all([
      listDataContracts(),
      listMetadataAssetsScoped(scope),
      listExecutionsScoped(scope, 200),
      listSchemaChangesScoped(scope),
    ]);
    const serialized = serializeForContract(assets, executions);
    const evaluated = contracts.map((c) => ({
      ...c,
      lastEvaluation:
        c.lastEvaluation ??
        evaluateDataContract(c, serialized.assets, serialized.executions, changes),
    }));
    return jsonOk({ contracts: evaluated });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'quality:write');
    const parsed = createDataContractSchema.parse(await parseJsonBody(request));
    const scope = assertTenantScope(actor);

    const created = await createDataContract({ ...parsed, enabled: true }, actor.email);
    const [assets, executions, changes] = await Promise.all([
      listMetadataAssetsScoped(scope),
      listExecutionsScoped(scope, 200),
      listSchemaChangesScoped(scope),
    ]);
    const serialized = serializeForContract(assets, executions);
    const evaluation = evaluateDataContract(
      created,
      serialized.assets,
      serialized.executions,
      changes,
    );
    const updated = await updateDataContractEvaluation(created.id, evaluation, actor.email);
    await writeAuditLog({
      actorEmail: actor.email,
      action: 'DATA_CONTRACT_CREATED',
      resourceType: 'data_contract',
      resourceId: created.id,
      summary: `Created data contract "${created.name}" on ${created.targetTable} (${created.enforcementMode}).`,
    });
    return jsonOk({ contract: updated ?? created }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
