import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  executionLogs,
  extractionCheckpoints,
  getDb,
  nodeExecutions,
  pipelineExecutions,
  pipelines,
} from '@/server/database';
import { isValidExecutionTransition, validateLeaseOwnership } from '@/server/modules/executions/queue';
import { requireAuthenticatedWorker } from '@/server/security/worker-auth';
import { handleRouteError, jsonError, jsonOk, parseJsonBody } from '@/server/security/http';

const workerEventSchema = z.object({
  workerId: z.string().min(1).max(128).optional(),
  leaseToken: z.string().min(1).max(256).optional(),
  leaseGeneration: z.number().int().min(0).optional(),
  status: z
    .enum([
      'queued',
      'running',
      'retrying',
      'partially_succeeded',
      'succeeded',
      'failed',
      'cancelled',
      'timed_out',
    ])
    .optional(),
  stage: z.string().min(1).max(128).optional(),
  rowsExtracted: z.number().int().min(0).optional(),
  rowsLoaded: z.number().int().min(0).optional(),
  rowsRejected: z.number().int().min(0).optional(),
  errorMessage: z.string().max(2000).nullable().optional(),
  traceId: z.string().max(128).optional(),
  pipelineVersion: z.number().int().positive().optional(),
  nodeEvent: z
    .object({
      nodeId: z.string().min(1).max(128),
      componentId: z.string().min(1).max(128),
      nodeLabel: z.string().min(1).max(128),
      category: z.string().min(1).max(64),
      status: z.string().min(1).max(64),
      inputRows: z.number().int().min(0).optional(),
      outputRows: z.number().int().min(0).optional(),
      rejectedRows: z.number().int().min(0).optional(),
      durationMs: z.number().int().min(0).optional(),
      errorMessage: z.string().max(2000).nullable().optional(),
    })
    .optional(),
  checkpoint: z
    .object({
      nodeId: z.string().min(1).max(128),
      idempotencyKey: z.string().min(1).max(256),
      strategy: z.string().min(1).max(64),
      watermarkBefore: z.string().nullable().optional(),
      watermarkCurrent: z.string().nullable().optional(),
      watermarkCommitted: z.boolean(),
      rowsProcessed: z.number().int().min(0).default(0),
      status: z.enum(['pending', 'staged', 'verified', 'committed', 'failed']),
    })
    .optional(),
  log: z
    .object({
      level: z.enum(['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']),
      eventCode: z.string().min(1).max(128),
      message: z.string().min(1).max(4000),
      nodeId: z.string().max(128).optional(),
      batchNumber: z.number().int().min(0).optional(),
      rowsProcessed: z.number().int().min(0).optional(),
      durationMs: z.number().int().min(0).optional(),
    })
    .optional(),
});

