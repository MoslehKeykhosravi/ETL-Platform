import { and, eq, sql } from 'drizzle-orm';
import { executionJobs, getDb, pipelineExecutions } from '@/server/database';

export type WorkerDispatchMode = 'pull' | 'push';

/**
 * Single-path dispatch coordination mode.
 * - `pull` (default): enqueue row in `execution_jobs` only; Python workers claim via FOR UPDATE SKIP LOCKED.
 * - `push`: enqueue row AND push over HTTP; upon HTTP 202 acceptance the row is atomically marked `claimed`
 *           so polling workers cannot double-execute the same job.
 */
export function resolveWorkerDispatchMode(): WorkerDispatchMode {
  const raw = process.env['ETL_WORKER_DISPATCH_MODE']?.trim().toLowerCase();
  return raw === 'push' ? 'push' : 'pull';
}

export async function markJobClaimedByPush(
  executionCode: string,
  workerId: string,
  leaseSeconds = 300,
) {
  const db = getDb();
  const safeLease = Math.min(Math.max(leaseSeconds, 30), 3600);
  const [updated] = await db
    .update(executionJobs)
    .set({
      status: 'claimed',
      claimedBy: workerId,
      attemptCount: sql`${executionJobs.attemptCount} + 1`,
      leaseExpiresAt: sql`now() + (${safeLease}::int * interval '1 second')`,
      updatedAt: new Date(),
    })
    .where(and(eq(executionJobs.executionCode, executionCode), eq(executionJobs.status, 'queued')))
    .returning();
  return updated ?? null;
}

/**
 * Pure exponential retry backoff helper (seconds): 15s, 30s, 60s, capped at 300s.
 */
export function computeRetryBackoffSeconds(attemptCount: number): number {
  const exp = Math.max(0, attemptCount - 1);
  return Math.min(300, 15 * 2 ** exp);
}

/**
 * Pure completion transition helper for durable queue jobs (unit-testable without Postgres).
 */
export function resolveJobCompletionTransition(params: {
  currentStatus: string;
  claimedBy: string | null;
  attemptCount: number;
  maxAttempts: number;
  workerId?: string;
  succeeded: boolean;
  cancelled?: boolean;
}):
  | { action: 'already_completed' }
  | { action: 'lease_conflict'; reason: string }
  | { action: 'complete'; nextStatus: 'succeeded' | 'cancelled' | 'dead_letter' | 'queued'; backoffSeconds: number } {
  if (params.currentStatus === 'succeeded' || params.currentStatus === 'dead_letter' || params.currentStatus === 'cancelled') {
    return { action: 'already_completed' };
  }
  if (
    params.workerId &&
    params.currentStatus === 'claimed' &&
    params.claimedBy &&
    params.claimedBy !== params.workerId
  ) {
    return {
      action: 'lease_conflict',
      reason: `Job lease is currently owned by '${params.claimedBy}', not '${params.workerId}'.`,
    };
  }
  if (params.cancelled) {
    return { action: 'complete', nextStatus: 'cancelled', backoffSeconds: 0 };
  }
  if (params.succeeded) {
    return { action: 'complete', nextStatus: 'succeeded', backoffSeconds: 0 };
  }
  const shouldDeadLetter = params.attemptCount >= params.maxAttempts;
  return {
    action: 'complete',
    nextStatus: shouldDeadLetter ? 'dead_letter' : 'queued',
    backoffSeconds: shouldDeadLetter ? 0 : computeRetryBackoffSeconds(params.attemptCount),
  };
}

export async function enqueueDurableJob(params: {
  tenantId: number;
  executionId: number;
  executionCode: string;
  payloadJson: Record<string, unknown>;
  priority?: number;
  maxAttempts?: number;
}) {
  const db = getDb();
  const [job] = await db
    .insert(executionJobs)
    .values({
      tenantId: params.tenantId,
      executionId: params.executionId,
      executionCode: params.executionCode,
      status: 'queued',
      priority: params.priority ?? 100,
      payloadJson: params.payloadJson,
      maxAttempts: params.maxAttempts ?? 3,
      availableAt: new Date(),
    })
    .onConflictDoNothing()
    .returning();
  return job ?? null;
}

/**
 * Atomically claims the highest-priority queued (or lease-expired) job using
 * PostgreSQL `FOR UPDATE SKIP LOCKED` so concurrent Python workers never double-execute.
 */
export async function claimNextDurableJob(workerId: string, leaseSeconds = 300) {
  const db = getDb();
  const safeLease = Math.min(Math.max(leaseSeconds, 30), 3600);
  const result = await db.execute(sql`
    WITH candidate AS (
      SELECT id
      FROM execution_jobs
      WHERE (
        status = 'queued' AND available_at <= now()
      ) OR (
        status = 'claimed' AND lease_expires_at IS NOT NULL AND lease_expires_at <= now()
      )
      ORDER BY priority ASC, available_at ASC, id ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE execution_jobs AS j
    SET
      status = 'claimed',
      claimed_by = ${workerId},
      attempt_count = j.attempt_count + 1,
      lease_expires_at = now() + (${safeLease}::int * interval '1 second'),
      updated_at = now()
    FROM candidate
    WHERE j.id = candidate.id
    RETURNING j.*
  `);
  return (result.rows[0] as Record<string, unknown> | undefined) ?? null;
}

/**
 * Extends the lease on an actively claimed job if and only if `workerId` still owns it,
 * and reports whether the control plane has requested cancellation of the execution.
 */
