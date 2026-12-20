import { and, desc, eq, inArray } from 'drizzle-orm';
import { getDb, pipelines, pipelineVersions } from '@/server/database';
import type { TenantScopeFilter } from '@/server/modules/users/repository';
import { NotFoundError } from '@/server/security/rbac';

export async function listPipelinesScoped(scope: TenantScopeFilter) {
  const db = getDb();
  if (scope.mode === 'all') {
    return db.select().from(pipelines).orderBy(desc(pipelines.updatedAt));
  }
  if (scope.tenantIds.length === 0) {
    return [];
  }
  return db
    .select()
    .from(pipelines)
    .where(inArray(pipelines.tenantId, [...scope.tenantIds]))
    .orderBy(desc(pipelines.updatedAt));
}

export async function getPipelineByIdScoped(id: number, scope: TenantScopeFilter) {
  const db = getDb();
  if (scope.mode === 'ids' && scope.tenantIds.length === 0) {
    return null;
  }
  const whereClause =
    scope.mode === 'all'
      ? eq(pipelines.id, id)
      : and(eq(pipelines.id, id), inArray(pipelines.tenantId, [...scope.tenantIds]));

  const [row] = await db.select().from(pipelines).where(whereClause).limit(1);
  return row ?? null;
}

export async function createPipelineRecord(input: {
  tenantId: number;
  code: string;
  name: string;
  description: string;
  pipelineType: string;
  environment: string;
  owner: string;
  tags: string[];
  sourceConnectionId?: number | null;
  sourceTable: string;
  destinationConnectionId?: number | null;
  destinationTable: string;
  extractionStrategy: string;
  watermarkColumn?: string | null;
  primaryKeyColumn?: string | null;
  loadStrategy: string;
  batchSize: number;
  parallelism: number;
  scheduleCron?: string | null;
}) {
  const db = getDb();
  const [created] = await db
    .insert(pipelines)
    .values({
      ...input,
      code: input.code.toUpperCase(),
      sourceConnectionId: input.sourceConnectionId ?? null,
      destinationConnectionId: input.destinationConnectionId ?? null,
      watermarkColumn: input.watermarkColumn ?? null,
      primaryKeyColumn: input.primaryKeyColumn ?? null,
      scheduleCron: input.scheduleCron ?? null,
      status: 'draft',
      currentVersion: 1,
    })
    .returning();

  if (!created) {
    throw new Error('Failed to create pipeline.');
  }

  await db.insert(pipelineVersions).values({
    pipelineId: created.id,
    tenantId: created.tenantId,
    versionNumber: 1,
    lifecycleState: 'draft',
    changeSummary: 'Initial pipeline draft',
    definitionJson: {
      sourceTable: created.sourceTable,
      destinationTable: created.destinationTable,
      extractionStrategy: created.extractionStrategy,
      watermarkColumn: created.watermarkColumn,
      primaryKeyColumn: created.primaryKeyColumn,
      loadStrategy: created.loadStrategy,
      batchSize: created.batchSize,
      parallelism: created.parallelism,
      scheduleCron: created.scheduleCron,
    },
  });

  return created;
}

export async function publishPipelineVersionRecord(params: {
  pipelineId: number;
  scope: TenantScopeFilter;
  actorEmail: string;
  changeSummary: string;
}) {
  const db = getDb();
  const pipeline = await getPipelineByIdScoped(params.pipelineId, params.scope);
  if (!pipeline) {
    throw new NotFoundError(`Pipeline #${params.pipelineId} not found.`);
  }

  const nextVersion = pipeline.currentVersion + 1;
  const [version] = await db
    .insert(pipelineVersions)
    .values({
      pipelineId: pipeline.id,
      tenantId: pipeline.tenantId,
      versionNumber: nextVersion,
      lifecycleState: 'published',
      changeSummary: params.changeSummary,
      publishedBy: params.actorEmail,
      publishedAt: new Date(),
      definitionJson: {
        sourceTable: pipeline.sourceTable,
        destinationTable: pipeline.destinationTable,
        extractionStrategy: pipeline.extractionStrategy,
        watermarkColumn: pipeline.watermarkColumn,
        primaryKeyColumn: pipeline.primaryKeyColumn,
        loadStrategy: pipeline.loadStrategy,
        batchSize: pipeline.batchSize,
        parallelism: pipeline.parallelism,
        scheduleCron: pipeline.scheduleCron,
      },
    })
    .returning();

  const [updatedPipeline] = await db
    .update(pipelines)
    .set({
      currentVersion: nextVersion,
      status: pipeline.scheduleCron ? 'scheduled' : 'published',
      updatedAt: new Date(),
    })
    .where(eq(pipelines.id, pipeline.id))
    .returning();

  return { pipeline: updatedPipeline ?? pipeline, version };
}

