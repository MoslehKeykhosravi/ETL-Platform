import crypto from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  getDb,
  pipelineExecutions,
  pipelines,
  pipelineVersions,
  platformSettings,
} from '@/server/database';
import type { TenantScopeFilter } from '@/server/modules/users/repository';
import { getPipelineByIdScoped } from '@/server/modules/pipelines/repository';
import { ConflictError, NotFoundError } from '@/server/security/rbac';
import { canCancelExecution, canRetryExecution } from './domain';

const WORKER_REGISTRY_KEY = 'worker_registry';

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

  const [latestVersion] = await db
    .select({ id: pipelineVersions.id })
    .from(pipelineVersions)
    .where(eq(pipelineVersions.pipelineId, pipeline.id))
    .orderBy(desc(pipelineVersions.versionNumber))
    .limit(1);

  const executionCode = `exec-${pipeline.code.toLowerCase()}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const workerConfigured = Boolean(process.env['ETL_WORKER_URL']?.trim());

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
      currentStage: workerConfigured ? 'awaiting_dispatch' : 'waiting_for_worker',
    })
    .returning();

  await db
    .update(pipelines)
    .set({
      lastExecutionStatus: 'queued',
      lastExecutedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(pipelines.id, pipeline.id));

  return {
    execution: created,
    workerDispatch: workerConfigured ? 'pending_external_worker' : 'worker_not_configured',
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

  const [updated] = await db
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

  await db
    .update(pipelines)
    .set({
      lastExecutionStatus: 'cancelled',
      updatedAt: new Date(),
    })
    .where(eq(pipelines.id, existing.pipelineId));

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
  const workerConfigured = Boolean(process.env['ETL_WORKER_URL']?.trim());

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
      currentStage: workerConfigured ? 'awaiting_dispatch' : 'waiting_for_worker',
    })
    .returning();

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
    execution: created,
    workerDispatch: workerConfigured ? 'pending_external_worker' : 'worker_not_configured',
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