export async function renewDurableJobLease(params: {
  jobId: number;
  workerId: string;
  leaseSeconds?: number;
}): Promise<{
  found: boolean;
  renewed: boolean;
  cancelled: boolean;
  status: string | null;
  leaseExpiresAt: string | null;
  reason?: string;
}> {
  const db = getDb();
  const safeLease = Math.min(Math.max(params.leaseSeconds ?? 300, 30), 3600);
  const [existing] = await db
    .select()
    .from(executionJobs)
    .where(eq(executionJobs.id, params.jobId))
    .limit(1);
  if (!existing) {
    return {
      found: false,
      renewed: false,
      cancelled: false,
      status: null,
      leaseExpiresAt: null,
      reason: 'job_not_found',
    };
  }

  const [execRow] = await db
    .select({ status: pipelineExecutions.status })
    .from(pipelineExecutions)
    .where(eq(pipelineExecutions.id, existing.executionId))
    .limit(1);
  const cancelled = execRow?.status === 'cancelled' || execRow?.status === 'cancelling';

  if (existing.status !== 'claimed') {
    return {
      found: true,
      renewed: false,
      cancelled,
      status: existing.status,
      leaseExpiresAt: null,
      reason: `job_status_${existing.status}`,
    };
  }

  if (existing.claimedBy !== params.workerId) {
    return {
      found: true,
      renewed: false,
      cancelled,
      status: existing.status,
      leaseExpiresAt: existing.leaseExpiresAt ? existing.leaseExpiresAt.toISOString() : null,
      reason: 'lease_owned_by_another_worker',
    };
  }

  const [updated] = await db
    .update(executionJobs)
    .set({
      leaseExpiresAt: sql`now() + (${safeLease}::int * interval '1 second')`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(executionJobs.id, params.jobId),
        eq(executionJobs.status, 'claimed'),
        eq(executionJobs.claimedBy, params.workerId),
      ),
    )
    .returning();

  return {
    found: true,
    renewed: Boolean(updated),
    cancelled,
    status: updated?.status ?? existing.status,
    leaseExpiresAt: updated?.leaseExpiresAt ? updated.leaseExpiresAt.toISOString() : null,
  };
}

export async function completeDurableJob(params: {
  jobId: number;
  workerId?: string;
  succeeded: boolean;
  cancelled?: boolean;
  errorMessage?: string;
}): Promise<{
  found: boolean;
  alreadyCompleted: boolean;
  conflict: boolean;
  conflictReason?: string;
  job: Record<string, unknown> | null;
}> {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(executionJobs)
    .where(eq(executionJobs.id, params.jobId))
    .limit(1);
  if (!existing) {
    return { found: false, alreadyCompleted: false, conflict: false, job: null };
  }

  const transition = resolveJobCompletionTransition({
    currentStatus: existing.status,
    claimedBy: existing.claimedBy,
    attemptCount: existing.attemptCount,
    maxAttempts: existing.maxAttempts,
    workerId: params.workerId,
    succeeded: params.succeeded,
    cancelled: params.cancelled,
  });

  if (transition.action === 'already_completed') {
    return {
      found: true,
      alreadyCompleted: true,
      conflict: false,
      job: existing as unknown as Record<string, unknown>,
    };
  }

  if (transition.action === 'lease_conflict') {
    return {
      found: true,
      alreadyCompleted: false,
      conflict: true,
      conflictReason: transition.reason,
      job: existing as unknown as Record<string, unknown>,
    };
  }

  const nextAvailableAt =
    transition.backoffSeconds > 0
      ? new Date(Date.now() + transition.backoffSeconds * 1000)
      : existing.availableAt;

  const isTerminal =
    transition.nextStatus === 'succeeded' || transition.nextStatus === 'cancelled';

  const whereClause = params.workerId
    ? and(
        eq(executionJobs.id, params.jobId),
        eq(executionJobs.status, existing.status),
        sql`(${executionJobs.claimedBy} IS NULL OR ${executionJobs.claimedBy} = ${params.workerId})`,
      )
    : and(eq(executionJobs.id, params.jobId), eq(executionJobs.status, existing.status));

  const [updated] = await db
    .update(executionJobs)
    .set({
      status: transition.nextStatus,
      leaseExpiresAt: null,
      claimedBy: isTerminal ? existing.claimedBy : null,
      availableAt: nextAvailableAt,
      lastError: isTerminal
        ? null
        : (params.errorMessage ?? 'Worker reported job failure.').slice(0, 1000),
      updatedAt: new Date(),
    })
    .where(whereClause)
    .returning();

  if (!updated) {
    // Another worker transitioned the row concurrently — re-read for idempotent response.
    const [latest] = await db
      .select()
      .from(executionJobs)
      .where(eq(executionJobs.id, params.jobId))
      .limit(1);
    const alreadyDone =
      latest?.status === 'succeeded' ||
      latest?.status === 'dead_letter' ||
      latest?.status === 'cancelled';
    return {
      found: Boolean(latest),
      alreadyCompleted: alreadyDone,
      conflict: !alreadyDone,
      conflictReason: alreadyDone ? undefined : 'Job state changed concurrently by another worker.',
      job: (latest as unknown as Record<string, unknown>) ?? null,
    };
  }

  return {
    found: true,
    alreadyCompleted: false,
    conflict: false,
    job: updated as unknown as Record<string, unknown>,
  };
}
