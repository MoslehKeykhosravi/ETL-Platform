import { desc, eq, inArray } from 'drizzle-orm';
import { getDb, tenantUsers, users } from '@/server/database';
import type { UserRole } from '@/server/security/auth-boundary';
import { NotFoundError } from '@/server/security/rbac';

export type TenantScopeFilter = { mode: 'all' } | { mode: 'ids'; tenantIds: readonly number[] };

export async function upsertUserFromVerifiedToken(params: {
  uid: string;
  email: string;
  displayName?: string;
}) {
  const db = getDb();
  const [existing] = await db.select().from(users).where(eq(users.uid, params.uid)).limit(1);

  if (existing) {
    if ((existing.status ?? '').toLowerCase() !== 'active') {
      return existing;
    }
    const [updated] = await db
      .update(users)
      .set({
        email: params.email,
        displayName: params.displayName ?? existing.displayName,
        lastLoginAt: new Date(),
      })
      .where(eq(users.id, existing.id))
      .returning();
    return updated ?? existing;
  }

  // All newly authenticated users default to least-privilege `data_analyst` with zero tenant memberships.
  // Initial `platform_admin` assignment must be performed explicitly via scripts/bootstrap-admin.ts.
  const initialRole: UserRole = 'data_analyst';

  const [created] = await db
    .insert(users)
    .values({
      uid: params.uid,
      email: params.email,
      displayName: params.displayName ?? params.email.split('@')[0] ?? 'User',
      role: initialRole,
      status: 'active',
      lastLoginAt: new Date(),
    })
    .returning();

  if (!created) {
    throw new Error('Failed to create user record.');
  }

  return created;
}

export async function listTenantIdsForUser(userId: number): Promise<number[]> {
  const db = getDb();
  const rows = await db
    .select({ tenantId: tenantUsers.tenantId })
    .from(tenantUsers)
    .where(eq(tenantUsers.userId, userId));
  return rows.map((row) => row.tenantId);
}

export async function listUsersScoped(scope: TenantScopeFilter, selfUserId: number) {
  const db = getDb();

  if (scope.mode === 'all') {
    return db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        status: users.status,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt));
  }

  if (scope.tenantIds.length === 0) {
    return db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        status: users.status,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.id, selfUserId));
  }

  const memberships = await db
    .select({ userId: tenantUsers.userId })
    .from(tenantUsers)
    .where(inArray(tenantUsers.tenantId, [...scope.tenantIds]));

  const allowedUserIds = Array.from(new Set([selfUserId, ...memberships.map((m) => m.userId)]));

  return db
    .select({
      id: users.id,
      uid: users.uid,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
      status: users.status,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(inArray(users.id, allowedUserIds))
    .orderBy(desc(users.createdAt));
}

export async function updateUserRoleById(userId: number, role: UserRole) {
  const db = getDb();
  const [updated] = await db
    .update(users)
    .set({ role })
    .where(eq(users.id, userId))
    .returning({
      id: users.id,
      uid: users.uid,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
      status: users.status,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
    });

  if (!updated) {
    throw new NotFoundError(`User #${userId} not found.`);
  }
  return updated;
}

export async function getUserByIdWithTenants(userId: number) {
  const db = getDb();
  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      role: users.role,
      status: users.status,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) {
    return null;
  }
  const tenantIds = await listTenantIdsForUser(user.id);
  return { ...user, tenantIds };
}
