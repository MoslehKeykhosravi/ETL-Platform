import { desc, eq, inArray, sql } from 'drizzle-orm';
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

  // First user created on a fresh platform database receives `platform_admin`;
  // subsequent sign-ins default to least-privilege `data_analyst` until assigned.
  const countRows = await db.select({ count: sql<number>`count(*)::int` }).from(users);
  const totalUsers = countRows[0]?.count ?? 0;
  const initialRole: UserRole = totalUsers === 0 ? 'platform_admin' : 'data_analyst';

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
