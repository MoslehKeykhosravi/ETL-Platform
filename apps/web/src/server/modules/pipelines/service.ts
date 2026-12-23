import { createPipelineSchema, rollbackPipelineVersionSchema } from '@legacy/shared/lib/validation';
import type { ActorContext } from '@/server/security/auth-boundary';
import { assertPermission, assertTenantScope } from '@/server/security/auth-service';
import { BadRequestError } from '@/server/security/rbac';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { validatePipelineStrategyConfig } from './domain';
import {
  createPipelineRecord,
  listPipelinesScoped,
  listPipelineVersionsScoped,
  publishPipelineVersionRecord,
  rollbackPipelineVersionRecord,
} from './repository';

export async function listPipelinesForActor(actor: ActorContext, requestedTenantId?: number) {
  assertPermission(actor, 'pipeline:read');
  const scope = assertTenantScope(actor, requestedTenantId);
  return listPipelinesScoped(scope);
}

export async function createPipelineForActor(actor: ActorContext, payload: unknown) {
  assertPermission(actor, 'pipeline:write');
  const input = createPipelineSchema.parse(payload);
  assertTenantScope(actor, input.tenantId);

  const strategyCheck = validatePipelineStrategyConfig({
    extractionStrategy: input.extractionStrategy,
    watermarkColumn: input.watermarkColumn,
    primaryKeyColumn: input.primaryKeyColumn,
    loadStrategy: input.loadStrategy,
  });
  if (!strategyCheck.valid) {
    throw new BadRequestError(strategyCheck.errors.join(' '));
  }

  const derivedCode = (
    input.code?.trim() ||
    input.name.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') ||
    `PIPE_${Date.now()}`
  )
    .toUpperCase()
    .slice(0, 48);

  const created = await createPipelineRecord({ ...input, code: derivedCode });
  await writeAuditLog({
    tenantId: created.tenantId,
    actorEmail: actor.email,
    action: 'pipeline.created',
    resourceType: 'pipeline',
    resourceId: String(created.id),
    summary: `Created pipeline ${created.code} (v1 draft).`,
  });

  return created;
}

export async function publishPipelineForActor(
  actor: ActorContext,
  pipelineId: number,
  payload: unknown,
) {
  assertPermission(actor, 'pipeline:publish');
  const scope = assertTenantScope(actor);
  const rawSummary =
    typeof payload === 'object' && payload !== null && 'changeSummary' in payload
      ? (payload as { changeSummary?: unknown }).changeSummary
      : undefined;
  const changeSummary =
    typeof rawSummary === 'string' && rawSummary.trim().length > 0
      ? rawSummary.trim().slice(0, 240)
      : 'Published via Next.js Control Plane';

  const result = await publishPipelineVersionRecord({
    pipelineId,
    scope,
    actorEmail: actor.email,
    changeSummary,
  });

  await writeAuditLog({
    tenantId: result.pipeline.tenantId,
    actorEmail: actor.email,
    action: 'pipeline.published',
    resourceType: 'pipeline',
    resourceId: String(result.pipeline.id),
    summary: `Published ${result.pipeline.code} v${result.pipeline.currentVersion}.`,
  });

  return result;
}

export async function listPipelineVersionsForActor(actor: ActorContext, pipelineId?: number) {
  assertPermission(actor, 'pipeline:read');
  const scope = assertTenantScope(actor);
  return listPipelineVersionsScoped(scope, pipelineId);
}

export async function rollbackPipelineForActor(
  actor: ActorContext,
  pipelineId: number,
  payload: unknown,
) {
  assertPermission(actor, 'pipeline:publish');
  const scope = assertTenantScope(actor);
  const input = rollbackPipelineVersionSchema.parse(payload);

  const result = await rollbackPipelineVersionRecord({
    pipelineId,
    scope,
    sourceVersionNumber: input.sourceVersionNumber,
    actorEmail: actor.email,
    changeSummary:
      input.changeSummary ?? `Rollback from v${input.sourceVersionNumber}`,
  });

  await writeAuditLog({
    tenantId: result.pipeline.tenantId,
    actorEmail: actor.email,
    action: 'pipeline.rolled_back',
    resourceType: 'pipeline',
    resourceId: String(result.pipeline.id),
    summary: `Rolled back ${result.pipeline.code} to v${input.sourceVersionNumber} as v${result.pipeline.currentVersion}.`,
  });

  return result;
}
