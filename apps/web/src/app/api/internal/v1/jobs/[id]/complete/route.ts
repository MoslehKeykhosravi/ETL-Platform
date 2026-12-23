import { z } from 'zod';
import { completeDurableJob } from '@/server/modules/executions/queue';
import { requireAuthenticatedWorker } from '@/server/security/worker-auth';
import { handleRouteError, jsonError, jsonOk, parseJsonBody, parsePositiveIntId } from '@/server/security/http';

const completeSchema = z.object({
  workerId: z.string().min(1).max(128).optional(),
  leaseToken: z.string().min(1).max(256).optional(),
  leaseGeneration: z.number().int().min(0).optional(),
  succeeded: z.boolean(),
  cancelled: z.boolean().optional(),
  errorMessage: z.string().max(1000).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const jobId = parsePositiveIntId(id, 'jobId');
    const input = completeSchema.parse(await parseJsonBody(request));
    const worker = await requireAuthenticatedWorker(request, 'jobs:complete', input.workerId);

    const outcome = await completeDurableJob({
      jobId,
      workerId: worker.workerId,
      leaseToken: input.leaseToken,
      leaseGeneration: input.leaseGeneration,
      succeeded: input.succeeded,
      cancelled: input.cancelled,
      errorMessage: input.errorMessage,
    });
    if (!outcome.found) {
      return jsonError(404, `Job #${jobId} not found.`);
    }
    if (outcome.conflict) {
      return jsonError(409, outcome.conflictReason ?? 'Job lease conflict.');
    }
    return jsonOk({
      job: outcome.job,
      alreadyCompleted: outcome.alreadyCompleted,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
