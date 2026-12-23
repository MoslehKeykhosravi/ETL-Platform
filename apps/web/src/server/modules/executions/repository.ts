import crypto from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  getDb,
  pipelineExecutions,
  pipelineGraphs,
  pipelines,
  pipelineVersions,
  platformSettings,
  tenantResourceQuotas,
} from '@/server/database';
import {
  dispatchCancelToWorker,
  dispatchExecutionToWorker,
  resolveWorkerApiUrl,
  type WorkerDagSnapshotPayload,
  type WorkerLimitsPayload,
} from '@/server/infrastructure/worker-client';
import type { TenantScopeFilter } from '@/server/modules/users/repository';
import { getPipelineByIdScoped } from '@/server/modules/pipelines/repository';
import { ConflictError, NotFoundError } from '@/server/security/rbac';
import { canCancelExecution, canRetryExecution } from './domain';
import {
  enqueueDurableJob,
  markJobClaimedByPush,
  resolveWorkerDispatchMode,
} from './queue';

const WORKER_REGISTRY_KEY = 'worker_registry';

function generateTraceparent(): string {
  const traceId = crypto.randomBytes(16).toString('hex');
  const spanId = crypto.randomBytes(8).toString('hex');
  return `00-${traceId}-${spanId}-01`;
}

export interface StoredWorkerRecord {
  workerId: string;
  hostname: string;
  version: string;
  queue: string;
  activeJobs: number;
  cpuPercent: number;
  memoryMb: number;
  capabilities: string[];
  lastHeartbeatAt: string;
}

export async function listExecutionsScoped(scope: TenantScopeFilter, limit = 100) {
  const db = getDb();
  const safeLimit = Math.min(Math.max(limit, 1), 500);
  if (scope.mode === 'all') {
    return db
      .select()
      .from(pipelineExecutions)
      .orderBy(desc(pipelineExecutions.startedAt))
      .limit(safeLimit);
  }
  if (scope.tenantIds.length === 0) {
    return [];
  }
  return db
    .select()
    .from(pipelineExecutions)
    .where(inArray(pipelineExecutions.tenantId, [...scope.tenantIds]))
    .orderBy(desc(pipelineExecutions.startedAt))
    .limit(safeLimit);
}

export async function getExecutionByIdScoped(id: number, scope: TenantScopeFilter) {
  const db = getDb();
  if (scope.mode === 'ids' && scope.tenantIds.length === 0) {
    return null;
  }
  const whereClause =
    scope.mode === 'all'
      ? eq(pipelineExecutions.id, id)
      : and(eq(pipelineExecutions.id, id), inArray(pipelineExecutions.tenantId, [...scope.tenantIds]));

  const [row] = await db.select().from(pipelineExecutions).where(whereClause).limit(1);
  return row ?? null;
}

