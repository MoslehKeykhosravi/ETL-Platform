import { z } from 'zod';
import { renewDurableJobLease } from '@/server/modules/executions/queue';
import { matchesWorkerBearerToken } from '@/server/security/auth-service';
import { handleRouteError, jsonError, jsonOk, parseJsonBody, parsePositiveIntId } from '@/server/security/http';

const heartbeatSchema = z.object({
  workerId: z.string().min(1).max(128),
  leaseSeconds: z.number().int().min(30).max(3600).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!matchesWorkerBearerToken(request.headers.get('authorization'))) {
    return jsonError(401, 'Unauthorized: Invalid or missing worker bearer token.');
  }
  try {
    const { id } = await context.params;
    const jobId = parsePositiveIntId(id, 'jobId');
    const input = heartbeatSchema.parse(await parseJsonBody(request));
    const result = await renewDurableJobLease({
      jobId,
      workerId: input.workerId,
      leaseSeconds: input.leaseSeconds ?? 300,
    });
    if (!result.found) {
      return jsonError(404, `Job #${jobId} not found.`);
    }
    if (!result.renewed && result.reason === 'lease_owned_by_another_worker') {
      return jsonError(409, 'Job lease is owned by another worker.');
    }
    return jsonOk(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
