/**
 * Authorization & tenant-scoping contract for Phase 1C / Phase 1E.
 *
 * Security invariant: Every non-platform_admin read and write operation
 * MUST verify explicit `tenant_users` membership before touching tenant data.
 */
export type UserRole =
  | 'platform_admin'
  | 'tenant_admin'
  | 'data_engineer'
  | 'operator'
  | 'data_analyst'
  | 'data_steward'
  | 'auditor';

export type PermissionAction =
  | 'tenant:read'
  | 'tenant:write'
  | 'user:read'
  | 'user:manage'
  | 'connection:read'
  | 'connection:write'
  | 'connection:test'
  | 'pipeline:read'
  | 'pipeline:write'
  | 'pipeline:publish'
  | 'execution:read'
  | 'execution:trigger'
  | 'execution:cancel'
  | 'quality:read'
  | 'quality:write'
  | 'monitoring:read'
  | 'settings:read'
  | 'settings:write';

export interface ActorContext {
  userId: number;
  uid: string;
  email: string;
  globalRole: UserRole;
  /** Tenant IDs verified against `tenant_users` in PostgreSQL. */
  memberTenantIds: readonly number[];
}

export interface AuthorizationPort {
  resolveActorFromRequest(request: Request): Promise<ActorContext | null>;
  assertPermission(actor: ActorContext, action: PermissionAction, tenantId?: number): void;
}