export async function queueExecutionRecord(params: {
  pipelineId: number;
  scope: TenantScopeFilter;
  triggerType: 'manual' | 'schedule' | 'backfill' | 'retry';
  triggerUser: string;
}) {
  const db = getDb();
  const pipeline = await getPipelineByIdScoped(params.pipelineId, params.scope);
  if (!pipeline) {
    throw new NotFoundError(`Pipeline #${params.pipelineId} not found.`);
  }

  // Prefer the latest immutable published version so executions never accidentally pick up an unpublished draft.
  const [publishedVersion] = await db
    .select()
    .from(pipelineVersions)
    .where(and(eq(pipelineVersions.pipelineId, pipeline.id), eq(pipelineVersions.lifecycleState, 'published')))
    .orderBy(desc(pipelineVersions.versionNumber))
    .limit(1);

  const [fallbackVersion] = publishedVersion
    ? [undefined]
    : await db
        .select()
        .from(pipelineVersions)
        .where(eq(pipelineVersions.pipelineId, pipeline.id))
        .orderBy(desc(pipelineVersions.versionNumber))
        .limit(1);

  const selectedVersion = publishedVersion ?? fallbackVersion ?? null;
  const latestVersion = selectedVersion;

  const [graphRow] = await db
    .select()
    .from(pipelineGraphs)
    .where(eq(pipelineGraphs.pipelineId, pipeline.id))
    .limit(1);

  const [quotaRow] = await db
    .select()
    .from(tenantResourceQuotas)
    .where(eq(tenantResourceQuotas.tenantId, pipeline.tenantId))
    .limit(1);

  const snapshot = latestVersion?.graphSnapshotJson ?? null;
  const dagPayload: WorkerDagSnapshotPayload | null =
    snapshot && Array.isArray(snapshot['nodesJson']) && Array.isArray(snapshot['edgesJson'])
      ? {
          nodes: snapshot['nodesJson'] as Array<Record<string, unknown>>,
          edges: snapshot['edgesJson'] as Array<Record<string, unknown>>,
          executionPlan: (snapshot['executionPlanJson'] as Record<string, unknown> | undefined) ?? {},
        }
      : graphRow
        ? {
            nodes: graphRow.nodesJson,
            edges: graphRow.edgesJson,
            executionPlan: graphRow.executionPlanJson,
          }
        : null;

  const limitsPayload: WorkerLimitsPayload | null = quotaRow
    ? {
        maxWorkers: quotaRow.workerCount,
        memoryLimitMb: quotaRow.memoryLimitMb,
        maxBatchSize: quotaRow.maxBatchSize,
        executionTimeoutSeconds: quotaRow.executionTimeoutSeconds,
        backpressureQueueMax: quotaRow.backpressureQueueMax,
      }
    : null;

  const executionCode = `exec-${pipeline.code.toLowerCase()}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const traceId = generateTraceparent();

  const [created] = await db
    .insert(pipelineExecutions)
    .values({
      executionCode,
      tenantId: pipeline.tenantId,
      pipelineId: pipeline.id,
      pipelineVersionId: latestVersion?.id ?? null,
      triggerType: params.triggerType,
      triggerUser: params.triggerUser,
      status: 'queued',
      currentStage: 'awaiting_dispatch',
    })
    .returning();

  const v2Payload = {
    schemaVersion: '2.0' as const,
    executionCode,
    tenantId: pipeline.tenantId,
    pipelineId: pipeline.id,
    pipelineVersionNumber: latestVersion?.versionNumber ?? pipeline.currentVersion,
    extractionStrategy: pipeline.extractionStrategy,
    loadStrategy: pipeline.loadStrategy,
    sourceTable: pipeline.sourceTable,
    destinationTable: pipeline.destinationTable,
    watermarkColumn: pipeline.watermarkColumn,
    primaryKeyColumn: pipeline.primaryKeyColumn,
    batchSize: pipeline.batchSize,
    parallelism: pipeline.parallelism,
    dag: dagPayload,
    limits: limitsPayload,
    callbackUrl: process.env['APP_URL']
      ? `${process.env['APP_URL'].replace(/\/+$/, '')}/api/internal/v1/executions/${encodeURIComponent(executionCode)}/events`
      : null,
    traceId,
  };

  if (created) {
    await enqueueDurableJob({
      tenantId: pipeline.tenantId,
      executionId: created.id,
      executionCode,
      payloadJson: v2Payload as unknown as Record<string, unknown>,
    });
  }

  const dispatchMode = resolveWorkerDispatchMode();
  let dispatch: {
    dispatched: boolean;
    dispatchStatus:
      | 'queued_for_worker'
      | 'dispatched'
      | 'worker_not_configured'
      | 'misconfigured_missing_token'
      | 'dispatch_failed';
    workerId: string | null;
    detail: string;
  };

  if (dispatchMode === 'push') {
    dispatch = await dispatchExecutionToWorker(v2Payload);
    if (dispatch.dispatched) {
      await markJobClaimedByPush(executionCode, dispatch.workerId ?? 'http-push-worker');
    }
  } else {
    const workerUrl = resolveWorkerApiUrl();
    dispatch = {
      dispatched: false,
      dispatchStatus: workerUrl ? 'queued_for_worker' : 'worker_not_configured',
      workerId: null,
      detail: workerUrl
        ? 'Enqueued in PostgreSQL durable queue (pull mode). Worker will claim via FOR UPDATE SKIP LOCKED.'
        : 'Enqueued in PostgreSQL durable queue; ETL_WORKER_API_URL (alias: ETL_WORKER_URL) is unset.',
    };
  }

  const nextStage =
    dispatch.dispatchStatus === 'dispatched'
      ? 'scheduled_on_worker'
      : dispatch.dispatchStatus === 'queued_for_worker'
        ? 'queued_for_worker'
        : dispatch.dispatchStatus === 'worker_not_configured'
          ? 'waiting_for_worker'
          : dispatch.dispatchStatus;

  const [finalRow] = created
    ? await db
        .update(pipelineExecutions)
        .set({
          currentStage: nextStage,
          workerId: dispatch.workerId,
          errorMessage:
            dispatch.dispatchStatus === 'dispatch_failed' ||
            dispatch.dispatchStatus === 'misconfigured_missing_token'
              ? dispatch.detail
              : null,
        })
        .where(eq(pipelineExecutions.id, created.id))
        .returning()
    : [];

  await db
    .update(pipelines)
    .set({
      lastExecutionStatus: 'queued',
      lastExecutedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(pipelines.id, pipeline.id));

  return {
    execution: finalRow ?? created,
    workerDispatch: dispatch.dispatchStatus,
    dispatchDetail: dispatch.detail,
  };
}

export async function cancelExecutionRecord(params: {
  executionId: number;
  scope: TenantScopeFilter;
  actorEmail: string;
  reason?: string;
}) {
  const db = getDb();
  const existing = await getExecutionByIdScoped(params.executionId, params.scope);
  if (!existing) {
    throw new NotFoundError(`Execution #${params.executionId} not found.`);
  }
  if (!canCancelExecution(existing.status)) {
    throw new ConflictError(
      `Execution ${existing.executionCode} cannot be cancelled from status "${existing.status}".`,
    );
  }

  const finishedAt = new Date();
  const durationMs = existing.startedAt
    ? Math.max(0, finishedAt.getTime() - new Date(existing.startedAt).getTime())
    : null;
  const note = params.reason?.trim()
    ? params.reason.trim().slice(0, 240)
    : `Cancelled by ${params.actorEmail}`;

  const [updated] = await db.transaction(async (tx) => {
    await tx.execute(sql`
      SELECT id
      FROM execution_jobs
      WHERE execution_id = ${existing.id}
      FOR UPDATE
    `);
    await tx.execute(sql`
      SELECT id
      FROM pipeline_executions
      WHERE id = ${existing.id}
      FOR UPDATE
    `);

    const rows = await tx
      .update(pipelineExecutions)
      .set({
        status: 'cancelled',
        currentStage: 'cancelled',
        errorMessage: note,
        finishedAt,
        durationMs,
      })
      .where(eq(pipelineExecutions.id, existing.id))
      .returning();

    await tx.execute(sql`
      UPDATE execution_jobs
      SET
        status = 'cancelled',
        lease_token = NULL,
        lease_expires_at = NULL,
        last_error = ${note},
        updated_at = now()
      WHERE execution_id = ${existing.id}
        AND status IN ('queued', 'claimed')
    `);

    return rows;
  });

  await db
    .update(pipelines)
    .set({
      lastExecutionStatus: 'cancelled',
      updatedAt: new Date(),
    })
    .where(eq(pipelines.id, existing.pipelineId));

  await dispatchCancelToWorker(existing.executionCode);

  return updated ?? existing;
}

