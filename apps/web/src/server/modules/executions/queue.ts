import crypto from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { executionJobs, getDb, pipelineExecutions } from '@/server/database';

export type WorkerDispatchMode = 'pull' | 'push';

const TERMINAL_EXECUTION_STATUSES = new Set([
  'succeeded',
  'partially_succeeded',
  'failed',
  'cancelled',
  'timed_out',
]);

function timingSafeTokenMatch(expected: string, provided: string): boolean {
  const bufA = Buffer.from(expected, 'utf8');
  const bufB = Buffer.from(provided, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateLeaseToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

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
  const leaseToken = generateLeaseToken();
  const [updated] = await db
    .update(executionJobs)
    .set({
      status: 'claimed',
      claimedBy: workerId,
      attemptCount: sql`${executionJobs.attemptCount} + 1`,
      leaseGeneration: sql`${executionJobs.leaseGeneration} + 1`,
      leaseToken,
      leaseExpiresAt: sql`now() + (${safeLease}::int * interval '1 second')`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(executionJobs.executionCode, executionCode),
        eq(executionJobs.status, 'queued'),
        sql`${executionJobs.attemptCount} < ${executionJobs.maxAttempts}`,
      ),
    )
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
 * Pure lease-ownership and fencing verifier used across heartbeat, credentials, events, and completion.
 */
export function validateLeaseOwnership(params: {
  jobStatus: string;
  claimedBy: string | null;
  storedLeaseToken: string | null;
  storedLeaseGeneration: number;
  leaseExpiresAt: Date | null;
  workerId: string;
  leaseToken?: string | null;
  leaseGeneration?: number | null;
  nowMs?: number;
  requireUnexpired?: boolean;
}): { ok: true } | { ok: false; reason: string } {
  if (params.jobStatus !== 'claimed') {
    return { ok: false, reason: `job_status_${params.jobStatus}` };
  }
  if (!params.claimedBy || params.claimedBy !== params.workerId) {
    return { ok: false, reason: 'lease_owned_by_another_worker' };
  }
  if (params.storedLeaseGeneration > 0) {
    if (params.leaseGeneration === undefined || params.leaseGeneration === null) {
      return { ok: false, reason: 'missing_lease_generation' };
    }
    if (params.leaseGeneration !== params.storedLeaseGeneration) {
      return { ok: false, reason: 'stale_lease_generation' };
    }
  } else if (
    params.leaseGeneration !== undefined &&
    params.leaseGeneration !== null &&
    params.leaseGeneration !== params.storedLeaseGeneration
  ) {
    return { ok: false, reason: 'stale_lease_generation' };
  }
  if (params.storedLeaseToken) {
    if (!params.leaseToken || !timingSafeTokenMatch(params.storedLeaseToken, params.leaseToken)) {
      return { ok: false, reason: 'invalid_lease_token' };
    }
  }
  if (params.requireUnexpired !== false && params.leaseExpiresAt) {
    const nowMs = params.nowMs ?? Date.now();
    if (params.leaseExpiresAt.getTime() <= nowMs) {
      return { ok: false, reason: 'lease_expired' };
    }
  }
  return { ok: true };
}

/**
 * Bounds a minted credential envelope TTL so it never outlives the worker's remaining lease window.
 * Returns null if the remaining lease window is too short (< 1 second).
 */
export function computeBoundedCredentialTtlSeconds(
  requestedTtlSeconds: number,
  leaseExpiresAt: Date | null,
  nowMs = Date.now(),
): number | null {
  const safeRequested = Math.min(Math.max(Math.floor(requestedTtlSeconds), 15), 900);
  if (!leaseExpiresAt) return safeRequested;
  const remainingSeconds = Math.floor((leaseExpiresAt.getTime() - nowMs) / 1000);
  if (remainingSeconds <= 0) return null;
  return Math.max(1, Math.min(safeRequested, remainingSeconds));
}

/**
 * Pure monotonic state-transition guard preventing stale workers from overwriting terminal
 * or cancelled execution states.
 */
export function isValidExecutionTransition(currentStatus: string, nextStatus: string): boolean {
  if (currentStatus === nextStatus) return true;
  if (TERMINAL_EXECUTION_STATUSES.has(currentStatus)) {
    return false;
  }
  if (currentStatus === 'cancelling') {
    return nextStatus === 'cancelled' || nextStatus === 'failed';
  }
  return true;
}

/**
 * Pure completion transition helper for durable queue jobs (unit-testable without Postgres).
 */
export function resolveJobCompletionTransition(params: {
  currentStatus: string;
  claimedBy: string | null;
  storedLeaseToken?: string | null;
  storedLeaseGeneration?: number;
  attemptCount: number;
  maxAttempts: number;
  workerId?: string;
  leaseToken?: string | null;
  leaseGeneration?: number | null;
  succeeded: boolean;
  cancelled?: boolean;
}):
  | { action: 'already_completed' }
  | { action: 'lease_conflict'; reason: string }
  | { action: 'complete'; nextStatus: 'succeeded' | 'cancelled' | 'dead_letter' | 'queued'; backoffSeconds: number } {
  if (
    params.currentStatus === 'succeeded' ||
    params.currentStatus === 'dead_letter' ||
    params.currentStatus === 'cancelled'
  ) {
    return { action: 'already_completed' };
  }

  if (params.currentStatus === 'claimed') {
    if (!params.workerId) {
      return {
        action: 'lease_conflict',
        reason: 'Missing workerId for claimed job completion.',
      };
    }
    const leaseCheck = validateLeaseOwnership({
      jobStatus: params.currentStatus,
      claimedBy: params.claimedBy,
      storedLeaseToken: params.storedLeaseToken ?? null,
      storedLeaseGeneration: params.storedLeaseGeneration ?? 0,
      leaseExpiresAt: null,
      workerId: params.workerId,
      leaseToken: params.leaseToken,
      leaseGeneration: params.leaseGeneration,
      requireUnexpired: false,
    });
    if (!leaseCheck.ok) {
      return {
        action: 'lease_conflict',
        reason: `Job lease conflict (${leaseCheck.reason}).`,
      };
    }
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
 * Atomically:
 * 1. Dead-letters expired `claimed` jobs that have exhausted `max_attempts` (prevents infinite reclaim).
 * 2. Marks queued/expired jobs cancelled if their parent execution was cancelled.
 * 3. Claims the highest-priority eligible job with remaining attempts using `FOR UPDATE SKIP LOCKED`,
 *    incrementing `attempt_count` and `lease_generation`, and assigning a fresh fencing `lease_token`.
 */
export async function claimNextDurableJob(workerId: string, leaseSeconds = 300) {
  const db = getDb();
  const safeLease = Math.min(Math.max(leaseSeconds, 30), 3600);
  const leaseToken = generateLeaseToken();

  return db.transaction(async (tx) => {
    // 1. Dead-letter exhausted jobs whose lease has expired.
    const deadLettered = await tx.execute(sql`
      UPDATE execution_jobs
      SET
        status = 'dead_letter',
        lease_token = NULL,
        lease_expires_at = NULL,
        last_error = COALESCE(last_error, 'Lease expired after exhausting retry budget.'),
        updated_at = now()
      WHERE status = 'claimed'
        AND lease_expires_at IS NOT NULL
        AND lease_expires_at <= now()
        AND attempt_count >= max_attempts
      RETURNING execution_id
    `);

    if (deadLettered.rows.length > 0) {
      for (const row of deadLettered.rows as Array<{ execution_id: number }>) {
        await tx
          .update(pipelineExecutions)
          .set({
            status: 'failed',
            currentStage: 'dead_lettered',
            errorMessage: 'Execution job lease expired after exhausting maximum retry attempts.',
            finishedAt: new Date(),
          })
          .where(
            and(
              eq(pipelineExecutions.id, row.execution_id),
              sql`${pipelineExecutions.status} NOT IN ('succeeded', 'partially_succeeded', 'cancelled', 'failed')`,
            ),
          );
      }
    }

    // 2. Sync cancelled executions so polling workers never claim cancelled jobs.
    await tx.execute(sql`
      UPDATE execution_jobs AS j
      SET
        status = 'cancelled',
        lease_token = NULL,
        lease_expires_at = NULL,
        updated_at = now()
      FROM pipeline_executions AS e
      WHERE j.execution_id = e.id
        AND j.status IN ('queued', 'claimed')
        AND (j.status = 'queued' OR (j.lease_expires_at IS NOT NULL AND j.lease_expires_at <= now()))
        AND e.status IN ('cancelled', 'cancelling')
    `);

    // 3. Atomically claim the next eligible job with remaining retry budget.
    const result = await tx.execute(sql`
      WITH candidate AS (
        SELECT j.id
        FROM execution_jobs AS j
        INNER JOIN pipeline_executions AS e ON e.id = j.execution_id
        WHERE j.attempt_count < j.max_attempts
          AND e.status NOT IN ('cancelled', 'cancelling', 'succeeded', 'partially_succeeded', 'failed')
          AND (
            (j.status = 'queued' AND j.available_at <= now())
            OR (j.status = 'claimed' AND j.lease_expires_at IS NOT NULL AND j.lease_expires_at <= now())
          )
        ORDER BY j.priority ASC, j.available_at ASC, j.id ASC
        LIMIT 1
        FOR UPDATE OF j SKIP LOCKED
      )
      UPDATE execution_jobs AS j
      SET
        status = 'claimed',
        claimed_by = ${workerId},
        attempt_count = j.attempt_count + 1,
        lease_generation = j.lease_generation + 1,
        lease_token = ${leaseToken},
        lease_expires_at = now() + (${safeLease}::int * interval '1 second'),
        updated_at = now()
      FROM candidate
      WHERE j.id = candidate.id
      RETURNING j.*
    `);

    return (result.rows[0] as Record<string, unknown> | undefined) ?? null;
  });
}

/**
 * Extends the lease on an actively claimed job if and only if `workerId`, `leaseToken`,
 * and `leaseGeneration` match the active unexpired lease.
 */
export async function renewDurableJobLease(params: {
  jobId: number;
  workerId: string;
  leaseToken?: string | null;
  leaseGeneration?: number | null;
  leaseSeconds?: number;
}): Promise<{
  found: boolean;
  renewed: boolean;
  cancelled: boolean;
  status: string | null;
  leaseGeneration: number | null;
  leaseExpiresAt: string | null;
  reason?: string;
}> {
  const db = getDb();
  const safeLease = Math.min(Math.max(params.leaseSeconds ?? 300, 30), 3600);

  return db.transaction(async (tx) => {
    const locked = await tx.execute(sql`
      SELECT id, execution_id, status, claimed_by, lease_token, lease_generation, lease_expires_at
      FROM execution_jobs
      WHERE id = ${params.jobId}
      FOR UPDATE
    `);
    const existingRaw = locked.rows[0] as Record<string, unknown> | undefined;

    if (!existingRaw) {
      return {
        found: false,
        renewed: false,
        cancelled: false,
        status: null,
        leaseGeneration: null,
        leaseExpiresAt: null,
        reason: 'job_not_found',
      };
    }

    const existingStatus = String(existingRaw['status']);
    const existingExecutionId = Number(existingRaw['execution_id']);
    const existingClaimedBy =
      typeof existingRaw['claimed_by'] === 'string' ? existingRaw['claimed_by'] : null;
    const existingLeaseToken =
      typeof existingRaw['lease_token'] === 'string' ? existingRaw['lease_token'] : null;
    const existingLeaseGeneration = Number(existingRaw['lease_generation'] ?? 0);
    const existingLeaseExpiresAt =
      existingRaw['lease_expires_at'] instanceof Date
        ? existingRaw['lease_expires_at']
        : existingRaw['lease_expires_at']
          ? new Date(String(existingRaw['lease_expires_at']))
          : null;

    const execLocked = await tx.execute(sql`
      SELECT status
      FROM pipeline_executions
      WHERE id = ${existingExecutionId}
      FOR SHARE
    `);
    const execStatus = String((execLocked.rows[0] as Record<string, unknown> | undefined)?.['status'] ?? '');
    const cancelled = execStatus === 'cancelled' || execStatus === 'cancelling';

    const ownership = validateLeaseOwnership({
      jobStatus: existingStatus,
      claimedBy: existingClaimedBy,
      storedLeaseToken: existingLeaseToken,
      storedLeaseGeneration: existingLeaseGeneration,
      leaseExpiresAt: existingLeaseExpiresAt,
      workerId: params.workerId,
      leaseToken: params.leaseToken,
      leaseGeneration: params.leaseGeneration,
      requireUnexpired: true,
    });

    if (!ownership.ok) {
      return {
        found: true,
        renewed: false,
        cancelled,
        status: existingStatus,
        leaseGeneration: existingLeaseGeneration,
        leaseExpiresAt: existingLeaseExpiresAt ? existingLeaseExpiresAt.toISOString() : null,
        reason: ownership.reason,
      };
    }

    const [updated] = await tx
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
          eq(executionJobs.leaseGeneration, existingLeaseGeneration),
        ),
      )
      .returning();

    return {
      found: true,
      renewed: Boolean(updated),
      cancelled,
      status: updated?.status ?? existingStatus,
      leaseGeneration: updated?.leaseGeneration ?? existingLeaseGeneration,
      leaseExpiresAt: updated?.leaseExpiresAt ? updated.leaseExpiresAt.toISOString() : null,
    };
  });
}

export async function completeDurableJob(params: {
  jobId: number;
  workerId?: string;
  leaseToken?: string | null;
  leaseGeneration?: number | null;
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

  return db.transaction(async (tx) => {
    const locked = await tx.execute(sql`
      SELECT *
      FROM execution_jobs
      WHERE id = ${params.jobId}
      FOR UPDATE
    `);
    const existingRaw = locked.rows[0] as Record<string, unknown> | undefined;
    if (!existingRaw) {
      return { found: false, alreadyCompleted: false, conflict: false, job: null };
    }

    const currentStatus = String(existingRaw['status']);
    const claimedBy = typeof existingRaw['claimed_by'] === 'string' ? existingRaw['claimed_by'] : null;
    const storedLeaseToken =
      typeof existingRaw['lease_token'] === 'string' ? existingRaw['lease_token'] : null;
    const storedLeaseGeneration = Number(existingRaw['lease_generation'] ?? 0);
    const attemptCount = Number(existingRaw['attempt_count'] ?? 0);
    const maxAttempts = Number(existingRaw['max_attempts'] ?? 3);
    const availableAt =
      existingRaw['available_at'] instanceof Date
        ? existingRaw['available_at']
        : new Date(String(existingRaw['available_at']));

    const transition = resolveJobCompletionTransition({
      currentStatus,
      claimedBy,
      storedLeaseToken,
      storedLeaseGeneration,
      attemptCount,
      maxAttempts,
      workerId: params.workerId,
      leaseToken: params.leaseToken,
      leaseGeneration: params.leaseGeneration,
      succeeded: params.succeeded,
      cancelled: params.cancelled,
    });

    if (transition.action === 'already_completed') {
      return {
        found: true,
        alreadyCompleted: true,
        conflict: false,
        job: existingRaw,
      };
    }

    if (transition.action === 'lease_conflict') {
      return {
        found: true,
        alreadyCompleted: false,
        conflict: true,
        conflictReason: transition.reason,
        job: existingRaw,
      };
    }

    const nextAvailableAt =
      transition.backoffSeconds > 0
        ? new Date(Date.now() + transition.backoffSeconds * 1000)
        : availableAt;

    const isTerminalSuccess =
      transition.nextStatus === 'succeeded' || transition.nextStatus === 'cancelled';

    const [updated] = await tx
      .update(executionJobs)
      .set({
        status: transition.nextStatus,
        leaseExpiresAt: null,
        leaseToken: null,
        claimedBy: isTerminalSuccess ? claimedBy : null,
        availableAt: nextAvailableAt,
        lastError: isTerminalSuccess
          ? null
          : (params.errorMessage ?? 'Worker reported job failure.').slice(0, 1000),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(executionJobs.id, params.jobId),
          eq(executionJobs.status, currentStatus),
          eq(executionJobs.leaseGeneration, storedLeaseGeneration),
        ),
      )
      .returning();

    if (!updated) {
      return {
        found: true,
        alreadyCompleted: false,
        conflict: true,
        conflictReason: 'Job state changed concurrently by another worker.',
        job: existingRaw,
      };
    }

    return {
      found: true,
      alreadyCompleted: false,
      conflict: false,
      job: updated as unknown as Record<string, unknown>,
    };
  });
}
