import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  benchmarkRuns,
  dataQualityResults,
  extractionCheckpoints,
  getDb,
  lineageRecords,
  nodeExecutions,
  observabilityMetrics,
  pipelineExecutions,
  pipelineGraphs,
  pipelineSchedules,
  pluginRegistry,
  quarantinedRecordCorrections,
  quarantinedRecords,
  recordReprocessingHistory,
  schemaEvolutionVersions,
  tenantResourceQuotas,
} from '@/server/database';
import type { TenantScopeFilter } from '@/server/modules/users/repository';
import { getPipelineByIdScoped } from '@/server/modules/pipelines/repository';
import { NotFoundError } from '@/server/security/rbac';

function tenantCondition<T extends { tenantId: Parameters<typeof inArray>[0] }>(
  table: T,
  scope: TenantScopeFilter,
) {
  if (scope.mode === 'all') return undefined;
  return inArray(table.tenantId, [...scope.tenantIds]);
}

function isEmptyScope(scope: TenantScopeFilter): boolean {
  return scope.mode === 'ids' && scope.tenantIds.length === 0;
}

export async function getPipelineGraphScoped(pipelineId: number, scope: TenantScopeFilter) {
  const pipeline = await getPipelineByIdScoped(pipelineId, scope);
  if (!pipeline) {
    throw new NotFoundError(`Pipeline #${pipelineId} not found.`);
  }
  const db = getDb();
  const [graph] = await db
    .select()
    .from(pipelineGraphs)
    .where(and(eq(pipelineGraphs.pipelineId, pipeline.id), eq(pipelineGraphs.tenantId, pipeline.tenantId)))
    .limit(1);
  return graph ?? null;
}

export async function savePipelineGraphScoped(params: {
  pipelineId: number;
  scope: TenantScopeFilter;
  actorEmail: string;
  nodesJson: Array<Record<string, unknown>>;
  edgesJson: Array<Record<string, unknown>>;
  viewportJson?: Record<string, unknown>;
  executionPlanJson?: Record<string, unknown>;
  validationJson?: Record<string, unknown>;
}) {
  const pipeline = await getPipelineByIdScoped(params.pipelineId, params.scope);
  if (!pipeline) {
    throw new NotFoundError(`Pipeline #${params.pipelineId} not found.`);
  }
  const db = getDb();
  const [existing] = await db
    .select({ id: pipelineGraphs.id, versionNumber: pipelineGraphs.versionNumber })
    .from(pipelineGraphs)
    .where(eq(pipelineGraphs.pipelineId, pipeline.id))
    .limit(1);

  const nextVersion = (existing?.versionNumber ?? 0) + 1;
  const now = new Date();
  const [saved] = await db
    .insert(pipelineGraphs)
    .values({
      pipelineId: pipeline.id,
      tenantId: pipeline.tenantId,
      nodesJson: params.nodesJson,
      edgesJson: params.edgesJson,
      viewportJson: params.viewportJson ?? { x: 0, y: 0, zoom: 1 },
      executionPlanJson: params.executionPlanJson ?? {},
      validationJson: params.validationJson ?? {},
      versionNumber: nextVersion,
      updatedBy: params.actorEmail,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: pipelineGraphs.pipelineId,
      set: {
        nodesJson: params.nodesJson,
        edgesJson: params.edgesJson,
        viewportJson: params.viewportJson ?? { x: 0, y: 0, zoom: 1 },
        executionPlanJson: params.executionPlanJson ?? {},
        validationJson: params.validationJson ?? {},
        versionNumber: nextVersion,
        updatedBy: params.actorEmail,
        updatedAt: now,
      },
    })
    .returning();

  return saved;
}

export async function listSchedulesScoped(scope: TenantScopeFilter) {
  if (isEmptyScope(scope)) return [];
  const db = getDb();
  const cond = tenantCondition(pipelineSchedules, scope);
  return db
    .select()
    .from(pipelineSchedules)
    .where(cond)
    .orderBy(desc(pipelineSchedules.updatedAt));
}

