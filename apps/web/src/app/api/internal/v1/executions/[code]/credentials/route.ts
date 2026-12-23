import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  executionJobs,
  getDb,
  pipelineExecutions,
  pipelines,
  pipelineVersions,
} from '@/server/database';
import { buildConnectionCredentialEnvelope } from '@/server/modules/connections/credential-resolver';
import { validateLeaseOwnership } from '@/server/modules/executions/queue';
import { requireAuthenticatedWorker } from '@/server/security/worker-auth';
import { handleRouteError, jsonError, jsonOk, parseJsonBody } from '@/server/security/http';

const credentialRequestSchema = z.object({
  workerId: z.string().min(1).max(128),
  leaseToken: z.string().min(1).max(256).optional(),
  leaseGeneration: z.number().int().min(0).optional(),
  ttlSeconds: z.number().int().min(15).max(900).optional(),
});

/**
 * Mints short-lived, execution-scoped encrypted credential envelopes exclusively for the
 * authenticated worker that currently holds a valid fenced lease on the execution's job.
 * Resolves connection IDs from the immutable pipeline version snapshot whenever available.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const { code } = await context.params;
    const input = credentialRequestSchema.parse(await parseJsonBody(request));
    const worker = await requireAuthenticatedWorker(request, 'executions:credentials', input.workerId);
    const db = getDb();

    const [job] = await db
      .select()
      .from(executionJobs)
      .where(eq(executionJobs.executionCode, code))
      .limit(1);

    if (!job) {
      return jsonError(404, `Durable job for execution "${code}" not found.`);
    }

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
      return jsonError(403, `Worker does not hold an active fenced lease (${leaseCheck.reason}).`);
    }

    const [execution] = await db
      .select()
      .from(pipelineExecutions)
      .where(eq(pipelineExecutions.id, job.executionId))
      .limit(1);
    if (!execution) {
      return jsonError(404, `Execution "${code}" not found.`);
    }
    if (execution.status === 'cancelled' || execution.status === 'cancelling') {
      return jsonError(409, `Execution "${code}" has been cancelled; refusing to mint credentials.`);
    }

    const [pipeline] = await db
      .select()
      .from(pipelines)
      .where(eq(pipelines.id, execution.pipelineId))
      .limit(1);
    if (!pipeline) {
      return jsonError(404, `Pipeline #${execution.pipelineId} not found.`);
    }

    // Prefer connection IDs pinned in the immutable pipeline version snapshot over mutable pipeline columns.
    let sourceConnectionId: number | null = pipeline.sourceConnectionId;
    let destinationConnectionId: number | null = pipeline.destinationConnectionId;
    if (execution.pipelineVersionId) {
      const [ver] = await db
        .select({ definitionJson: pipelineVersions.definitionJson })
        .from(pipelineVersions)
        .where(eq(pipelineVersions.id, execution.pipelineVersionId))
        .limit(1);
      const def = ver?.definitionJson;
      if (def && typeof def === 'object') {
        if (typeof def['sourceConnectionId'] === 'number') {
          sourceConnectionId = def['sourceConnectionId'];
        }
        if (typeof def['destinationConnectionId'] === 'number') {
          destinationConnectionId = def['destinationConnectionId'];
        }
      }
    }

    const ttl = input.ttlSeconds ?? 300;
    const [source, destination] = await Promise.all([
      sourceConnectionId
        ? buildConnectionCredentialEnvelope({
            connectionId: sourceConnectionId,
            tenantId: execution.tenantId,
            purpose: 'execution',
            subject: code,
            ttlSeconds: ttl,
          })
        : Promise.resolve({ envelope: null, connectionMeta: null }),
      destinationConnectionId
        ? buildConnectionCredentialEnvelope({
            connectionId: destinationConnectionId,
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
