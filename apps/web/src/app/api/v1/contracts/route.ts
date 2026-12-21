import {
  evaluateDataContract,
  type DataContractDTO,
} from '@legacy/shared/lib/phase5-governance';
import { createDataContractSchema } from '@legacy/shared/lib/validation';
import { listExecutionsScoped } from '@/server/modules/executions/repository';
import {
  createDataContractScoped,
  listDataContractsScoped,
  resolveGovernanceWriteTenantId,
  updateDataContractEvaluationScoped,
} from '@/server/modules/governance/tenant-repo';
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

function toContractDto(
  row: NonNullable<Awaited<ReturnType<typeof createDataContractScoped>>>,
): DataContractDTO {
  return {
    id: String(row.id),
    name: row.name,
    owner: row.owner,
    producerTeam: row.producerTeam,
    consumerTeam: row.consumerTeam,
    targetTable: row.targetTable,
    enforcementMode: row.enforcementMode,
    maxFreshnessMinutes: row.maxFreshnessMinutes,
    minRowCount: row.minRowCount,
    blockOnBreakingDrift: row.blockOnBreakingDrift,
    requiredColumns: row.requiredColumns,
    enabled: row.enabled,
    lastEvaluation: row.lastEvaluation as DataContractDTO['lastEvaluation'],
    createdAt: row.createdAtIso,
  };
}

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'quality:read');
    const scope = assertTenantScope(actor);

    const [contracts, assets, executions, changes] = await Promise.all([
      listDataContractsScoped(scope),
      listMetadataAssetsScoped(scope),
      listExecutionsScoped(scope, 200),
      listSchemaChangesScoped(scope),
    ]);
    const serialized = serializeForContract(assets, executions);
    const evaluated = contracts.map((c) => ({
      ...c,
      lastEvaluation:
        c.lastEvaluation ??
        evaluateDataContract(
          toContractDto(c),
          serialized.assets,
          serialized.executions,
          changes,
        ),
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
    const raw = await parseJsonBody(request);
    const parsed = createDataContractSchema.parse(raw);
    const requestedTenantId =
      typeof (raw as Record<string, unknown>)?.['tenantId'] === 'number'
        ? Number((raw as Record<string, unknown>)['tenantId'])
        : undefined;
    const scope = assertTenantScope(actor, requestedTenantId);
    const tenantId = await resolveGovernanceWriteTenantId(scope, requestedTenantId);

    const created = await createDataContractScoped({
      tenantId,
      name: parsed.name,
      datasetName: parsed.targetTable,
      version: 1,
      status: 'active',
      schemaJson: {
        producerTeam: parsed.producerTeam,
        consumerTeam: parsed.consumerTeam,
        requiredColumns: parsed.requiredColumns,
        enforcementMode: parsed.enforcementMode,
        maxFreshnessMinutes: parsed.maxFreshnessMinutes,
        minRowCount: parsed.minRowCount,
        blockOnBreakingDrift: parsed.blockOnBreakingDrift,
      },
      rulesJson: [],
      owner: parsed.owner || actor.email,
    });
    if (!created) {
      throw new Error('Failed to create data contract.');
    }

    const [assets, executions, changes] = await Promise.all([
      listMetadataAssetsScoped(scope),
      listExecutionsScoped(scope, 200),
      listSchemaChangesScoped(scope),
    ]);
    const serialized = serializeForContract(assets, executions);
    const evaluation = evaluateDataContract(
      toContractDto(created),
      serialized.assets,
      serialized.executions,
      changes,
    );
    const updated = await updateDataContractEvaluationScoped(
      created.id,
      scope,
      evaluation as unknown as Record<string, unknown>,
    );
    await writeAuditLog({
      tenantId,
      actorEmail: actor.email,
      action: 'DATA_CONTRACT_CREATED',
      resourceType: 'data_contract',
      resourceId: String(created.id),
      summary: `Created data contract "${created.name}" on ${created.targetTable} (${created.enforcementMode}).`,
    });
    return jsonOk({ contract: updated ?? created }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
