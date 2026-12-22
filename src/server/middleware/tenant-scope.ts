import { eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { db } from '../../db/index.ts';
import { tenantUsers } from '../../db/schema.ts';
import type { UserRole } from '../../shared/types/platform.ts';

/**
 * Mirrors apps/web/src/server/security/auth-boundary.ts tenant scope contract.
 * `platform_admin` receives global scope; all other roles are strictly restricted
 * to tenant IDs explicitly linked via `tenant_users`.
 */
export type TenantScopeFilter =
  | { mode: 'all' }
  | { mode: 'ids'; tenantIds: readonly number[] };

export async function resolveTenantScopeForUser(
  userId: number,
  role: UserRole,
): Promise<TenantScopeFilter> {
  if (role === 'platform_admin') {
    return { mode: 'all' };
  }
  const memberships = await db
    .select({ tenantId: tenantUsers.tenantId })
    .from(tenantUsers)
    .where(eq(tenantUsers.userId, userId));
  return {
    mode: 'ids',
    tenantIds: Array.from(new Set(memberships.map((m) => m.tenantId))),
  };
}

export function canAccessTenant(scope: TenantScopeFilter, tenantId: number | null | undefined): boolean {
  if (scope.mode === 'all') return true;
  if (!tenantId || !Number.isInteger(tenantId) || tenantId <= 0) return false;
  return scope.tenantIds.includes(tenantId);
}

export function resolveEffectiveTenantFilter(
  scope: TenantScopeFilter,
  requestedTenantId?: number,
): { allowed: boolean; filterTenantId?: number; scope: TenantScopeFilter } {
  if (requestedTenantId !== undefined) {
    if (!canAccessTenant(scope, requestedTenantId)) {
      return { allowed: false, scope };
    }
    return { allowed: true, filterTenantId: requestedTenantId, scope };
  }
  return { allowed: true, scope };
}

/**
 * Builds a Drizzle WHERE predicate enforcing tenant scope directly in SQL.
 * Users with zero tenant memberships match zero rows (`1 = 0`).
 */
export function buildTenantScopeCondition(
  column: PgColumn,
  scope: TenantScopeFilter,
  requestedTenantId?: number,
): SQL | undefined {
  if (requestedTenantId !== undefined) {
    return eq(column, requestedTenantId);
  }
  if (scope.mode === 'all') {
    return undefined;
  }
  if (scope.tenantIds.length === 0) {
    return sql`1 = 0`;
  }
  return inArray(column, [...scope.tenantIds]);
}
