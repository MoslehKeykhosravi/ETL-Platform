import { and, desc, eq, inArray } from 'drizzle-orm';
import { getDb, metadataAssets, qualityRules, schemaChanges } from '@/server/database';
import type { TenantScopeFilter } from '@/server/modules/users/repository';
import { NotFoundError } from '@/server/security/rbac';

export async function listQualityRulesScoped(scope: TenantScopeFilter) {
  const db = getDb();
  if (scope.mode === 'all') {
    return db.select().from(qualityRules).orderBy(desc(qualityRules.createdAt));
  }
  if (scope.tenantIds.length === 0) {
    return [];
  }
  return db
    .select()
    .from(qualityRules)
    .where(inArray(qualityRules.tenantId, [...scope.tenantIds]))
    .orderBy(desc(qualityRules.createdAt));
}

export async function createQualityRuleRecord(input: {
  tenantId: number;
  pipelineId?: number | null;
  name: string;
  dimension: string;
  ruleType: string;
  targetTable: string;
  targetColumn?: string | null;
  expression: string;
  failureAction: string;
}) {
  const db = getDb();
  const [created] = await db
    .insert(qualityRules)
    .values({
      ...input,
      pipelineId: input.pipelineId ?? null,
      targetColumn: input.targetColumn ?? null,
      enabled: true,
      lastStatus: 'pending',
    })
    .returning();

  if (!created) {
    throw new Error('Failed to create quality rule.');
  }
  return created;
}

export async function listMetadataAssetsScoped(scope: TenantScopeFilter) {
  const db = getDb();
  if (scope.mode === 'all') {
    return db.select().from(metadataAssets).orderBy(desc(metadataAssets.lastSyncedAt));
  }
  if (scope.tenantIds.length === 0) {
    return [];
  }
  return db
    .select()
    .from(metadataAssets)
    .where(inArray(metadataAssets.tenantId, [...scope.tenantIds]))
    .orderBy(desc(metadataAssets.lastSyncedAt));
}

export async function listSchemaChangesScoped(scope: TenantScopeFilter) {
  const db = getDb();
  if (scope.mode === 'all') {
    return db.select().from(schemaChanges).orderBy(desc(schemaChanges.detectedAt)).limit(200);
  }
  if (scope.tenantIds.length === 0) {
    return [];
  }
  return db
    .select()
    .from(schemaChanges)
    .where(inArray(schemaChanges.tenantId, [...scope.tenantIds]))
    .orderBy(desc(schemaChanges.detectedAt))
    .limit(200);
}

export async function resolveSchemaChangeScoped(
  id: number,
  resolutionStatus: 'open' | 'approved' | 'blocked',
  scope: TenantScopeFilter,
) {
  const db = getDb();
  if (scope.mode === 'ids' && scope.tenantIds.length === 0) {
    throw new NotFoundError(`Schema change #${id} not found.`);
  }

  const whereClause =
    scope.mode === 'all'
      ? eq(schemaChanges.id, id)
      : and(eq(schemaChanges.id, id), inArray(schemaChanges.tenantId, [...scope.tenantIds]));

  const [updated] = await db
    .update(schemaChanges)
    .set({ resolutionStatus })
    .where(whereClause)
    .returning();

  if (!updated) {
    throw new NotFoundError(`Schema change #${id} not found.`);
  }
  return updated;
}
