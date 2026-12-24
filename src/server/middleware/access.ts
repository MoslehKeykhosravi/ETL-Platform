import type { Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { accessRoles, users } from '../../db/schema.ts';
import type { AuthRequest } from '../../middleware/auth.ts';
import { PERMISSIONS, platformPermissions, type PermissionAction } from '../domain/permissions.ts';
import { getUserTenantMemberships, sanitizeUserRow } from '../repositories/platform-repo.ts';
import type { TenantScopeFilter } from './tenant-scope.ts';

type Role = typeof accessRoles.$inferSelect;
type Membership = { tenantId: number; role: string };
const ALL_PERMISSION_IDS: string[] = PERMISSIONS.map(p => p.id);

// Never union permissions across tenants. A request needing two grants must
// have both in the same membership, including when no tenant was selected.
export function createAccess(role: string, memberships: Membership[], roles: Role[], selected?: number) {
  const catalog = new Map(roles.map(r => [r.id, r]));
  const platform = role === 'platform_admin';
  const grants = (id: string) => (id === 'platform_admin' ? ALL_PERMISSION_IDS : (catalog.get(id)?.permissions ?? []));
  const matches = (id: string, actions: PermissionAction[]) =>
    (id === 'platform_admin' && platform) ||
    (catalog.has(id) && actions.every(action => action === 'workspace:read' ||
      ((platform || !platformPermissions.has(action)) && grants(id).includes(action))));
  function scopeFor(...actions: PermissionAction[]): TenantScopeFilter | null {
    if (platform) return matches(role, actions) ? { mode: 'all' } : null;
    if (!memberships.length && selected === undefined && !actions.includes('user:manage') && matches(role, actions)) {
      return { mode: 'ids', tenantIds: [] };
    }
    const tenantIds = memberships
      .filter(m => (selected === undefined || m.tenantId === selected) && m.role !== 'platform_admin' && matches(m.role, actions))
      .map(m => m.tenantId);
    return tenantIds.length ? { mode: 'ids', tenantIds } : null;
  }
  function canGrant(id: string, tenantId?: number) {
    if (!catalog.has(id)) return false;
    if (platform) return id !== 'platform_admin' || tenantId === undefined;
    if (id === 'platform_admin') return false;
    const managed = memberships.filter(m => (selected === undefined || m.tenantId === selected) &&
      (tenantId === undefined || m.tenantId === tenantId) && matches(m.role, ['user:manage']));
    return managed.length > 0 && managed.every(m => grants(id).every(p => !platformPermissions.has(p) && grants(m.role).includes(p)));
  }
  return { scopeFor, canGrant, catalog };
}

export async function accessProfile(user: { id: number; role: string }) {
  const [memberships, roles] = await Promise.all([getUserTenantMemberships(user.id), db.select().from(accessRoles)]);
  const { catalog } = createAccess(user.role, memberships, roles);
  function describe(id: string, global: boolean) {
    const role = catalog.get(id);
    const effective = id === 'platform_admin' && global ? ALL_PERMISSION_IDS : (role?.permissions ?? []);
    return {
      roleName: role?.name ?? (id === 'platform_admin' ? 'Administrator' : undefined),
      permissions: effective.filter(p => global || !platformPermissions.has(p)),
    };
  }
  return {
    ...describe(user.role, user.role === 'platform_admin'),
    memberships: memberships.map(m => ({ ...m, ...describe(m.role, false) })),
  };
}

export async function authorize(req: AuthRequest, res: Response, ...actions: PermissionAction[]) {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  const [row] = await db.select().from(users).where(eq(users.uid, req.user.uid)).limit(1);
  if (!row || row.status !== 'active' || row.authProvider !== req.user.authProvider) {
    res.status(403).json({ error: 'This account is no longer available. Please sign in again.' });
    return null;
  }
  const user = sanitizeUserRow(row);
  const [memberships, roles] = await Promise.all([getUserTenantMemberships(user.id), db.select().from(accessRoles)]);
  const selected = req.get('X-Meridian-Tenant');
  const selectedId = selected && /^\d+$/.test(selected) ? Number(selected) : undefined;
  const access = createAccess(user.role, memberships, roles, selectedId);
  const tenantScope = access.scopeFor(...actions);
  if (!tenantScope) {
    res.status(403).json({ error: `Permission required: ${actions.join(', ')}.` });
    return null;
  }
  return { user, role: user.role, tenantScope, ...access };
}

export type AuthorizedActor = NonNullable<Awaited<ReturnType<typeof authorize>>>;

// Account-wide changes also affect memberships outside the current tenant.
export async function mayManageUser(actor: AuthorizedActor, target: { id: number; role: string }) {
  if (actor.tenantScope.mode === 'all') return true;
  const allowed = actor.tenantScope.tenantIds;
  const memberships = await getUserTenantMemberships(target.id);
  return actor.canGrant(target.role) && memberships.length > 0 &&
    memberships.every(m => allowed.includes(m.tenantId) && actor.canGrant(m.role, m.tenantId));
}
