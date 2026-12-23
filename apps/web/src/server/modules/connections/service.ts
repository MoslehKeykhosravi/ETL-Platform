import { createConnectionSchema } from '@legacy/shared/lib/validation';
import type { ActorContext } from '@/server/security/auth-boundary';
import { assertPermission, assertTenantScope } from '@/server/security/auth-service';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import {
  createConnectionRecord,
  deleteConnectionScoped,
  listConnectionsScoped,
} from './repository';

export async function listConnectionsForActor(actor: ActorContext, requestedTenantId?: number) {
  assertPermission(actor, 'connection:read');
  const scope = assertTenantScope(actor, requestedTenantId);
  return listConnectionsScoped(scope);
}

export async function createConnectionForActor(actor: ActorContext, payload: unknown) {
  assertPermission(actor, 'connection:write');
  const input = createConnectionSchema.parse(payload);
  assertTenantScope(actor, input.tenantId);

  const derivedCode = (
    input.code?.trim() ||
    `${input.type}_${input.name}`.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') ||
    `CONN_${Date.now()}`
  )
    .toUpperCase()
    .slice(0, 48);

  const created = await createConnectionRecord({ ...input, code: derivedCode });
  await writeAuditLog({
    tenantId: created.tenantId,
    actorEmail: actor.email,
    action: 'connection.created',
    resourceType: 'connection',
    resourceId: String(created.id),
    summary: `Registered ${created.type} connection ${created.code} (${created.host}:${created.port}).`,
  });

  return created;
}

export async function deleteConnectionForActor(actor: ActorContext, connectionId: number) {
  assertPermission(actor, 'connection:write');
  const scope = assertTenantScope(actor);
  const deleted = await deleteConnectionScoped(connectionId, scope);

  await writeAuditLog({
    tenantId: deleted.tenantId,
    actorEmail: actor.email,
    action: 'connection.deleted',
    resourceType: 'connection',
    resourceId: String(deleted.id),
    summary: `Deleted connection ${deleted.code}.`,
  });

  return deleted;
}
