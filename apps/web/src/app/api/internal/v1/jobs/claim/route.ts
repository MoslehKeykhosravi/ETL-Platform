import { z } from 'zod';
import { claimNextDurableJob } from '@/server/modules/executions/queue';
import { matchesWorkerBearerToken } from '@/server/security/auth-service';
import { handleRouteError, jsonError, jsonOk, parseJsonBody } from '@/server/security/http';

const claimSchema = z.object({
  workerId: z.string().min(1).max(128),
  leaseSeconds: z.number().int().min(30).max(3600).optional(),
});

export async function POST(request: Request) {
  if (!matchesWorkerBearerToken(request.headers.get('authorization'))) {
    return jsonError(401, 'Unauthorized: Invalid or missing worker bearer token.');
  }
  try {
    const input = claimSchema.parse(await parseJsonBody(request));
    const job = await claimNextDurableJob(input.workerId, input.leaseSeconds ?? 300);
    return jsonOk({ job });
  } catch (err) {
    return handleRouteError(err);
  }
}
