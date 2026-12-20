import {
  createQualityRuleSchema,
  updateDriftResolutionSchema,
} from '@legacy/shared/lib/validation';
import type { ActorContext } from '@/server/security/auth-boundary';
import { assertPermission, assertTenantScope } from '@/server/security/auth-service';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import {
  createQualityRuleRecord,
  listMetadataAssetsScoped,
  listQualityRulesScoped,
  listSchemaChangesScoped,
  resolveSchemaChangeScoped,
} from './repository';

export async function listQualityRulesForActor(actor: ActorContext, requestedTenantId?: number) {
  assertPermission(actor, 'quality:read');
  const scope = assertTenantScope(actor, requestedTenantId);
  return listQualityRulesScoped(scope);
}

export async function createQualityRuleForActor(actor: ActorContext, payload: unknown) {
  assertPermission(actor, 'quality:write');
  const input = createQualityRuleSchema.parse(payload);
  assertTenantScope(actor, input.tenantId);

  const created = await createQualityRuleRecord(input);
  await writeAuditLog({
    tenantId: created.tenantId,
    actorEmail: actor.email,
    action: 'quality_rule.created',
    resourceType: 'quality_rule',
    resourceId: String(created.id),
    summary: `Created ${created.dimension} rule "${created.name}" on ${created.targetTable}.`,
  });

  return created;
}

export async function listMetadataForActor(actor: ActorContext, requestedTenantId?: number) {
  assertPermission(actor, 'quality:read');
  const scope = assertTenantScope(actor, requestedTenantId);
  return listMetadataAssetsScoped(scope);
}

export async function listSchemaChangesForActor(actor: ActorContext, requestedTenantId?: number) {
  assertPermission(actor, 'quality:read');
  const scope = assertTenantScope(actor, requestedTenantId);
  return listSchemaChangesScoped(scope);
}

export async function resolveSchemaChangeForActor(
  actor: ActorContext,
  changeId: number,
  payload: unknown,
) {
  assertPermission(actor, 'quality:write');
  const scope = assertTenantScope(actor);
  const input = updateDriftResolutionSchema.parse(payload);
  const updated = await resolveSchemaChangeScoped(changeId, input.resolutionStatus, scope);

  await writeAuditLog({
    tenantId: updated.tenantId,
    actorEmail: actor.email,
    action: 'schema_change.resolved',
    resourceType: 'schema_change',
    resourceId: String(updated.id),
    summary: `Marked schema drift on ${updated.tableName} as ${updated.resolutionStatus}.`,
  });

  return updated;
}
