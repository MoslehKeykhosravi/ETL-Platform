import { z } from 'zod';
import { renewDurableJobLease } from '@/server/modules/executions/queue';
import { requireAuthenticatedWorker } from '@/server/security/worker-auth';
import { handleRouteError, jsonError, jsonOk, parseJsonBody, parsePositiveIntId } from '@/server/security/http';

const heartbeatSchema = z.object({
  workerId: z.string().min(1).max(128),
  leaseToken: z.string().min(1).max(256).optional(),
  leaseGeneration: z.number().int().min(0).optional(),
  leaseSeconds: z.number().int().min(30).max(3600).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const jobId = parsePositiveIntId(id, 'jobId');
    const input = heartbeatSchema.parse(await parseJsonBody(request));
    const worker = await requireAuthenticatedWorker(request, 'jobs:heartbeat', input.workerId);

    const result = await renewDurableJobLease({
      jobId,
      workerId: worker.workerId,
      leaseToken: input.leaseToken,
      leaseGeneration: input.leaseGeneration,
      leaseSeconds: input.leaseSeconds ?? 300,
    });
    if (!result.found) {
      return jsonError(404, `Job #${jobId} not found.`);
    }
    if (!result.renewed && !result.cancelled) {
      return jsonError(409, `Job lease renewal rejected (${result.reason ?? 'lease_conflict'}).`);
    }
    return jsonOk(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
