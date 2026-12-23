import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { applyWorkerExecutionEvent } from '../repositories/platform-repo.ts';

export const internalWorkerRouter = Router();

function matchesWorkerBearerToken(authHeader: string | undefined): boolean {
  const configured = process.env['ETL_WORKER_API_TOKEN']?.trim();
  if (!configured || !authHeader) return false;
  const prefix = 'Bearer ';
  if (!authHeader.startsWith(prefix)) return false;
  const presented = Buffer.from(authHeader.slice(prefix.length).trim(), 'utf8');
  const expected = Buffer.from(configured, 'utf8');
  if (presented.length !== expected.length) return false;
  return crypto.timingSafeEqual(presented, expected);
}

const workerEventSchema = z.object({
  workerId: z.string().min(1).max(128).optional(),
  status: z
    .enum([
      'queued',
      'pending',
      'running',
      'retrying',
      'partially_succeeded',
      'succeeded',
      'failed',
      'cancelled',
      'timed_out',
      'skipped',
    ])
    .optional(),
  stage: z.string().min(1).max(128).optional(),
  rowsExtracted: z.number().int().min(0).optional(),
  rowsLoaded: z.number().int().min(0).optional(),
  rowsRejected: z.number().int().min(0).optional(),
  errorMessage: z.string().max(2000).nullable().optional(),
  traceId: z.string().max(128).nullable().optional(),
  pipelineVersion: z.number().int().positive().nullable().optional(),
  nodeEvent: z
    .object({
      nodeId: z.string().min(1).max(128),
      componentId: z.string().min(1).max(128),
      nodeLabel: z.string().min(1).max(128),
      category: z.string().min(1).max(64),
      status: z.string().min(1).max(64),
      inputRows: z.number().int().min(0).nullable().optional(),
      outputRows: z.number().int().min(0).nullable().optional(),
      rejectedRows: z.number().int().min(0).nullable().optional(),
      durationMs: z.number().int().min(0).nullable().optional(),
      errorMessage: z.string().max(2000).nullable().optional(),
    })
    .optional(),
  log: z
    .object({
      level: z.enum(['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']),
      eventCode: z.string().min(1).max(128),
      message: z.string().min(1).max(4000),
      nodeId: z.string().max(128).nullable().optional(),
      batchNumber: z.number().int().min(0).nullable().optional(),
      rowsProcessed: z.number().int().min(0).nullable().optional(),
      durationMs: z.number().int().min(0).nullable().optional(),
    })
    .optional(),
});

function sendError(res: Response, status: number, message: string) {
  res.status(status).json({ error: message });
}

internalWorkerRouter.post('/executions/:code/events', async (req: Request, res: Response) => {
  if (!matchesWorkerBearerToken(req.headers.authorization)) {
    sendError(res, 401, 'Worker authentication required.');
    return;
  }

  const executionCode = typeof req.params.code === 'string' ? req.params.code.trim() : '';
  if (!executionCode) {
    sendError(res, 400, 'Execution code is required.');
    return;
  }

  const parsed = workerEventSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid worker event payload.');
    return;
  }

  try {
    const nodeEvent = parsed.data.nodeEvent
      ? {
          ...parsed.data.nodeEvent,
          inputRows: parsed.data.nodeEvent.inputRows ?? undefined,
          outputRows: parsed.data.nodeEvent.outputRows ?? undefined,
          rejectedRows: parsed.data.nodeEvent.rejectedRows ?? undefined,
          durationMs: parsed.data.nodeEvent.durationMs ?? undefined,
        }
      : undefined;
    const log = parsed.data.log
      ? {
          ...parsed.data.log,
          nodeId: parsed.data.log.nodeId ?? undefined,
          batchNumber: parsed.data.log.batchNumber ?? undefined,
          rowsProcessed: parsed.data.log.rowsProcessed ?? undefined,
          durationMs: parsed.data.log.durationMs ?? undefined,
        }
      : undefined;
    const result = await applyWorkerExecutionEvent({
      executionCode,
      workerId: parsed.data.workerId,
      status: parsed.data.status,
      stage: parsed.data.stage,
      rowsExtracted: parsed.data.rowsExtracted,
      rowsLoaded: parsed.data.rowsLoaded,
      rowsRejected: parsed.data.rowsRejected,
      errorMessage: parsed.data.errorMessage,
      traceId: parsed.data.traceId ?? undefined,
      pipelineVersion: parsed.data.pipelineVersion ?? undefined,
      nodeEvent,
      log,
    });
    if (!result) {
      sendError(res, 404, `Execution "${executionCode}" not found.`);
      return;
    }
    if (result.rejected) {
      sendError(res, 409, 'Rejected execution event: worker does not own this run.');
      return;
    }
    res.json({ accepted: true, executionCode, execution: result.execution });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to record worker event.');
  }
});