export async function upsertPipelineScheduleScoped(params: {
  pipelineId: number;
  scope: TenantScopeFilter;
  actorEmail: string;
  mode: string;
  enabled: boolean;
  cronExpression?: string | null;
  intervalMinutes?: number | null;
  timezone?: string;
  retryCount?: number;
  retryDelaySeconds?: number;
  maxConcurrentRuns?: number;
  timeoutSeconds?: number;
  catchup?: boolean;
  backfillEnabled?: boolean;
}) {
  const pipeline = await getPipelineByIdScoped(params.pipelineId, params.scope);
  if (!pipeline) {
    throw new NotFoundError(`Pipeline #${params.pipelineId} not found.`);
  }
  const db = getDb();
  const now = new Date();
  const values = {
    tenantId: pipeline.tenantId,
    pipelineId: pipeline.id,
    mode: params.mode,
    enabled: params.enabled,
    cronExpression: params.cronExpression ?? null,
    intervalMinutes: params.intervalMinutes ?? null,
    timezone: params.timezone ?? 'UTC',
    retryCount: params.retryCount ?? 2,
    retryDelaySeconds: params.retryDelaySeconds ?? 60,
    maxConcurrentRuns: params.maxConcurrentRuns ?? 1,
    timeoutSeconds: params.timeoutSeconds ?? 3600,
    catchup: params.catchup ?? false,
    backfillEnabled: params.backfillEnabled ?? false,
    updatedBy: params.actorEmail,
    updatedAt: now,
  };
  const [saved] = await db
    .insert(pipelineSchedules)
    .values(values)
    .onConflictDoUpdate({
      target: pipelineSchedules.pipelineId,
      set: values,
    })
    .returning();
  return saved;
}

export async function listNodeExecutionsScoped(executionId: number, scope: TenantScopeFilter) {
  if (isEmptyScope(scope)) return [];
  const db = getDb();
  const execCond =
    scope.mode === 'all'
      ? eq(pipelineExecutions.id, executionId)
      : and(eq(pipelineExecutions.id, executionId), inArray(pipelineExecutions.tenantId, [...scope.tenantIds]));
  const [exec] = await db
    .select({ id: pipelineExecutions.id, tenantId: pipelineExecutions.tenantId })
    .from(pipelineExecutions)
    .where(execCond)
    .limit(1);
  if (!exec) {
    throw new NotFoundError(`Execution #${executionId} not found.`);
  }
  return db
    .select()
    .from(nodeExecutions)
    .where(and(eq(nodeExecutions.executionId, exec.id), eq(nodeExecutions.tenantId, exec.tenantId)))
    .orderBy(nodeExecutions.startedAt);
}

/**
 * Strictly SQL-filtered tenant-scoped quarantine query.
 * Fixes the legacy defect where top 200 rows across all tenants were fetched and filtered in JS.
 */
export async function listQuarantinedRecordsScoped(params: {
  scope: TenantScopeFilter;
  status?: string;
  pipelineId?: number;
  limit?: number;
}) {
  if (isEmptyScope(params.scope)) return [];
  const db = getDb();
  const safeLimit = Math.min(Math.max(params.limit ?? 100, 1), 500);
  const conditions = [];
  const tCond = tenantCondition(quarantinedRecords, params.scope);
  if (tCond) conditions.push(tCond);
  if (params.status) conditions.push(eq(quarantinedRecords.status, params.status));
  if (params.pipelineId !== undefined) conditions.push(eq(quarantinedRecords.pipelineId, params.pipelineId));

  return db
    .select()
    .from(quarantinedRecords)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(quarantinedRecords.detectedAt))
    .limit(safeLimit);
}

