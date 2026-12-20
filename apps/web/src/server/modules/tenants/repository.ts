import { desc, eq, inArray } from 'drizzle-orm';
import { getDb, tenants, tenantUsers } from '@/server/database';
import type { TenantScopeFilter } from '@/server/modules/users/repository';
import { NotFoundError } from '@/server/security/rbac';

export async function listTenantsScoped(scope: TenantScopeFilter) {
  const db = getDb();
  if (scope.mode === 'all') {
    return db.select().from(tenants).orderBy(desc(tenants.createdAt));
  }
  if (scope.tenantIds.length === 0) {
    return [];
  }
  return db
    .select()
    .from(tenants)
    .where(inArray(tenants.id, [...scope.tenantIds]))
    .orderBy(desc(tenants.createdAt));
}

export async function getTenantById(id: number) {
  const db = getDb();
  const [row] = await db.select().from(tenants).where(eq(tenants.id, id)).limit(1);
  return row ?? null;
}

export async function createTenantRecord(
  input: {
    code: string;
    name: string;
    industry: string;
    timezone: string;
    language: 'en' | 'fa';
    storageQuotaGb: number;
    maxConcurrentPipelines: number;
    retentionDays: number;
    environment: 'development' | 'test' | 'staging' | 'production';
  },
  creatorUserId: number,
) {
  const db = getDb();
  const [created] = await db
    .insert(tenants)
    .values({
      ...input,
      code: input.code.toUpperCase(),
      status: 'active',
    })
    .returning();

  if (!created) {
    throw new Error('Failed to create tenant record.');
  }

  // Ensure creator immediately has explicit membership in the created tenant.
  await db
    .insert(tenantUsers)
    .values({
      tenantId: created.id,
      userId: creatorUserId,
      role: 'tenant_admin',
    })
    .onConflictDoNothing();

  return created;
}

export async function updateTenantStatusRecord(
  id: number,
  status: 'active' | 'inactive' | 'suspended',
) {
  const db = getDb();
  const [updated] = await db
    .update(tenants)
    .set({ status, updatedAt: new Date() })
    .where(eq(tenants.id, id))
    .returning();

  if (!updated) {
    throw new NotFoundError(`Tenant #${id} not found.`);
  }
  return updated;
}

export async function updateTenantRecord(
  id: number,
  patch: {
    name?: string;
    industry?: string;
    timezone?: string;
    language?: 'en' | 'fa';
    storageQuotaGb?: number;
    maxConcurrentPipelines?: number;
    retentionDays?: number;
    environment?: 'development' | 'test' | 'staging' | 'production';
  },
) {
  const db = getDb();
  const [updated] = await db
    .update(tenants)
    .set({
      ...patch,
      updatedAt: new Date(),
    })
    .where(eq(tenants.id, id))
    .returning();

  if (!updated) {
    throw new NotFoundError(`Tenant #${id} not found.`);
  }
  return updated;
}
