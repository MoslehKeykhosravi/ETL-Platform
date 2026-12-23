import { z } from 'zod';
import { claimNextDurableJob } from '@/server/modules/executions/queue';
import { requireAuthenticatedWorker } from '@/server/security/worker-auth';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

const claimSchema = z.object({
  workerId: z.string().min(1).max(128),
  leaseSeconds: z.number().int().min(30).max(3600).optional(),
});

export async function POST(request: Request) {
  try {
    const input = claimSchema.parse(await parseJsonBody(request));
    const worker = await requireAuthenticatedWorker(request, 'jobs:claim', input.workerId);
    const job = await claimNextDurableJob(worker.workerId, input.leaseSeconds ?? 300);
    return jsonOk({ job });
  } catch (err) {
    return handleRouteError(err);
  }
}
