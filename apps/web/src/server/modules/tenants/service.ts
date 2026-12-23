import { createTenantSchema } from '@legacy/shared/lib/validation';
import type { ActorContext } from '@/server/security/auth-boundary';
import { assertPermission, assertTenantScope } from '@/server/security/auth-service';
import { BadRequestError } from '@/server/security/rbac';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import {
  createTenantRecord,
  listTenantsScoped,
  updateTenantRecord,
  updateTenantStatusRecord,
} from './repository';
import { updateTenantSchema } from './domain';

const ALLOWED_STATUSES = new Set(['active', 'inactive', 'suspended']);

export async function listTenantsForActor(actor: ActorContext) {
  assertPermission(actor, 'tenant:read');
  const scope = assertTenantScope(actor);
  return listTenantsScoped(scope);
}

export async function createTenantForActor(actor: ActorContext, payload: unknown) {
  assertPermission(actor, 'tenant:write');
  const input = createTenantSchema.parse(payload);
  const derivedCode = (
    input.code?.trim() ||
    input.name.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') ||
    `TEN_${Date.now()}`
  )
    .toUpperCase()
    .slice(0, 32);

  const created = await createTenantRecord(
    {
      code: derivedCode,
      name: input.name,
      industry: input.industry?.trim() || 'Enterprise',
      timezone: 'Asia/Tehran',
      language: 'en',
      storageQuotaGb: 0,
      maxConcurrentPipelines: 0,
      retentionDays: 0,
      environment: input.environment ?? 'production',
    },
    actor.userId,
  );

  await writeAuditLog({
    tenantId: created.id,
    actorEmail: actor.email,
    action: 'tenant.created',
    resourceType: 'tenant',
    resourceId: String(created.id),
    summary: `Created tenant ${created.code} (${created.name}).`,
  });

  return created;
}

export async function updateTenantForActor(
  actor: ActorContext,
  tenantId: number,
  payload: unknown,
) {
  assertPermission(actor, 'tenant:write');
  const input = updateTenantSchema.parse(payload);
  const updated = await updateTenantRecord(tenantId, input);

  await writeAuditLog({
    tenantId: updated.id,
    actorEmail: actor.email,
    action: 'tenant.updated',
    resourceType: 'tenant',
    resourceId: String(updated.id),
    summary: `Updated tenant ${updated.code} metadata and quotas.`,
  });

  return updated;
}

export async function updateTenantStatusForActor(
  actor: ActorContext,
  tenantId: number,
  rawStatus: unknown,
) {
  assertPermission(actor, 'tenant:write');
  if (typeof rawStatus !== 'string' || !ALLOWED_STATUSES.has(rawStatus)) {
    throw new BadRequestError('Invalid status. Expected active, inactive, or suspended.');
  }
  const status = rawStatus as 'active' | 'inactive' | 'suspended';
  const updated = await updateTenantStatusRecord(tenantId, status);

  await writeAuditLog({
    tenantId: updated.id,
    actorEmail: actor.email,
    action: 'tenant.status_updated',
    resourceType: 'tenant',
    resourceId: String(updated.id),
    summary: `Changed tenant ${updated.code} status to ${status}.`,
  });

  return updated;
}