export async function getDataQualityReportScoped(scope: TenantScopeFilter) {
  if (isEmptyScope(scope)) {
    return { totalChecked: 0, totalPassed: 0, totalFailed: 0, passRate: null, quarantinedOpen: 0 };
  }
  const db = getDb();
  const dqCond = tenantCondition(dataQualityResults, scope);
  const qCond =
    scope.mode === 'all'
      ? eq(quarantinedRecords.status, 'quarantined')
      : and(
          inArray(quarantinedRecords.tenantId, [...scope.tenantIds]),
          eq(quarantinedRecords.status, 'quarantined'),
        );

  const [totals] = await db
    .select({
      totalChecked: sql<number>`coalesce(sum(${dataQualityResults.rowsChecked}), 0)::int`,
      totalPassed: sql<number>`coalesce(sum(${dataQualityResults.rowsPassed}), 0)::int`,
      totalFailed: sql<number>`coalesce(sum(${dataQualityResults.rowsFailed}), 0)::int`,
    })
    .from(dataQualityResults)
    .where(dqCond);

  const [qTotals] = await db
    .select({ openCount: sql<number>`count(*)::int` })
    .from(quarantinedRecords)
    .where(qCond);

  const totalChecked = totals?.totalChecked ?? 0;
  const totalPassed = totals?.totalPassed ?? 0;
  const totalFailed = totals?.totalFailed ?? 0;
  return {
    totalChecked,
    totalPassed,
    totalFailed,
    passRate: totalChecked > 0 ? Number(((totalPassed / totalChecked) * 100).toFixed(2)) : null,
    quarantinedOpen: qTotals?.openCount ?? 0,
  };
}

export async function listCheckpointsScoped(scope: TenantScopeFilter, pipelineId?: number) {
  if (isEmptyScope(scope)) return [];
  const db = getDb();
  const conditions = [];
  const tCond = tenantCondition(extractionCheckpoints, scope);
  if (tCond) conditions.push(tCond);
  if (pipelineId !== undefined) conditions.push(eq(extractionCheckpoints.pipelineId, pipelineId));

  return db
    .select()
    .from(extractionCheckpoints)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(extractionCheckpoints.checkpointAt))
    .limit(200);
}

export async function listSchemaEvolutionScoped(scope: TenantScopeFilter) {
  if (isEmptyScope(scope)) return [];
  const db = getDb();
  return db
    .select()
    .from(schemaEvolutionVersions)
    .where(tenantCondition(schemaEvolutionVersions, scope))
    .orderBy(desc(schemaEvolutionVersions.createdAt))
    .limit(200);
}

export async function listQuotasScoped(scope: TenantScopeFilter) {
  if (isEmptyScope(scope)) return [];
  const db = getDb();
  return db
    .select()
    .from(tenantResourceQuotas)
    .where(tenantCondition(tenantResourceQuotas, scope));
}

export async function listObservabilityMetricsScoped(scope: TenantScopeFilter, limit = 100) {
  if (isEmptyScope(scope)) return [];
  const db = getDb();
  return db
    .select()
    .from(observabilityMetrics)
    .where(tenantCondition(observabilityMetrics, scope))
    .orderBy(desc(observabilityMetrics.recordedAt))
    .limit(Math.min(Math.max(limit, 1), 500));
}