export async function retryExecutionRecord(params: {
  executionId: number;
  scope: TenantScopeFilter;
  triggerUser: string;
}) {
  const db = getDb();
  const existing = await getExecutionByIdScoped(params.executionId, params.scope);
  if (!existing) {
    throw new NotFoundError(`Execution #${params.executionId} not found.`);
  }
  if (!canRetryExecution(existing.status)) {
    throw new ConflictError(
      `Execution ${existing.executionCode} cannot be retried from status "${existing.status}".`,
    );
  }

  const pipeline = await getPipelineByIdScoped(existing.pipelineId, params.scope);
  if (!pipeline) {
    throw new NotFoundError(`Pipeline #${existing.pipelineId} not found.`);
  }

  const executionCode = `exec-${pipeline.code.toLowerCase()}-retry-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const traceId = generateTraceparent();

  const [created] = await db
    .insert(pipelineExecutions)
    .values({
      executionCode,
      tenantId: existing.tenantId,
      pipelineId: existing.pipelineId,
      pipelineVersionId: existing.pipelineVersionId,
      triggerType: 'retry',
      triggerUser: params.triggerUser,
      status: 'queued',
      currentStage: 'awaiting_dispatch',
    })
    .returning();

  // Restore immutable snapshot from the original execution's pipelineVersionId to guarantee reproducibility.
  const [origVersion] = existing.pipelineVersionId
    ? await db
        .select()
        .from(pipelineVersions)
        .where(eq(pipelineVersions.id, existing.pipelineVersionId))
        .limit(1)
    : [];

  const [quotaRow] = await db
    .select()
    .from(tenantResourceQuotas)
    .where(eq(tenantResourceQuotas.tenantId, existing.tenantId))
    .limit(1);

  const origSnapshot = origVersion?.graphSnapshotJson ?? null;
  const origDef =
    origVersion?.definitionJson && typeof origVersion.definitionJson === 'object'
      ? (origVersion.definitionJson as Record<string, unknown>)
      : {};

  const retryDagPayload: WorkerDagSnapshotPayload | null =
    origSnapshot && Array.isArray(origSnapshot['nodesJson']) && Array.isArray(origSnapshot['edgesJson'])
      ? {
          nodes: origSnapshot['nodesJson'] as Array<Record<string, unknown>>,
          edges: origSnapshot['edgesJson'] as Array<Record<string, unknown>>,
          executionPlan: (origSnapshot['executionPlanJson'] as Record<string, unknown> | undefined) ?? {},
        }
      : null;

  const retryLimitsPayload: WorkerLimitsPayload | null = quotaRow
    ? {
        maxWorkers: quotaRow.workerCount,
        memoryLimitMb: quotaRow.memoryLimitMb,
        maxBatchSize: quotaRow.maxBatchSize,
        executionTimeoutSeconds: quotaRow.executionTimeoutSeconds,
        backpressureQueueMax: quotaRow.backpressureQueueMax,
      }
    : null;

  const retryPayload = {
    schemaVersion: '2.0' as const,
    executionCode,
    tenantId: existing.tenantId,
    pipelineId: existing.pipelineId,
    pipelineVersionNumber: origVersion?.versionNumber ?? pipeline.currentVersion,
    extractionStrategy: String(origDef['extractionStrategy'] ?? pipeline.extractionStrategy),
    loadStrategy: String(origDef['loadStrategy'] ?? pipeline.loadStrategy),
    sourceTable: String(origDef['sourceTable'] ?? pipeline.sourceTable),
    destinationTable: String(origDef['destinationTable'] ?? pipeline.destinationTable),
    watermarkColumn:
      origDef['watermarkColumn'] !== undefined
        ? (origDef['watermarkColumn'] as string | null)
        : pipeline.watermarkColumn,
    primaryKeyColumn:
      origDef['primaryKeyColumn'] !== undefined
        ? (origDef['primaryKeyColumn'] as string | null)
        : pipeline.primaryKeyColumn,
    batchSize:
      typeof origDef['batchSize'] === 'number' ? origDef['batchSize'] : pipeline.batchSize,
    parallelism:
      typeof origDef['parallelism'] === 'number' ? origDef['parallelism'] : pipeline.parallelism,
    dag: retryDagPayload,
    limits: retryLimitsPayload,
    callbackUrl: process.env['APP_URL']
      ? `${process.env['APP_URL'].replace(/\/+$/, '')}/api/internal/v1/executions/${encodeURIComponent(executionCode)}/events`
      : null,
    traceId,
  };

  if (created) {
    await enqueueDurableJob({
      tenantId: existing.tenantId,
      executionId: created.id,
      executionCode,
      payloadJson: retryPayload as unknown as Record<string, unknown>,
    });
  }

  const dispatchMode = resolveWorkerDispatchMode();
  let dispatch: {
    dispatched: boolean;
    dispatchStatus:
      | 'queued_for_worker'
      | 'dispatched'
      | 'worker_not_configured'
      | 'misconfigured_missing_token'
      | 'dispatch_failed';
    workerId: string | null;
    detail: string;
  };

  if (dispatchMode === 'push') {
    dispatch = await dispatchExecutionToWorker(retryPayload);
    if (dispatch.dispatched) {
      await markJobClaimedByPush(executionCode, dispatch.workerId ?? 'http-push-worker');
    }
  } else {
    const workerUrl = resolveWorkerApiUrl();
    dispatch = {
      dispatched: false,
      dispatchStatus: workerUrl ? 'queued_for_worker' : 'worker_not_configured',
      workerId: null,
      detail: workerUrl
        ? 'Retry enqueued in PostgreSQL durable queue (pull mode). Worker will claim via FOR UPDATE SKIP LOCKED.'
        : 'Retry enqueued in PostgreSQL durable queue; ETL_WORKER_API_URL (alias: ETL_WORKER_URL) is unset.',
    };
  }

  const nextStage =
    dispatch.dispatchStatus === 'dispatched'
      ? 'scheduled_on_worker'
      : dispatch.dispatchStatus === 'queued_for_worker'
        ? 'queued_for_worker'
        : dispatch.dispatchStatus === 'worker_not_configured'
          ? 'waiting_for_worker'
          : dispatch.dispatchStatus;

  const [finalRow] = created
    ? await db
        .update(pipelineExecutions)
        .set({
          currentStage: nextStage,
          workerId: dispatch.workerId,
          errorMessage:
            dispatch.dispatchStatus === 'dispatch_failed' ||
            dispatch.dispatchStatus === 'misconfigured_missing_token'
              ? dispatch.detail
              : null,
        })
        .where(eq(pipelineExecutions.id, created.id))
        .returning()
    : [];

  await db
    .update(pipelines)
    .set({
      lastExecutionStatus: 'queued',
      lastExecutedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(pipelines.id, pipeline.id));

  return {
    previousExecutionId: existing.id,
    execution: finalRow ?? created,
    workerDispatch: dispatch.dispatchStatus,
    dispatchDetail: dispatch.detail,
  };
}

export async function listWorkersRegistry(): Promise<StoredWorkerRecord[]> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.settingKey, WORKER_REGISTRY_KEY))
    .limit(1);

  const list = row?.valueJson?.['workers'];
  if (!Array.isArray(list)) {
    return [];
  }
  return list as StoredWorkerRecord[];
}

export async function upsertWorkerHeartbeatRecord(
  input: Omit<StoredWorkerRecord, 'lastHeartbeatAt'>,
  updatedBy: string,
): Promise<StoredWorkerRecord> {
  const db = getDb();
  const existing = await listWorkersRegistry();
  const nextRecord: StoredWorkerRecord = {
    ...input,
    lastHeartbeatAt: new Date().toISOString(),
  };

  const merged = existing.filter((w) => w.workerId !== input.workerId);
  merged.unshift(nextRecord);
  const trimmed = merged.slice(0, 100);

  await db
    .insert(platformSettings)
    .values({
      settingKey: WORKER_REGISTRY_KEY,
      category: 'orchestration',
      valueJson: { workers: trimmed },
      updatedBy,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: platformSettings.settingKey,
      set: {
        valueJson: { workers: trimmed },
        updatedBy,
        updatedAt: new Date(),
      },
    });

  return nextRecord;
}
