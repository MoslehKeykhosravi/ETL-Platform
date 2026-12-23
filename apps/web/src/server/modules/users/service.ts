import type { ActorContext, UserRole } from '@/server/security/auth-boundary';
import { assertPermission, assertTenantScope } from '@/server/security/auth-service';
import {
  BadRequestError,
  NotFoundError,
  VALID_ROLES,
  assertRoleChangeAuthorized,
} from '@/server/security/rbac';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { getUserByIdWithTenants, listUsersScoped, updateUserRoleById } from './repository';

export async function listUsersForActor(actor: ActorContext) {
  assertPermission(actor, 'user:read');
  const scope = assertTenantScope(actor);
  return listUsersScoped(scope, actor.userId);
}

export async function changeUserRoleForActor(
  actor: ActorContext,
  targetUserId: number,
  rawRole: unknown,
) {
  assertPermission(actor, 'user:manage');

  if (typeof rawRole !== 'string' || !VALID_ROLES.includes(rawRole as UserRole)) {
    throw new BadRequestError(`Invalid role. Expected one of: ${VALID_ROLES.join(', ')}.`);
  }

  const target = await getUserByIdWithTenants(targetUserId);
  if (!target) {
    throw new NotFoundError(`User #${targetUserId} not found.`);
  }

  assertRoleChangeAuthorized({
    actorRole: actor.globalRole,
    actorUserId: actor.userId,
    actorMemberTenantIds: actor.memberTenantIds,
    targetUserId: target.id,
    targetCurrentRole: target.role as UserRole,
    targetMemberTenantIds: target.tenantIds,
    nextRole: rawRole as UserRole,
  });

  const updated = await updateUserRoleById(targetUserId, rawRole as UserRole);
  await writeAuditLog({
    actorEmail: actor.email,
    action: 'user.role_updated',
    resourceType: 'user',
    resourceId: String(updated.id),
    summary: `Updated role for ${updated.email} to ${updated.role}.`,
  });

  return updated;
}