export async function listBenchmarkRunsScoped(scope: TenantScopeFilter, limit = 100) {
  if (isEmptyScope(scope)) return [];
  const db = getDb();
  return db
    .select()
    .from(benchmarkRuns)
    .where(tenantCondition(benchmarkRuns, scope))
    .orderBy(desc(benchmarkRuns.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
}

export async function listLineageRecordsScoped(scope: TenantScopeFilter, limit = 100) {
  if (isEmptyScope(scope)) return [];
  const db = getDb();
  return db
    .select()
    .from(lineageRecords)
    .where(tenantCondition(lineageRecords, scope))
    .orderBy(desc(lineageRecords.recordedAt))
    .limit(Math.min(Math.max(limit, 1), 200));
}

export async function listPluginsRegistry() {
  const db = getDb();
  return db.select().from(pluginRegistry).orderBy(pluginRegistry.componentId);
}

export async function deletePipelineScheduleScoped(pipelineId: number, scope: TenantScopeFilter) {
  const pipeline = await getPipelineByIdScoped(pipelineId, scope);
  if (!pipeline) {
    throw new NotFoundError(`Pipeline #${pipelineId} not found.`);
  }
  const db = getDb();
  const [deleted] = await db
    .delete(pipelineSchedules)
    .where(and(eq(pipelineSchedules.pipelineId, pipeline.id), eq(pipelineSchedules.tenantId, pipeline.tenantId)))
    .returning();
  return deleted ?? null;
}

export async function getPipelineScheduleScoped(pipelineId: number, scope: TenantScopeFilter) {
  const pipeline = await getPipelineByIdScoped(pipelineId, scope);
  if (!pipeline) {
    throw new NotFoundError(`Pipeline #${pipelineId} not found.`);
  }
  const db = getDb();
  const [schedule] = await db
    .select()
    .from(pipelineSchedules)
    .where(and(eq(pipelineSchedules.pipelineId, pipeline.id), eq(pipelineSchedules.tenantId, pipeline.tenantId)))
    .limit(1);
  return schedule ?? null;
}

export async function getQuarantinedRecordScoped(id: number, scope: TenantScopeFilter) {
  if (isEmptyScope(scope)) return null;
  const db = getDb();
  const cond =
    scope.mode === 'all'
      ? eq(quarantinedRecords.id, id)
      : and(eq(quarantinedRecords.id, id), inArray(quarantinedRecords.tenantId, [...scope.tenantIds]));
  const [record] = await db.select().from(quarantinedRecords).where(cond).limit(1);
  return record ?? null;
}

export async function recordQuarantineCorrectionScoped(params: {
  recordId: number;
  scope: TenantScopeFilter;
  correctedPayload: Record<string, unknown>;
  note: string;
  actorEmail: string;
}) {
  const record = await getQuarantinedRecordScoped(params.recordId, params.scope);
  if (!record) {
    throw new NotFoundError(`Quarantined record #${params.recordId} not found.`);
  }

  const changedFields: Array<{ field: string; before: unknown; after: unknown }> = [];
  const allKeys = new Set([
    ...Object.keys(record.originalPayload ?? {}),
    ...Object.keys(params.correctedPayload),
  ]);
  for (const key of allKeys) {
    const before = record.originalPayload?.[key];
    const after = params.correctedPayload[key];
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changedFields.push({ field: key, before, after });
    }
  }

  const db = getDb();
  return db.transaction(async (tx) => {
    const [correction] = await tx
      .insert(quarantinedRecordCorrections)
      .values({
        quarantinedRecordId: record.id,
        tenantId: record.tenantId,
        correctedPayload: params.correctedPayload,
        changedFieldsJson: changedFields,
        note: params.note,
        actorEmail: params.actorEmail,
      })
      .returning();

    const [updated] = await tx
      .update(quarantinedRecords)
      .set({
        correctedPayload: params.correctedPayload,
        status: 'ready_for_reprocessing',
        updatedAt: new Date(),
      })
      .where(eq(quarantinedRecords.id, record.id))
      .returning();

    return { record: updated ?? record, correction };
  });
}

export async function recordQuarantineReprocessingAttempt(params: {
  recordId: number;
  tenantId: number;
  strategy: 'insert' | 'upsert_merge' | 'blocked';
  idempotencyKey: string;
  status:
    | 'succeeded'
    | 'accepted'
    | 'blocked'
    | 'driver_not_installed'
    | 'worker_not_configured'
    | 'misconfigured_missing_token'
    | 'failed';
  rowsAffected?: number;
  applied?: boolean;
  verified?: boolean;
  message: string;
  actorEmail: string;
}) {
  const db = getDb();
  const isVerifiedSuccess =
    params.status === 'succeeded' && params.applied === true && params.verified === true;
  const nextRecordStatus = isVerifiedSuccess
    ? 'resolved'
    : params.status === 'accepted'
      ? 'reprocessing'
      : params.status === 'failed'
        ? 'failed_again'
        : 'ready_for_reprocessing';
  const historyStatus = isVerifiedSuccess
    ? 'succeeded'
    : params.status === 'accepted'
      ? 'pending'
      : 'failed';
  const rowsAffected = isVerifiedSuccess ? Math.max(1, params.rowsAffected ?? 1) : 0;

  return db.transaction(async (tx) => {
    const [history] = await tx
      .insert(recordReprocessingHistory)
      .values({
        quarantinedRecordId: params.recordId,
        tenantId: params.tenantId,
        strategy: params.strategy,
        idempotencyKey: params.idempotencyKey,
        status: historyStatus,
        rowsAffected,
        message: params.message,
        actorEmail: params.actorEmail,
      })
      .onConflictDoNothing()
      .returning();

    const [updated] = await tx
      .update(quarantinedRecords)
      .set({
        status: nextRecordStatus,
        updatedAt: new Date(),
      })
      .where(eq(quarantinedRecords.id, params.recordId))
      .returning();

    return { record: updated ?? null, history: history ?? null };
  });
}

export async function decideSchemaEvolutionScoped(params: {
  id: number;
  scope: TenantScopeFilter;
  decision: 'approved' | 'rejected';
  mappingsJson?: Record<string, string>;
  actorEmail: string;
}) {
  if (isEmptyScope(params.scope)) {
    throw new NotFoundError(`Schema evolution record #${params.id} not found.`);
  }
  const db = getDb();
  const cond =
    params.scope.mode === 'all'
      ? eq(schemaEvolutionVersions.id, params.id)
      : and(
          eq(schemaEvolutionVersions.id, params.id),
          inArray(schemaEvolutionVersions.tenantId, [...params.scope.tenantIds]),
        );
  const [existing] = await db.select().from(schemaEvolutionVersions).where(cond).limit(1);
  if (!existing) {
    throw new NotFoundError(`Schema evolution record #${params.id} not found.`);
  }
  const [updated] = await db
    .update(schemaEvolutionVersions)
    .set({
      status: params.decision,
      mappingsJson: params.mappingsJson ?? existing.mappingsJson,
      approvedBy: params.actorEmail,
      approvedAt: new Date(),
    })
    .where(eq(schemaEvolutionVersions.id, existing.id))
    .returning();
  return updated ?? existing;
}

export async function upsertTenantQuota(params: {
  tenantId: number;
  maxConcurrentPipelines: number;
  maxConcurrentNodes: number;
  workerCount: number;
  memoryLimitMb: number;
  cpuLimitCores: number;
  tempDiskLimitGb: number;
  maxBatchSize: number;
  maxRetries: number;
  executionTimeoutSeconds: number;
  backpressureQueueMax: number;
  updatedBy: string;
}) {
  const db = getDb();
  const [saved] = await db
    .insert(tenantResourceQuotas)
    .values({ ...params, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: tenantResourceQuotas.tenantId,
      set: {
        maxConcurrentPipelines: params.maxConcurrentPipelines,
        maxConcurrentNodes: params.maxConcurrentNodes,
        workerCount: params.workerCount,
        memoryLimitMb: params.memoryLimitMb,
        cpuLimitCores: params.cpuLimitCores,
        tempDiskLimitGb: params.tempDiskLimitGb,
        maxBatchSize: params.maxBatchSize,
        maxRetries: params.maxRetries,
        executionTimeoutSeconds: params.executionTimeoutSeconds,
        backpressureQueueMax: params.backpressureQueueMax,
        updatedBy: params.updatedBy,
        updatedAt: new Date(),
      },
    })
    .returning();
  return saved;
}