/**
 * Authenticated internal callback endpoint invoked by the Python ETL Data Plane worker.
 * Enforces worker identity binding, active fenced lease ownership, and atomic monotonic
 * state transitions so stale workers can never overwrite newer or terminal execution state.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const { code } = await context.params;
    const input = workerEventSchema.parse(await parseJsonBody(request));
    const worker = await requireAuthenticatedWorker(request, 'executions:events', input.workerId);
    const db = getDb();

    return await db.transaction(async (tx) => {
      // Canonical lock order: execution_jobs -> pipeline_executions to prevent deadlocks
      // with claimNextDurableJob, renewDurableJobLease, completeDurableJob, and credentials.
      const jobLocked = await tx.execute(sql`
        SELECT id, execution_id, status, claimed_by, lease_token, lease_generation, lease_expires_at
        FROM execution_jobs
        WHERE execution_code = ${code}
        FOR UPDATE
      `);
      const jobRaw = jobLocked.rows[0] as Record<string, unknown> | undefined;

      const execLocked = await tx.execute(sql`
        SELECT *
        FROM pipeline_executions
        WHERE execution_code = ${code}
        FOR UPDATE
      `);
      const execRaw = execLocked.rows[0] as Record<string, unknown> | undefined;

      if (!execRaw) {
        return jsonError(404, `Execution "${code}" not found.`);
      }

      const execution = {
        id: Number(execRaw['id']),
        tenantId: Number(execRaw['tenant_id']),
        pipelineId: Number(execRaw['pipeline_id']),
        status: String(execRaw['status']),
        currentStage: String(execRaw['current_stage'] ?? ''),
        workerId: typeof execRaw['worker_id'] === 'string' ? execRaw['worker_id'] : null,
        rowsExtracted: Number(execRaw['rows_extracted'] ?? 0),
        rowsLoaded: Number(execRaw['rows_loaded'] ?? 0),
        rowsRejected: Number(execRaw['rows_rejected'] ?? 0),
        errorMessage:
          typeof execRaw['error_message'] === 'string' ? execRaw['error_message'] : null,
        startedAt:
          execRaw['started_at'] instanceof Date
            ? execRaw['started_at']
            : execRaw['started_at']
              ? new Date(String(execRaw['started_at']))
              : null,
        finishedAt:
          execRaw['finished_at'] instanceof Date
            ? execRaw['finished_at']
            : execRaw['finished_at']
              ? new Date(String(execRaw['finished_at']))
              : null,
        durationMs:
          execRaw['duration_ms'] !== null && execRaw['duration_ms'] !== undefined
            ? Number(execRaw['duration_ms'])
            : null,
      };

      // Always verify strict fenced lease ownership against the locked durable queue row.
      if (jobRaw) {
        const leaseExpiresAt =
          jobRaw['lease_expires_at'] instanceof Date
            ? jobRaw['lease_expires_at']
            : jobRaw['lease_expires_at']
              ? new Date(String(jobRaw['lease_expires_at']))
              : null;
        const leaseCheck = validateLeaseOwnership({
          jobStatus: String(jobRaw['status']),
          claimedBy: typeof jobRaw['claimed_by'] === 'string' ? jobRaw['claimed_by'] : null,
          storedLeaseToken:
            typeof jobRaw['lease_token'] === 'string' ? jobRaw['lease_token'] : null,
          storedLeaseGeneration: Number(jobRaw['lease_generation'] ?? 0),
          leaseExpiresAt,
          workerId: worker.workerId,
          leaseToken: input.leaseToken,
          leaseGeneration: input.leaseGeneration,
          requireUnexpired: true,
        });
        if (!leaseCheck.ok) {
          return jsonError(
            409,
            `Rejected execution event: worker does not own an active fenced lease (${leaseCheck.reason}).`,
          );
        }
      } else if (execution.workerId && execution.workerId !== worker.workerId) {
        return jsonError(
          409,
          `Rejected execution event: execution is owned by '${execution.workerId}', not '${worker.workerId}'.`,
        );
      }

      const now = new Date();
      const isTerminal =
        input.status === 'succeeded' ||
        input.status === 'partially_succeeded' ||
        input.status === 'failed' ||
        input.status === 'cancelled' ||
        input.status === 'timed_out';
      const isCancelledOrCancelling =
        execution.status === 'cancelled' || execution.status === 'cancelling';

      // Prevent stale workers from overwriting terminal or cancelled execution states.
      if (input.status && !isValidExecutionTransition(execution.status, input.status)) {
        return jsonError(
          409,
          `Rejected invalid state transition from '${execution.status}' to '${input.status}'.`,
        );
      }

      if (isCancelledOrCancelling) {
        if (input.checkpoint) {
          return jsonError(409, 'Cannot record checkpoint for a cancelled execution.');
        }
        if (input.nodeEvent) {
          return jsonError(409, 'Cannot record node completion for a cancelled execution.');
        }
      }

      if (
        input.status ||
        input.stage ||
        input.rowsExtracted !== undefined ||
        input.rowsLoaded !== undefined ||
        input.rowsRejected !== undefined
      ) {
        const durationMs =
          isTerminal && execution.startedAt
            ? Math.max(0, now.getTime() - new Date(execution.startedAt).getTime())
            : execution.durationMs;

        const [updated] = await tx
          .update(pipelineExecutions)
          .set({
            status: input.status ?? execution.status,
            currentStage: input.stage ?? execution.currentStage,
            workerId: worker.workerId,
            rowsExtracted: input.rowsExtracted ?? execution.rowsExtracted,
            rowsLoaded: input.rowsLoaded ?? execution.rowsLoaded,
            rowsRejected: input.rowsRejected ?? execution.rowsRejected,
            errorMessage:
              input.errorMessage !== undefined ? input.errorMessage : execution.errorMessage,
            finishedAt: isTerminal ? now : execution.finishedAt,
            durationMs,
          })
          .where(
            and(
              eq(pipelineExecutions.id, execution.id),
              eq(pipelineExecutions.status, execution.status),
              sql`(${pipelineExecutions.workerId} IS NULL OR ${pipelineExecutions.workerId} = ${worker.workerId})`,
            ),
          )
          .returning();

        if (!updated && input.status) {
          return jsonError(409, 'Execution state changed concurrently; stale event ignored.');
        }

        if (input.status) {
          await tx
            .update(pipelines)
            .set({ lastExecutionStatus: input.status, updatedAt: now })
            .where(eq(pipelines.id, execution.pipelineId));
        }
      }

      if (input.nodeEvent) {
        await tx.insert(nodeExecutions).values({
          executionId: execution.id,
          tenantId: execution.tenantId,
          nodeId: input.nodeEvent.nodeId,
          componentId: input.nodeEvent.componentId,
          nodeLabel: input.nodeEvent.nodeLabel,
          category: input.nodeEvent.category,
          status: input.nodeEvent.status,
          inputRows: input.nodeEvent.inputRows ?? 0,
          outputRows: input.nodeEvent.outputRows ?? 0,
          rejectedRows: input.nodeEvent.rejectedRows ?? 0,
          durationMs: input.nodeEvent.durationMs ?? null,
          errorMessage: input.nodeEvent.errorMessage ?? null,
          finishedAt: isTerminal ? now : null,
        });
      }

      if (input.checkpoint) {
        await tx
          .insert(extractionCheckpoints)
          .values({
            tenantId: execution.tenantId,
            pipelineId: execution.pipelineId,
            pipelineVersion: input.pipelineVersion ?? 1,
            executionId: execution.id,
            nodeId: input.checkpoint.nodeId,
            strategy: input.checkpoint.strategy,
            watermarkBefore: input.checkpoint.watermarkBefore ?? null,
            watermarkCurrent: input.checkpoint.watermarkCurrent ?? null,
            watermarkCommitted: input.checkpoint.watermarkCommitted,
            rowsProcessed: input.checkpoint.rowsProcessed,
            idempotencyKey: input.checkpoint.idempotencyKey,
            status: input.checkpoint.status,
            checkpointAt: now,
          })
          .onConflictDoNothing();
      }

      if (input.log) {
        await tx.insert(executionLogs).values({
          tenantId: execution.tenantId,
          pipelineId: execution.pipelineId,
          executionId: execution.id,
          workerId: worker.workerId,
          traceId: input.traceId ?? null,
          pipelineVersion: input.pipelineVersion ?? null,
          nodeId: input.log.nodeId ?? null,
          logLevel: input.log.level,
          eventCode: input.log.eventCode,
          message: input.log.message,
          batchNumber: input.log.batchNumber ?? null,
          rowsProcessed: input.log.rowsProcessed ?? null,
          durationMs: input.log.durationMs ?? null,
        });
      }

      return jsonOk({ accepted: true, executionCode: code });
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
