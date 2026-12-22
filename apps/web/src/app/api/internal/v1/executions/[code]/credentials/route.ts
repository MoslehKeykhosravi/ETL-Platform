import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { executionJobs, getDb, pipelineExecutions, pipelines } from '@/server/database';
import { buildConnectionCredentialEnvelope } from '@/server/modules/connections/credential-resolver';
import { matchesWorkerBearerToken } from '@/server/security/auth-service';
import { handleRouteError, jsonError, jsonOk, parseJsonBody } from '@/server/security/http';

const credentialRequestSchema = z.object({
  workerId: z.string().min(1).max(128),
  ttlSeconds: z.number().int().min(15).max(900).optional(),
});

/**
 * Mints short-lived, execution-scoped encrypted credential envelopes exclusively for the
 * worker that currently holds an active lease on the execution's durable queue job.
 * Never returns plaintext credentials and never stores envelopes in job rows or logs.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> },
) {
  if (!matchesWorkerBearerToken(request.headers.get('authorization'))) {
    return jsonError(401, 'Unauthorized: Invalid or missing worker bearer token.');
  }
  try {
    const { code } = await context.params;
    const input = credentialRequestSchema.parse(await parseJsonBody(request));
    const db = getDb();

    const [job] = await db
      .select()
      .from(executionJobs)
      .where(eq(executionJobs.executionCode, code))
      .limit(1);

    if (!job) {
      return jsonError(404, `Durable job for execution "${code}" not found.`);
    }
    if (job.status !== 'claimed' || job.claimedBy !== input.workerId) {
      return jsonError(403, 'Worker does not hold an active lease for this execution.');
    }
    if (job.leaseExpiresAt && job.leaseExpiresAt.getTime() <= Date.now()) {
      return jsonError(403, 'Worker lease has expired for this execution.');
    }

    const [execution] = await db
      .select()
      .from(pipelineExecutions)
      .where(eq(pipelineExecutions.id, job.executionId))
      .limit(1);
    if (!execution) {
      return jsonError(404, `Execution "${code}" not found.`);
    }

    const [pipeline] = await db
      .select()
      .from(pipelines)
      .where(eq(pipelines.id, execution.pipelineId))
      .limit(1);
    if (!pipeline) {
      return jsonError(404, `Pipeline #${execution.pipelineId} not found.`);
    }

    const ttl = input.ttlSeconds ?? 300;
    const [source, destination] = await Promise.all([
      pipeline.sourceConnectionId
        ? buildConnectionCredentialEnvelope({
            connectionId: pipeline.sourceConnectionId,
            tenantId: execution.tenantId,
            purpose: 'execution',
            subject: code,
            ttlSeconds: ttl,
          })
        : Promise.resolve({ envelope: null, connectionMeta: null }),
      pipeline.destinationConnectionId
        ? buildConnectionCredentialEnvelope({
            connectionId: pipeline.destinationConnectionId,
            tenantId: execution.tenantId,
            purpose: 'execution',
            subject: code,
            ttlSeconds: ttl,
          })
        : Promise.resolve({ envelope: null, connectionMeta: null }),
    ]);

    return jsonOk({
      executionCode: code,
      tenantId: execution.tenantId,
      ttlSeconds: ttl,
      sourceEnvelope: source.envelope,
      destinationEnvelope: destination.envelope,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
