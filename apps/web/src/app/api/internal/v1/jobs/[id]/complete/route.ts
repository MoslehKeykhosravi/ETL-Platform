import { z } from 'zod';
import { completeDurableJob } from '@/server/modules/executions/queue';
import { matchesWorkerBearerToken } from '@/server/security/auth-service';
import { handleRouteError, jsonError, jsonOk, parseJsonBody, parsePositiveIntId } from '@/server/security/http';

const completeSchema = z.object({
  succeeded: z.boolean(),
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
    const job = await completeDurableJob({
      jobId,
      succeeded: input.succeeded,
      errorMessage: input.errorMessage,
    });
    if (!job) {
      return jsonError(404, `Job #${jobId} not found.`);
    }
    return jsonOk({ job });
  } catch (err) {
    return handleRouteError(err);
  }
}