export async function listPipelineVersionsScoped(scope: TenantScopeFilter, pipelineId?: number) {
  const db = getDb();
  if (scope.mode === 'ids' && scope.tenantIds.length === 0) {
    return [];
  }

  const conditions = [];
  if (scope.mode === 'ids') {
    conditions.push(inArray(pipelineVersions.tenantId, [...scope.tenantIds]));
  }
  if (pipelineId !== undefined) {
    conditions.push(eq(pipelineVersions.pipelineId, pipelineId));
  }

  return db
    .select()
    .from(pipelineVersions)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(pipelineVersions.createdAt))
    .limit(200);
}

export async function rollbackPipelineVersionRecord(params: {
  pipelineId: number;
  scope: TenantScopeFilter;
  sourceVersionNumber: number;
  actorEmail: string;
  changeSummary: string;
}) {
  const db = getDb();
  const pipeline = await getPipelineByIdScoped(params.pipelineId, params.scope);
  if (!pipeline) {
    throw new NotFoundError(`Pipeline #${params.pipelineId} not found.`);
  }

  const [sourceVersion] = await db
    .select()
    .from(pipelineVersions)
    .where(
      and(
        eq(pipelineVersions.pipelineId, pipeline.id),
        eq(pipelineVersions.versionNumber, params.sourceVersionNumber),
      ),
    )
    .limit(1);

  if (!sourceVersion) {
    throw new NotFoundError(
      `Version v${params.sourceVersionNumber} not found for pipeline #${pipeline.id}.`,
    );
  }

  const def = sourceVersion.definitionJson ?? {};
  const nextVersion = pipeline.currentVersion + 1;

  const [createdVersion] = await db
    .insert(pipelineVersions)
    .values({
      pipelineId: pipeline.id,
      tenantId: pipeline.tenantId,
      versionNumber: nextVersion,
      lifecycleState: 'published',
      changeSummary: params.changeSummary,
      publishedBy: params.actorEmail,
      publishedAt: new Date(),
      definitionJson: def,
    })
    .returning();

  const [updatedPipeline] = await db
    .update(pipelines)
    .set({
      sourceTable: typeof def['sourceTable'] === 'string' ? def['sourceTable'] : pipeline.sourceTable,
      destinationTable:
        typeof def['destinationTable'] === 'string' ? def['destinationTable'] : pipeline.destinationTable,
      extractionStrategy:
        typeof def['extractionStrategy'] === 'string'
          ? def['extractionStrategy']
          : pipeline.extractionStrategy,
      watermarkColumn:
        def['watermarkColumn'] === null || typeof def['watermarkColumn'] === 'string'
          ? (def['watermarkColumn'] as string | null)
          : pipeline.watermarkColumn,
      primaryKeyColumn:
        def['primaryKeyColumn'] === null || typeof def['primaryKeyColumn'] === 'string'
          ? (def['primaryKeyColumn'] as string | null)
          : pipeline.primaryKeyColumn,
      loadStrategy:
        typeof def['loadStrategy'] === 'string' ? def['loadStrategy'] : pipeline.loadStrategy,
      batchSize: typeof def['batchSize'] === 'number' ? def['batchSize'] : pipeline.batchSize,
      parallelism: typeof def['parallelism'] === 'number' ? def['parallelism'] : pipeline.parallelism,
      scheduleCron:
        def['scheduleCron'] === null || typeof def['scheduleCron'] === 'string'
          ? (def['scheduleCron'] as string | null)
          : pipeline.scheduleCron,
      currentVersion: nextVersion,
      updatedAt: new Date(),
    })
    .where(eq(pipelines.id, pipeline.id))
    .returning();

  return { pipeline: updatedPipeline ?? pipeline, version: createdVersion };
}

export async function promotePipelineEnvironmentScoped(params: {
  pipelineId: number;
  scope: TenantScopeFilter;
  toEnvironment: 'development' | 'test' | 'staging' | 'production';
}) {
  const db = getDb();
  const pipeline = await getPipelineByIdScoped(params.pipelineId, params.scope);
  if (!pipeline) {
    return null;
  }
  const [updated] = await db
    .update(pipelines)
    .set({
      environment: params.toEnvironment,
      updatedAt: new Date(),
    })
    .where(eq(pipelines.id, pipeline.id))
    .returning();
  return updated ?? pipeline;
}

