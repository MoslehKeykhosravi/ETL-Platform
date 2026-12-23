import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  executionJobs,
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
      const [execution] = await tx
        .select()
        .from(pipelineExecutions)
        .where(eq(pipelineExecutions.executionCode, code))
        .limit(1);

      if (!execution) {
        return jsonError(404, `Execution "${code}" not found.`);
      }

      const [job] = await tx
        .select()
        .from(executionJobs)
        .where(eq(executionJobs.executionId, execution.id))
        .limit(1);

      // Always verify lease ownership against the durable queue row when one exists.
      if (job) {
        const leaseCheck = validateLeaseOwnership({
          jobStatus: job.status,
          claimedBy: job.claimedBy,
          storedLeaseToken: job.leaseToken,
          storedLeaseGeneration: job.leaseGeneration,
          leaseExpiresAt: job.leaseExpiresAt,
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

      // Prevent stale workers from overwriting terminal or cancelled execution states.
      if (input.status && !isValidExecutionTransition(execution.status, input.status)) {
        return jsonError(
          409,
          `Rejected invalid state transition from '${execution.status}' to '${input.status}'.`,
        );
      }

      if (
        input.checkpoint?.watermarkCommitted &&
        (execution.status === 'cancelled' || execution.status === 'cancelling')
      ) {
        return jsonError(409, 'Cannot commit watermark checkpoint for a cancelled execution.');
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
