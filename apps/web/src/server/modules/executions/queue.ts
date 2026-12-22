import { and, eq, sql } from 'drizzle-orm';
import { executionJobs, getDb } from '@/server/database';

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

export async function completeDurableJob(params: {
  jobId: number;
  succeeded: boolean;
  errorMessage?: string;
}) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(executionJobs)
    .where(eq(executionJobs.id, params.jobId))
    .limit(1);
  if (!existing) return null;

  if (params.succeeded) {
    const [done] = await db
      .update(executionJobs)
      .set({
        status: 'succeeded',
        leaseExpiresAt: null,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(executionJobs.id, params.jobId))
      .returning();
    return done ?? null;
  }

  const shouldDeadLetter = existing.attemptCount >= existing.maxAttempts;
  const backoffSeconds = computeRetryBackoffSeconds(existing.attemptCount);
  const nextAvailableAt = new Date(Date.now() + backoffSeconds * 1000);

  const [updated] = await db
    .update(executionJobs)
    .set({
      status: shouldDeadLetter ? 'dead_letter' : 'queued',
      leaseExpiresAt: null,
      claimedBy: null,
      availableAt: shouldDeadLetter ? existing.availableAt : nextAvailableAt,
      lastError: (params.errorMessage ?? 'Worker reported job failure.').slice(0, 1000),
      updatedAt: new Date(),
    })
    .where(eq(executionJobs.id, params.jobId))
    .returning();
  return updated ?? null;
}
