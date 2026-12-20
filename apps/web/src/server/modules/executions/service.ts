import { workerHeartbeatSchema } from '@legacy/shared/lib/validation';
import type { ActorContext } from '@/server/security/auth-boundary';
import { assertPermission, assertTenantScope } from '@/server/security/auth-service';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import {
  cancelExecutionRecord,
  listExecutionsScoped,
  listWorkersRegistry,
  queueExecutionRecord,
  retryExecutionRecord,
  upsertWorkerHeartbeatRecord,
} from './repository';

export async function listExecutionsForActor(
  actor: ActorContext,
  options?: { tenantId?: number; limit?: number },
) {
  assertPermission(actor, 'execution:read');
  const scope = assertTenantScope(actor, options?.tenantId);
  return listExecutionsScoped(scope, options?.limit);
}

export async function triggerExecutionForActor(actor: ActorContext, pipelineId: number) {
  assertPermission(actor, 'execution:trigger');
  const scope = assertTenantScope(actor);

  const result = await queueExecutionRecord({
    pipelineId,
    scope,
    triggerType: 'manual',
    triggerUser: actor.email,
  });

  if (result.execution) {
    await writeAuditLog({
      tenantId: result.execution.tenantId,
      actorEmail: actor.email,
      action: 'execution.queued',
      resourceType: 'pipeline_execution',
      resourceId: String(result.execution.id),
      summary: `Queued execution ${result.execution.executionCode} (${result.workerDispatch}).`,
    });
  }

  return result;
}

export async function cancelExecutionForActor(
  actor: ActorContext,
  executionId: number,
  reason?: string,
) {
  assertPermission(actor, 'execution:cancel');
  const scope = assertTenantScope(actor);
  const cancelled = await cancelExecutionRecord({
    executionId,
    scope,
    actorEmail: actor.email,
    reason,
  });

  await writeAuditLog({
    tenantId: cancelled.tenantId,
    actorEmail: actor.email,
    action: 'execution.cancelled',
    resourceType: 'pipeline_execution',
    resourceId: String(cancelled.id),
    summary: `Cancelled execution ${cancelled.executionCode}.`,
  });

  return cancelled;
}

export async function retryExecutionForActor(actor: ActorContext, executionId: number) {
  assertPermission(actor, 'execution:trigger');
  const scope = assertTenantScope(actor);
  const result = await retryExecutionRecord({
    executionId,
    scope,
    triggerUser: actor.email,
  });

  if (result.execution) {
    await writeAuditLog({
      tenantId: result.execution.tenantId,
      actorEmail: actor.email,
      action: 'execution.retried',
      resourceType: 'pipeline_execution',
      resourceId: String(result.execution.id),
      summary: `Retried execution #${result.previousExecutionId} as ${result.execution.executionCode} (${result.workerDispatch}).`,
    });
  }

  return result;
}

export async function listWorkersForActor(actor: ActorContext) {
  assertPermission(actor, 'monitoring:read');
  return listWorkersRegistry();
}

export async function recordWorkerHeartbeat(payload: unknown, updatedBy: string) {
  const input = workerHeartbeatSchema.parse(payload);
  return upsertWorkerHeartbeatRecord(input, updatedBy);
}
