import crypto from 'node:crypto';
import { z } from 'zod';
import { dispatchQuarantineReprocessToWorker } from '@/server/infrastructure/worker-client';
import { buildConnectionCredentialEnvelope } from '@/server/modules/connections/credential-resolver';
import {
  getQuarantinedRecordScoped,
  recordQuarantineReprocessingAttempt,
} from '@/server/modules/enterprise/repository';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { getPipelineByIdScoped } from '@/server/modules/pipelines/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody, parsePositiveIntId } from '@/server/security/http';
import { BadRequestError, NotFoundError } from '@/server/security/rbac';

const reprocessSchema = z.object({
  strategy: z.enum(['insert', 'upsert_merge', 'blocked']).default('upsert_merge'),
  idempotencyKey: z.string().min(4).max(128).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'quality:write');
    const scope = assertTenantScope(actor);
    const { id } = await context.params;
    const recordId = parsePositiveIntId(id, 'quarantinedRecordId');
    const input = reprocessSchema.parse(await parseJsonBody(request));

    const record = await getQuarantinedRecordScoped(recordId, scope);
    if (!record) {
      throw new NotFoundError(`Quarantined record #${recordId} not found.`);
    }
    const payload = record.correctedPayload ?? null;
    if (!payload) {
      throw new BadRequestError('Save a validated correction payload before requesting reprocessing.');
    }

    const idempotencyKey =
      input.idempotencyKey ?? `reproc-${record.id}-${crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 12)}`;

    // Resolve pipeline's destination connection into a short-lived scoped envelope (never logged or persisted).
    let destinationCredentialEnvelope = null;
    const pipeline = await getPipelineByIdScoped(record.pipelineId, scope);
    if (pipeline?.destinationConnectionId) {
      try {
        const resolved = await buildConnectionCredentialEnvelope({
          connectionId: pipeline.destinationConnectionId,
          tenantId: record.tenantId,
          purpose: 'quarantine_reprocess',
          subject: `quarantine:${record.id}`,
          ttlSeconds: 120,
        });
        destinationCredentialEnvelope = resolved.envelope;
      } catch {
        destinationCredentialEnvelope = null;
      }
    }

    const workerOutcome = await dispatchQuarantineReprocessToWorker({
      quarantinedRecordId: record.id,
      tenantId: record.tenantId,
      pipelineId: record.pipelineId,
      destinationTable: record.destinationTable,
      businessKey: record.businessKey,
      strategy: input.strategy,
      idempotencyKey,
      correctedPayload: payload,
      destinationCredentialEnvelope,
    });

    // Only marks resolved/succeeded when worker confirms applied=true, verified=true, rowsAffected>=1.
    const saved = await recordQuarantineReprocessingAttempt({
      recordId: record.id,
      tenantId: record.tenantId,
      strategy: input.strategy,
      idempotencyKey,
      status: workerOutcome.status,
      applied: workerOutcome.applied,
      verified: workerOutcome.verified,
      rowsAffected: workerOutcome.rowsAffected,
      message: workerOutcome.detail,
      actorEmail: actor.email,
    });

    await writeAuditLog({
      tenantId: record.tenantId,
      actorEmail: actor.email,
      action: 'quarantine.reprocess_requested',
      resourceType: 'quarantined_record',
      resourceId: String(record.id),
      summary: `Reprocessing status=${workerOutcome.status} (verified=${workerOutcome.verified}, rows=${workerOutcome.rowsAffected}) for quarantined record #${record.id}.`,
    });

    return jsonOk({
      workerStatus: workerOutcome.status,
      applied: workerOutcome.applied,
      verified: workerOutcome.verified,
      rowsAffected: workerOutcome.rowsAffected,
      detail: workerOutcome.detail,
      ...saved,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
