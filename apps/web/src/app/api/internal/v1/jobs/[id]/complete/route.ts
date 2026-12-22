import { z } from 'zod';
import { completeDurableJob } from '@/server/modules/executions/queue';
import { matchesWorkerBearerToken } from '@/server/security/auth-service';
import { handleRouteError, jsonError, jsonOk, parseJsonBody, parsePositiveIntId } from '@/server/security/http';

const completeSchema = z.object({
  workerId: z.string().min(1).max(128).optional(),
  succeeded: z.boolean(),
  cancelled: z.boolean().optional(),
  errorMessage: z.string().max(1000).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!matchesWorkerBearerToken(request.headers.get('authorization'))) {
    return jsonError(401, 'Unauthorized: Invalid or missing worker bearer token.');
  }
  try {
    const { id } = await context.params;
    const jobId = parsePositiveIntId(id, 'jobId');
    const input = completeSchema.parse(await parseJsonBody(request));
    const outcome = await completeDurableJob({
      jobId,
      workerId: input.workerId,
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
