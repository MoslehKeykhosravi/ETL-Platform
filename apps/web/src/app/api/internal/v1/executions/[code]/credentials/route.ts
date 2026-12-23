import { eq, sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  getDb,
  pipelines,
  pipelineVersions,
} from '@/server/database';
import { buildConnectionCredentialEnvelope } from '@/server/modules/connections/credential-resolver';
import {
  computeBoundedCredentialTtlSeconds,
  validateLeaseOwnership,
} from '@/server/modules/executions/queue';
import { requireAuthenticatedWorker } from '@/server/security/worker-auth';
import { handleRouteError, jsonError, parseJsonBody } from '@/server/security/http';

const credentialRequestSchema = z.object({
  workerId: z.string().min(1).max(128),
  leaseToken: z.string().min(1).max(256).optional(),
  leaseGeneration: z.number().int().min(0).optional(),
  ttlSeconds: z.number().int().min(15).max(900).optional(),
});

/**
 * Mints short-lived, execution-scoped encrypted credential envelopes exclusively for the
 * authenticated worker that holds a locked, active fenced lease on the execution's job.
 *
 * Uses canonical lock order (`execution_jobs FOR UPDATE`, then `pipeline_executions FOR SHARE`)
 * inside a transaction so concurrent lease reclaim, revocation, or cancellation cannot race
 * credential issuance. Envelope TTL is capped to the remaining lease lifetime.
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

    return await db.transaction(async (tx) => {
      const jobLocked = await tx.execute(sql`
        SELECT id, execution_id, status, claimed_by, lease_token, lease_generation, lease_expires_at
        FROM execution_jobs
        WHERE execution_code = ${code}
        FOR UPDATE
      `);
      const jobRaw = jobLocked.rows[0] as Record<string, unknown> | undefined;
      if (!jobRaw) {
        return jsonError(404, `Durable job for execution "${code}" not found.`);
      }

      const executionId = Number(jobRaw['execution_id']);
      const jobStatus = String(jobRaw['status']);
      const claimedBy = typeof jobRaw['claimed_by'] === 'string' ? jobRaw['claimed_by'] : null;
      const storedLeaseToken =
        typeof jobRaw['lease_token'] === 'string' ? jobRaw['lease_token'] : null;
      const storedLeaseGeneration = Number(jobRaw['lease_generation'] ?? 0);
      const leaseExpiresAt =
        jobRaw['lease_expires_at'] instanceof Date
          ? jobRaw['lease_expires_at']
          : jobRaw['lease_expires_at']
            ? new Date(String(jobRaw['lease_expires_at']))
            : null;

      const leaseCheck = validateLeaseOwnership({
        jobStatus,
        claimedBy,
        storedLeaseToken,
        storedLeaseGeneration,
        leaseExpiresAt,
        workerId: worker.workerId,
        leaseToken: input.leaseToken,
        leaseGeneration: input.leaseGeneration,
        requireUnexpired: true,
      });
      if (!leaseCheck.ok) {
        return jsonError(
          403,
          `Worker does not hold an active fenced lease (${leaseCheck.reason}).`,
        );
      }

      const execLocked = await tx.execute(sql`
        SELECT id, tenant_id, pipeline_id, pipeline_version_id, status
        FROM pipeline_executions
        WHERE id = ${executionId}
        FOR SHARE
      `);
      const execRaw = execLocked.rows[0] as Record<string, unknown> | undefined;
      if (!execRaw) {
        return jsonError(404, `Execution "${code}" not found.`);
      }

      const execStatus = String(execRaw['status']);
      if (
        execStatus === 'cancelled' ||
        execStatus === 'cancelling' ||
        execStatus === 'succeeded' ||
        execStatus === 'partially_succeeded' ||
        execStatus === 'failed' ||
        execStatus === 'timed_out'
      ) {
        return jsonError(
          409,
          `Execution "${code}" is '${execStatus}'; refusing to mint credentials.`,
        );
      }

      const tenantId = Number(execRaw['tenant_id']);
      const pipelineId = Number(execRaw['pipeline_id']);
      const pipelineVersionId =
        typeof execRaw['pipeline_version_id'] === 'number'
          ? execRaw['pipeline_version_id']
          : null;

      const boundedTtl = computeBoundedCredentialTtlSeconds(
        input.ttlSeconds ?? 300,
        leaseExpiresAt,
      );
      if (boundedTtl === null) {
        return jsonError(409, 'Remaining job lease lifetime is too short to mint credentials.');
      }

      const [pipeline] = await tx
        .select({
          sourceConnectionId: pipelines.sourceConnectionId,
          destinationConnectionId: pipelines.destinationConnectionId,
        })
        .from(pipelines)
        .where(eq(pipelines.id, pipelineId))
        .limit(1);
      if (!pipeline) {
        return jsonError(404, `Pipeline #${pipelineId} not found.`);
      }

      // Prefer connection IDs pinned in the immutable pipeline version snapshot.
      let sourceConnectionId: number | null = pipeline.sourceConnectionId;
      let destinationConnectionId: number | null = pipeline.destinationConnectionId;
      if (pipelineVersionId) {
        const [ver] = await tx
          .select({ definitionJson: pipelineVersions.definitionJson })
          .from(pipelineVersions)
          .where(eq(pipelineVersions.id, pipelineVersionId))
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

      const [source, destination] = await Promise.all([
        sourceConnectionId
          ? buildConnectionCredentialEnvelope({
              connectionId: sourceConnectionId,
              tenantId,
              purpose: 'execution',
              subject: code,
              ttlSeconds: boundedTtl,
            })
          : Promise.resolve({ envelope: null, connectionMeta: null }),
        destinationConnectionId
          ? buildConnectionCredentialEnvelope({
              connectionId: destinationConnectionId,
              tenantId,
              purpose: 'execution',
              subject: code,
              ttlSeconds: boundedTtl,
            })
          : Promise.resolve({ envelope: null, connectionMeta: null }),
      ]);

      return NextResponse.json(
        {
          executionCode: code,
          tenantId,
          ttlSeconds: boundedTtl,
          leaseGeneration: storedLeaseGeneration,
          sourceEnvelope: source.envelope,
          destinationEnvelope: destination.envelope,
        },
        {
          status: 200,
          headers: { 'cache-control': 'no-store' },
        },
      );
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
