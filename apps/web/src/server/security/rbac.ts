import type { PermissionAction, UserRole } from './auth-boundary';

/**
 * Canonical 7-tier RBAC permission matrix aligned with the legacy Control Plane.
 * Pure & framework-agnostic so unit tests can verify every role/action boundary.
 */
const ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly PermissionAction[]>> = {
  platform_admin: [
    'tenant:read',
    'tenant:write',
    'user:read',
    'user:manage',
    'connection:read',
    'connection:write',
    'connection:test',
    'pipeline:read',
    'pipeline:write',
    'pipeline:publish',
    'execution:read',
    'execution:trigger',
    'execution:cancel',
    'quality:read',
    'quality:write',
    'monitoring:read',
    'settings:read',
    'settings:write',
  ],
  tenant_admin: [
    'tenant:read',
    'user:read',
    'user:manage',
    'connection:read',
    'connection:write',
    'connection:test',
    'pipeline:read',
    'pipeline:write',
    'pipeline:publish',
    'execution:read',
    'execution:trigger',
    'execution:cancel',
    'quality:read',
    'quality:write',
    'monitoring:read',
    'settings:read',
  ],
  data_engineer: [
    'tenant:read',
    'connection:read',
    'connection:write',
    'connection:test',
    'pipeline:read',
    'pipeline:write',
    'pipeline:publish',
    'execution:read',
    'execution:trigger',
    'execution:cancel',
    'quality:read',
    'quality:write',
    'monitoring:read',
  ],
  operator: [
    'tenant:read',
    'connection:read',
    'connection:test',
    'pipeline:read',
    'execution:read',
    'execution:trigger',
    'execution:cancel',
    'monitoring:read',
  ],
  data_analyst: [
    'tenant:read',
    'connection:read',
    'pipeline:read',
    'execution:read',
    'quality:read',
    'monitoring:read',
  ],
  data_steward: [
    'tenant:read',
    'connection:read',
    'pipeline:read',
    'execution:read',
    'quality:read',
    'quality:write',
    'monitoring:read',
  ],
  auditor: [
    'tenant:read',
    'user:read',
    'connection:read',
    'pipeline:read',
    'execution:read',
    'quality:read',
    'monitoring:read',
    'settings:read',
  ],
};

export const VALID_ROLES: readonly UserRole[] = [
  'platform_admin',
  'tenant_admin',
  'data_engineer',
  'operator',
  'data_analyst',
  'data_steward',
  'auditor',
];

export function hasPermission(role: UserRole, action: PermissionAction): boolean {
  return ROLE_PERMISSIONS[role]?.includes(action) ?? false;
}

export function canAccessTenant(
  role: UserRole,
  memberTenantIds: readonly number[],
  requestedTenantId: number,
): boolean {
  if (role === 'platform_admin') {
    return true;
  }
  return memberTenantIds.includes(requestedTenantId);
}

/**
 * Resolves the effective tenant ID filter for read endpoints.
 * - For `platform_admin`: returns `requestedTenantId` (or `null` meaning all tenants).
 * - For non-`platform_admin`:
 *   - If `requestedTenantId` is supplied, verifies explicit membership in `memberTenantIds`
 *     and throws `ForbiddenError` if unauthorized.
 *   - Otherwise returns the user's assigned `memberTenantIds` array (empty means no rows).
 */
export function resolveScopedTenantFilter(params: {
  role: UserRole;
  memberTenantIds: readonly number[];
  requestedTenantId?: number;
}): { mode: 'all' } | { mode: 'ids'; tenantIds: readonly number[] } {
  const { role, memberTenantIds, requestedTenantId } = params;

  if (requestedTenantId !== undefined) {
    if (!canAccessTenant(role, memberTenantIds, requestedTenantId)) {
      throw new ForbiddenError(`Access denied for tenant #${requestedTenantId}.`);
    }
    return { mode: 'ids', tenantIds: [requestedTenantId] };
  }

  if (role === 'platform_admin') {
    return { mode: 'all' };
  }

  return { mode: 'ids', tenantIds: memberTenantIds };
}

/**
 * Ensures a verified identity maps to an active platform account.
 * Disabled, inactive, or suspended users must be denied even with a valid external token.
 */
export function assertUserAccountActive(status: string | null | undefined): void {
  const normalized = (status ?? '').trim().toLowerCase();
  if (normalized !== 'active') {
    throw new ForbiddenError(
      'Forbidden: Your account is inactive or suspended. Contact an administrator.',
    );
  }
}

/**
 * Prevents privilege escalation and unauthorized cross-tenant role modifications:
 * - Users cannot change their own role.
 * - Only `platform_admin` may assign `platform_admin` or modify an existing `platform_admin`.
 * - Non-`platform_admin` managers (`tenant_admin`) may only modify users sharing at least one tenant.
 */
export function assertRoleChangeAuthorized(params: {
  actorRole: UserRole;
  actorUserId: number;
  actorMemberTenantIds: readonly number[];
  targetUserId: number;
  targetCurrentRole: UserRole;
  targetMemberTenantIds: readonly number[];
  nextRole: UserRole;
}): void {
  if (params.actorUserId === params.targetUserId) {
    throw new ForbiddenError('Forbidden: Users cannot modify their own role.');
  }
  if (params.actorRole !== 'platform_admin') {
    if (params.nextRole === 'platform_admin') {
      throw new ForbiddenError(
        'Forbidden: Only platform administrators can grant the platform_admin role.',
      );
    }
    if (params.targetCurrentRole === 'platform_admin') {
      throw new ForbiddenError(
        'Forbidden: Only platform administrators can modify a platform_admin account.',
      );
    }
    const sharesTenant = params.targetMemberTenantIds.some((tid) =>
      params.actorMemberTenantIds.includes(tid),
    );
    if (!sharesTenant) {
      throw new ForbiddenError(
        'Forbidden: You can only manage roles for users belonging to your authorized tenants.',
      );
    }
  }
}

export class HttpDomainError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = this.constructor.name;
  }
}

export class UnauthorizedError extends HttpDomainError {
  constructor(message = 'Unauthorized: Missing or invalid bearer token.') {
    super(401, 'UNAUTHORIZED', message);
  }
}

export class ForbiddenError extends HttpDomainError {
  constructor(message = 'Forbidden: Insufficient permissions.') {
    super(403, 'FORBIDDEN', message);
  }
}

export class BadRequestError extends HttpDomainError {
  constructor(message: string) {
    super(400, 'BAD_REQUEST', message);
  }
}

export class NotFoundError extends HttpDomainError {
  constructor(message: string) {
    super(404, 'NOT_FOUND', message);
  }
}

export class ConflictError extends HttpDomainError {
  constructor(message: string) {
    super(409, 'CONFLICT', message);
  }
}

export class ConfigurationError extends HttpDomainError {
  constructor(message: string) {
    super(503, 'CONFIGURATION_ERROR', message);
  }
}

export class RateLimitExceededError extends HttpDomainError {
  readonly headers: Record<string, string>;

  constructor(message: string, headers: Record<string, string>) {
    super(429, 'RATE_LIMIT_EXCEEDED', message);
    this.headers = headers;
  }
}
