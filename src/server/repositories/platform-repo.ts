import crypto from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  tenants,
  users,
  secretReferences,
  connections,
  connectionHealthHistory,
  metadataAssets,
  schemaChanges,
  pipelines,
  pipelineVersions,
  pipelineExecutions,
  qualityRules,
  applicationLogs,
  executionLogs,
  auditLogs,
  platformSettings,
} from '../../db/schema.ts';
import { decryptSecret, encryptSecret, generateSecretReferenceKey, type EncryptedEnvelope } from '../infrastructure/crypto.ts';
import {
  buildTenantScopeCondition,
  type TenantScopeFilter,
} from '../middleware/tenant-scope.ts';
import {
  classifyWorkerHealth,
  maskAlertTarget,
  type AlertChannelDTO,
  type AlertChannelType,
  type AlertEventType,
  type WorkerHeartbeatDTO,
} from '../../shared/lib/phase4-ops.ts';
import type {
  ContractColumnExpectation,
  ContractEnforcementMode,
  ContractEvaluationResult,
  DataContractDTO,
  DetectedSchemaDrift,
} from '../../shared/lib/phase5-governance.ts';
import {
  classifyCdcLag,
  maskGitToken,
  type CdcEngine,
  type CdcStreamDTO,
  type GitConfigDTO,
  type PromotionEnvironment,
  type PromotionRequestDTO,
  type PromotionStatus,
} from '../../shared/lib/phase6-release.ts';
import type { UserRole } from '../../shared/types/platform.ts';

function sanitizeDbError(context: string, error: unknown): Error {
  console.error(`[db:${context}]`, error instanceof Error ? error.message : error);
  return new Error(`Database operation failed (${context}). Please try again later.`, {
    cause: error,
  });
}

export async function upsertUserFromToken(params: {
  uid: string;
  email: string;
  displayName?: string;
}) {
  try {
    const existing = await db.select().from(users).where(eq(users.uid, params.uid)).limit(1);
    if (existing.length > 0) {
      const [updated] = await db
        .update(users)
        .set({
          email: params.email,
          displayName: params.displayName || existing[0].displayName,
          lastLoginAt: new Date(),
        })
        .where(eq(users.uid, params.uid))
        .returning();
      return updated;
    }

    // All newly authenticated users default to least-privilege role; initial platform_admin
    // must be granted explicitly via scripts/bootstrap-admin.ts.
    const assignedRole: UserRole = 'data_analyst';

    const [created] = await db
      .insert(users)
      .values({
        uid: params.uid,
        email: params.email,
        displayName: params.displayName ?? params.email.split('@')[0],
        role: assignedRole,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email: params.email, lastLoginAt: new Date() },
      })
      .returning();
    return created;
  } catch (error) {
    throw sanitizeDbError('upsertUserFromToken', error);
  }
}

export async function listTenants() {
  try {
    const rows = await db.select().from(tenants).orderBy(desc(tenants.createdAt));
    const connCounts = await db
      .select({ tenantId: connections.tenantId, count: sql<number>`count(*)::int` })
      .from(connections)
      .groupBy(connections.tenantId);
    const pipeCounts = await db
      .select({ tenantId: pipelines.tenantId, count: sql<number>`count(*)::int` })
      .from(pipelines)
      .groupBy(pipelines.tenantId);
    const connMap = new Map(connCounts.map((c) => [c.tenantId, c.count]));
    const pipeMap = new Map(pipeCounts.map((p) => [p.tenantId, p.count]));
    return rows.map((row) => ({
      ...row,
      connectionCount: connMap.get(row.id) ?? 0,
      pipelineCount: pipeMap.get(row.id) ?? 0,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  } catch (error) {
    throw sanitizeDbError('listTenants', error);
  }
}

export async function createTenant(input: {
  code: string;
  name: string;
  industry: string;
  timezone: string;
  language: string;
  storageQuotaGb: number;
  maxConcurrentPipelines: number;
  retentionDays: number;
  environment: string;
}) {
  try {
    const [created] = await db
      .insert(tenants)
      .values({
        code: input.code.toUpperCase(),
        name: input.name,
        industry: input.industry,
        timezone: input.timezone,
        language: input.language,
        storageQuotaGb: input.storageQuotaGb,
        maxConcurrentPipelines: input.maxConcurrentPipelines,
        retentionDays: input.retentionDays,
        environment: input.environment,
      })
      .returning();
    return {
      ...created,
      connectionCount: 0,
      pipelineCount: 0,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  } catch (error) {
    throw sanitizeDbError('createTenant', error);
  }
}

export async function toggleTenantStatus(id: number, status: 'active' | 'inactive' | 'suspended') {
  try {
    const [updated] = await db
      .update(tenants)
      .set({ status, updatedAt: new Date() })
      .where(eq(tenants.id, id))
      .returning();
    return updated ?? null;
  } catch (error) {
    throw sanitizeDbError('toggleTenantStatus', error);
  }
}

export async function listConnections(tenantId?: number, scope?: TenantScopeFilter) {
  try {
    const scopeClause = scope
      ? buildTenantScopeCondition(connections.tenantId, scope, tenantId)
      : tenantId
        ? eq(connections.tenantId, tenantId)
        : undefined;
    const tenantRows = await db.select({ id: tenants.id, name: tenants.name }).from(tenants);
    const tenantMap = new Map(tenantRows.map((t) => [t.id, t.name]));

    const pipeRows = await db
      .select({
        sourceConnectionId: pipelines.sourceConnectionId,
        destinationConnectionId: pipelines.destinationConnectionId,
      })
      .from(pipelines);
    const depCountMap = new Map<number, number>();
    for (const p of pipeRows) {
      if (p.sourceConnectionId) {
        depCountMap.set(p.sourceConnectionId, (depCountMap.get(p.sourceConnectionId) ?? 0) + 1);
      }
      if (p.destinationConnectionId && p.destinationConnectionId !== p.sourceConnectionId) {
        depCountMap.set(p.destinationConnectionId, (depCountMap.get(p.destinationConnectionId) ?? 0) + 1);
      }
    }

    const rows = await db
      .select()
      .from(connections)
      .where(scopeClause)
      .orderBy(desc(connections.createdAt));

    // Never expose secrets; return only metadata and hasSecret flag.
    return rows.map((row) => ({
      id: row.id,
      tenantId: row.tenantId,
      tenantName: tenantMap.get(row.tenantId) ?? undefined,
      code: row.code,
      name: row.name,
      type: row.type,
      role: row.role,
      host: row.host,
      port: row.port,
      databaseName: row.databaseName,
      defaultSchema: row.defaultSchema,
      description: row.description ?? '',
      extraParams: row.extraParams ?? {},
      authType: row.authType,
      username: row.username,
      hasSecret: Boolean(row.secretRefKey),
      secretRefKey: null,
      sslEnabled: row.sslEnabled,
      timeoutSeconds: row.timeoutSeconds,
      poolSize: row.poolSize,
      environment: row.environment,
      owner: row.owner,
      updatedBy: row.updatedBy ?? null,
      dependentPipelineCount: depCountMap.get(row.id) ?? 0,
      status: row.status,
      lastTestedAt: row.lastTestedAt ? row.lastTestedAt.toISOString() : null,
      lastTestMessage: row.lastTestMessage,
      latencyMs: row.latencyMs,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  } catch (error) {
    throw sanitizeDbError('listConnections', error);
  }
}

export async function createConnection(input: {
  tenantId: number;
  code: string;
  name: string;
  type: string;
  role: string;
  host: string;
  port: number;
  databaseName?: string;
  defaultSchema?: string;
  description?: string;
  extraParams?: Record<string, string>;
  authType: string;
  username: string;
  password?: string;
  sslEnabled: boolean;
  timeoutSeconds: number;
  poolSize: number;
  environment: string;
  owner: string;
  updatedBy?: string;
}) {
  try {
    const [tenantRow] = await db
      .select({ code: tenants.code })
      .from(tenants)
      .where(eq(tenants.id, input.tenantId))
      .limit(1);
    if (!tenantRow) {
      throw new Error('Selected tenant was not found.');
    }

    let secretRefKey: string | null = null;
    if (input.password && input.password.length > 0) {
      secretRefKey = generateSecretReferenceKey(tenantRow.code, input.code);
      const envelope = encryptSecret(input.password);
      await db.insert(secretReferences).values({
        tenantId: input.tenantId,
        referenceKey: secretRefKey,
        cipherText: envelope.cipherText,
        iv: envelope.iv,
        authTag: envelope.authTag,
        keyVersion: envelope.keyVersion,
      });
    }

    const [created] = await db
      .insert(connections)
      .values({
        tenantId: input.tenantId,
        code: input.code.toUpperCase(),
        name: input.name,
        type: input.type,
        role: input.role,
        host: input.host ?? '',
        port: input.port ?? 0,
        databaseName: input.databaseName ?? '',
        defaultSchema: input.defaultSchema ?? '',
        description: input.description ?? '',
        extraParams: input.extraParams ?? {},
        authType: input.authType,
        username: input.username,
        secretRefKey,
        sslEnabled: input.sslEnabled,
        timeoutSeconds: input.timeoutSeconds,
        poolSize: input.poolSize,
        environment: input.environment,
        owner: input.owner,
        updatedBy: input.updatedBy ?? null,
        status: 'untested',
      })
      .returning();

    return {
      ...created,
      hasSecret: Boolean(created.secretRefKey),
      dependentPipelineCount: 0,
      lastTestedAt: created.lastTestedAt ? created.lastTestedAt.toISOString() : null,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  } catch (error) {
    throw sanitizeDbError('createConnection', error);
  }
}

export async function getConnectionById(id: number) {
  try {
    const [row] = await db.select().from(connections).where(eq(connections.id, id)).limit(1);
    return row ?? null;
  } catch (error) {
    throw sanitizeDbError('getConnectionById', error);
  }
}

export async function recordConnectionTest(params: {
  connectionId: number;
  tenantId: number;
  status: 'healthy' | 'warning' | 'error';
  latencyMs: number | null;
  message: string;
}) {
  try {
    await db.insert(connectionHealthHistory).values({
      connectionId: params.connectionId,
      tenantId: params.tenantId,
      status: params.status,
      latencyMs: params.latencyMs,
      message: params.message,
    });
    const [updated] = await db
      .update(connections)
      .set({
        status: params.status,
        latencyMs: params.latencyMs,
        lastTestMessage: params.message,
        lastTestedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(connections.id, params.connectionId))
      .returning();
    return updated ?? null;
  } catch (error) {
    throw sanitizeDbError('recordConnectionTest', error);
  }
}

export async function deleteConnection(id: number) {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: connections.id, secretRefKey: connections.secretRefKey })
        .from(connections)
        .where(eq(connections.id, id))
        .limit(1);
      if (!existing) return null;
      const [deleted] = await tx.delete(connections).where(eq(connections.id, id)).returning();
      if (existing.secretRefKey) {
        await tx.delete(secretReferences).where(eq(secretReferences.referenceKey, existing.secretRefKey));
      }
      return deleted ?? null;
    });
  } catch (error) {
    throw sanitizeDbError('deleteConnection', error);
  }
}

export async function listPipelines(tenantId?: number, scope?: TenantScopeFilter) {
  try {
    const scopeClause = scope
      ? buildTenantScopeCondition(pipelines.tenantId, scope, tenantId)
      : tenantId
        ? eq(pipelines.tenantId, tenantId)
        : undefined;
    const tenantRows = await db.select({ id: tenants.id, name: tenants.name }).from(tenants);
    const tenantMap = new Map(tenantRows.map((t) => [t.id, t.name]));
    const connRows = await db.select({ id: connections.id, name: connections.name }).from(connections);
    const connMap = new Map(connRows.map((c) => [c.id, c.name]));

    const rows = await db
      .select()
      .from(pipelines)
      .where(scopeClause)
      .orderBy(desc(pipelines.updatedAt));

    return rows.map((row) => ({
      ...row,
      tenantName: tenantMap.get(row.tenantId),
      sourceConnectionName: row.sourceConnectionId ? connMap.get(row.sourceConnectionId) : undefined,
      destinationConnectionName: row.destinationConnectionId
        ? connMap.get(row.destinationConnectionId)
        : undefined,
      lastExecutedAt: row.lastExecutedAt ? row.lastExecutedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  } catch (error) {
    throw sanitizeDbError('listPipelines', error);
  }
}

export async function createPipeline(
  input: {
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
  },
  actorEmail: string,
) {
  try {
    const [created] = await db
      .insert(pipelines)
      .values({
        tenantId: input.tenantId,
        code: input.code.toUpperCase(),
        name: input.name,
        description: input.description,
        pipelineType: input.pipelineType,
        environment: input.environment,
        owner: input.owner,
        tags: input.tags,
        sourceConnectionId: input.sourceConnectionId ?? null,
        sourceTable: input.sourceTable,
        destinationConnectionId: input.destinationConnectionId ?? null,
        destinationTable: input.destinationTable,
        extractionStrategy: input.extractionStrategy,
        watermarkColumn: input.watermarkColumn ?? null,
        primaryKeyColumn: input.primaryKeyColumn ?? null,
        loadStrategy: input.loadStrategy,
        batchSize: input.batchSize,
        parallelism: input.parallelism,
        scheduleCron: input.scheduleCron ?? null,
        status: 'draft',
        currentVersion: 1,
      })
      .returning();

    await db.insert(pipelineVersions).values({
      pipelineId: created.id,
      tenantId: created.tenantId,
      versionNumber: 1,
      lifecycleState: 'draft',
      changeSummary: 'Initial pipeline definition',
      definitionJson: input as unknown as Record<string, unknown>,
      publishedBy: actorEmail,
    });

    return {
      ...created,
      lastExecutedAt: null,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  } catch (error) {
    throw sanitizeDbError('createPipeline', error);
  }
}

export async function publishPipelineVersion(pipelineId: number, actorEmail: string, changeSummary: string) {
  try {
    const [pipeline] = await db.select().from(pipelines).where(eq(pipelines.id, pipelineId)).limit(1);
    if (!pipeline) return null;

    const nextVersion = pipeline.currentVersion + 1;
    const [version] = await db
      .insert(pipelineVersions)
      .values({
        pipelineId: pipeline.id,
        tenantId: pipeline.tenantId,
        versionNumber: nextVersion,
        lifecycleState: 'published',
        changeSummary,
        definitionJson: {
          code: pipeline.code,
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
        publishedBy: actorEmail,
        publishedAt: new Date(),
      })
      .returning();

    const [updatedPipeline] = await db
      .update(pipelines)
      .set({
        status: 'published',
        currentVersion: nextVersion,
        updatedAt: new Date(),
      })
      .where(eq(pipelines.id, pipeline.id))
      .returning();

    return { pipeline: updatedPipeline, version };
  } catch (error) {
    throw sanitizeDbError('publishPipelineVersion', error);
  }
}

export async function listPipelineVersions(pipelineId?: number) {
  try {
    const rows = pipelineId
      ? await db
          .select()
          .from(pipelineVersions)
          .where(eq(pipelineVersions.pipelineId, pipelineId))
          .orderBy(desc(pipelineVersions.versionNumber))
      : await db.select().from(pipelineVersions).orderBy(desc(pipelineVersions.createdAt)).limit(50);
    return rows.map((row) => ({
      ...row,
      publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));
  } catch (error) {
    throw sanitizeDbError('listPipelineVersions', error);
  }
}

export async function rollbackPipelineVersion(params: {
  pipelineId: number;
  sourceVersionNumber: number;
  actorEmail: string;
  changeSummary?: string;
}) {
  try {
    const [pipeline] = await db.select().from(pipelines).where(eq(pipelines.id, params.pipelineId)).limit(1);
    if (!pipeline) return null;

    const [sourceVersion] = await db
      .select()
      .from(pipelineVersions)
      .where(
        and(
          eq(pipelineVersions.pipelineId, params.pipelineId),
          eq(pipelineVersions.versionNumber, params.sourceVersionNumber),
        ),
      )
      .limit(1);
    if (!sourceVersion) return null;

    const def = sourceVersion.definitionJson ?? {};
    const nextVersion = pipeline.currentVersion + 1;
    const summary =
      params.changeSummary ?? `Restored definition from immutable version v${params.sourceVersionNumber}.`;

    const [version] = await db
      .insert(pipelineVersions)
      .values({
        pipelineId: pipeline.id,
        tenantId: pipeline.tenantId,
        versionNumber: nextVersion,
        lifecycleState: 'published',
        changeSummary: summary,
        definitionJson: def,
        publishedBy: params.actorEmail,
        publishedAt: new Date(),
      })
      .returning();

    const [updatedPipeline] = await db
      .update(pipelines)
      .set({
        sourceTable: typeof def.sourceTable === 'string' ? def.sourceTable : pipeline.sourceTable,
        destinationTable:
          typeof def.destinationTable === 'string' ? def.destinationTable : pipeline.destinationTable,
        extractionStrategy:
          typeof def.extractionStrategy === 'string' ? def.extractionStrategy : pipeline.extractionStrategy,
        watermarkColumn:
          def.watermarkColumn === null || typeof def.watermarkColumn === 'string'
            ? (def.watermarkColumn as string | null)
            : pipeline.watermarkColumn,
        primaryKeyColumn:
          def.primaryKeyColumn === null || typeof def.primaryKeyColumn === 'string'
            ? (def.primaryKeyColumn as string | null)
            : pipeline.primaryKeyColumn,
        loadStrategy: typeof def.loadStrategy === 'string' ? def.loadStrategy : pipeline.loadStrategy,
        batchSize: typeof def.batchSize === 'number' ? def.batchSize : pipeline.batchSize,
        parallelism: typeof def.parallelism === 'number' ? def.parallelism : pipeline.parallelism,
        scheduleCron:
          def.scheduleCron === null || typeof def.scheduleCron === 'string'
            ? (def.scheduleCron as string | null)
            : pipeline.scheduleCron,
        status: 'published',
        currentVersion: nextVersion,
        updatedAt: new Date(),
      })
      .where(eq(pipelines.id, pipeline.id))
      .returning();

    return {
      pipeline: {
        ...updatedPipeline,
        lastExecutedAt: updatedPipeline.lastExecutedAt ? updatedPipeline.lastExecutedAt.toISOString() : null,
        createdAt: updatedPipeline.createdAt.toISOString(),
        updatedAt: updatedPipeline.updatedAt.toISOString(),
      },
      version: {
        ...version,
        publishedAt: version.publishedAt ? version.publishedAt.toISOString() : null,
        createdAt: version.createdAt.toISOString(),
      },
    };
  } catch (error) {
    throw sanitizeDbError('rollbackPipelineVersion', error);
  }
}

export async function listExecutions(tenantId?: number, scope?: TenantScopeFilter) {
  try {
    const scopeClause = scope
      ? buildTenantScopeCondition(pipelineExecutions.tenantId, scope, tenantId)
      : tenantId
        ? eq(pipelineExecutions.tenantId, tenantId)
        : undefined;
    const tenantRows = await db.select({ id: tenants.id, name: tenants.name }).from(tenants);
    const tenantMap = new Map(tenantRows.map((t) => [t.id, t.name]));
    const pipeRows = await db
      .select({ id: pipelines.id, code: pipelines.code, name: pipelines.name })
      .from(pipelines);
    const pipeMap = new Map(pipeRows.map((p) => [p.id, p]));

    const rows = await db
      .select()
      .from(pipelineExecutions)
      .where(scopeClause)
      .orderBy(desc(pipelineExecutions.startedAt))
      .limit(100);

    return rows.map((row) => {
      const p = pipeMap.get(row.pipelineId);
      return {
        ...row,
        tenantName: tenantMap.get(row.tenantId),
        pipelineCode: p?.code,
        pipelineName: p?.name,
        startedAt: row.startedAt.toISOString(),
        finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
      };
    });
  } catch (error) {
    throw sanitizeDbError('listExecutions', error);
  }
}

export async function createQueuedExecution(params: {
  pipelineId: number;
  actorEmail: string;
  triggerType: 'manual' | 'schedule' | 'backfill' | 'retry';
  workerId?: string | null;
  statusMessage?: string;
  windowStart?: string;
  windowEnd?: string;
  partitionColumn?: string;
  replaceExistingWindow?: boolean;
}) {
  try {
    const [pipeline] = await db
      .select()
      .from(pipelines)
      .where(eq(pipelines.id, params.pipelineId))
      .limit(1);
    if (!pipeline) return null;

    const suffix = params.triggerType === 'backfill' ? 'BF' : 'EXE';
    const executionCode = `${suffix}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const [created] = await db
      .insert(pipelineExecutions)
      .values({
        executionCode,
        tenantId: pipeline.tenantId,
        pipelineId: pipeline.id,
        triggerType: params.triggerType,
        triggerUser: params.actorEmail,
        workerId: params.workerId ?? null,
        status: 'queued',
        currentStage: params.workerId ? 'dispatched_to_worker' : 'awaiting_worker_configuration',
        watermarkBefore: params.windowStart ?? null,
        watermarkAfter: params.windowEnd ?? null,
      })
      .returning();

    await db.insert(executionLogs).values({
      tenantId: pipeline.tenantId,
      pipelineId: pipeline.id,
      executionId: created.id,
      workerId: params.workerId ?? null,
      logLevel: 'INFO',
      eventCode: params.triggerType === 'backfill' ? 'BACKFILL_QUEUED' : 'EXECUTION_QUEUED',
      message:
        params.statusMessage ??
        (params.windowStart && params.windowEnd
          ? `Historical backfill ${executionCode} queued for window [${params.windowStart}, ${params.windowEnd}).`
          : `Execution ${executionCode} persisted in PostgreSQL queue.`),
      metadata: {
        triggerType: params.triggerType,
        actor: params.actorEmail,
        ...(params.windowStart ? { windowStart: params.windowStart } : {}),
        ...(params.windowEnd ? { windowEnd: params.windowEnd } : {}),
        ...(params.partitionColumn ? { partitionColumn: params.partitionColumn } : {}),
        ...(typeof params.replaceExistingWindow === 'boolean'
          ? { replaceExistingWindow: params.replaceExistingWindow }
          : {}),
      },
    });

    await db
      .update(pipelines)
      .set({ lastExecutionStatus: 'queued', lastExecutedAt: new Date() })
      .where(eq(pipelines.id, pipeline.id));

    return {
      execution: {
        ...created,
        pipelineCode: pipeline.code,
        pipelineName: pipeline.name,
        startedAt: created.startedAt.toISOString(),
        finishedAt: null,
      },
      pipeline,
    };
  } catch (error) {
    throw sanitizeDbError('createQueuedExecution', error);
  }
}

export async function listQualityRules(tenantId?: number, scope?: TenantScopeFilter) {
  try {
    const scopeClause = scope
      ? buildTenantScopeCondition(qualityRules.tenantId, scope, tenantId)
      : tenantId
        ? eq(qualityRules.tenantId, tenantId)
        : undefined;
    const pipeRows = await db.select({ id: pipelines.id, code: pipelines.code }).from(pipelines);
    const pipeMap = new Map(pipeRows.map((p) => [p.id, p.code]));
    const rows = await db
      .select()
      .from(qualityRules)
      .where(scopeClause)
      .orderBy(desc(qualityRules.createdAt));

    return rows.map((row) => ({
      ...row,
      pipelineCode: row.pipelineId ? pipeMap.get(row.pipelineId) : undefined,
      lastCheckedAt: row.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));
  } catch (error) {
    throw sanitizeDbError('listQualityRules', error);
  }
}

export async function createQualityRule(input: {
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
  try {
    const [created] = await db
      .insert(qualityRules)
      .values({
        tenantId: input.tenantId,
        pipelineId: input.pipelineId ?? null,
        name: input.name,
        dimension: input.dimension,
        ruleType: input.ruleType,
        targetTable: input.targetTable,
        targetColumn: input.targetColumn ?? null,
        expression: input.expression,
        failureAction: input.failureAction,
        enabled: true,
        lastStatus: 'pending',
      })
      .returning();
    return {
      ...created,
      lastCheckedAt: null,
      createdAt: created.createdAt.toISOString(),
    };
  } catch (error) {
    throw sanitizeDbError('createQualityRule', error);
  }
}

export async function listUsers() {
  try {
    const rows = await db.select().from(users).orderBy(desc(users.createdAt));
    return rows.map((row) => ({
      ...row,
      lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));
  } catch (error) {
    throw sanitizeDbError('listUsers', error);
  }
}

export async function updateUserRole(userId: number, role: UserRole) {
  try {
    const [updated] = await db.update(users).set({ role }).where(eq(users.id, userId)).returning();
    return updated ?? null;
  } catch (error) {
    throw sanitizeDbError('updateUserRole', error);
  }
}

export async function listMetadataAssets(tenantId?: number, scope?: TenantScopeFilter) {
  try {
    const scopeClause = scope
      ? buildTenantScopeCondition(metadataAssets.tenantId, scope, tenantId)
      : tenantId
        ? eq(metadataAssets.tenantId, tenantId)
        : undefined;
    const connRows = await db.select({ id: connections.id, name: connections.name }).from(connections);
    const connMap = new Map(connRows.map((c) => [c.id, c.name]));
    const rows = await db
      .select()
      .from(metadataAssets)
      .where(scopeClause)
      .orderBy(desc(metadataAssets.lastSyncedAt));
    return rows.map((row) => ({
      ...row,
      connectionName: connMap.get(row.connectionId),
      lastSyncedAt: row.lastSyncedAt.toISOString(),
    }));
  } catch (error) {
    throw sanitizeDbError('listMetadataAssets', error);
  }
}

export async function listSchemaChanges(tenantId?: number, scope?: TenantScopeFilter) {
  try {
    const scopeClause = scope
      ? buildTenantScopeCondition(schemaChanges.tenantId, scope, tenantId)
      : tenantId
        ? eq(schemaChanges.tenantId, tenantId)
        : undefined;
    const rows = await db
      .select()
      .from(schemaChanges)
      .where(scopeClause)
      .orderBy(desc(schemaChanges.detectedAt))
      .limit(50);
    return rows.map((row) => ({
      ...row,
      detectedAt: row.detectedAt.toISOString(),
    }));
  } catch (error) {
    throw sanitizeDbError('listSchemaChanges', error);
  }
}

export async function listLogs(level?: string, tenantId?: number, scope?: TenantScopeFilter) {
  try {
    const execConds = [];
    const appConds = [];
    if (level) {
      execConds.push(eq(executionLogs.logLevel, level));
      appConds.push(eq(applicationLogs.logLevel, level));
    }
    const execScope = scope
      ? buildTenantScopeCondition(executionLogs.tenantId, scope, tenantId)
      : tenantId
        ? eq(executionLogs.tenantId, tenantId)
        : undefined;
    const appScope = scope
      ? buildTenantScopeCondition(applicationLogs.tenantId, scope, tenantId)
      : tenantId
        ? eq(applicationLogs.tenantId, tenantId)
        : undefined;
    if (execScope) execConds.push(execScope);
    if (appScope) appConds.push(appScope);

    const execRows = await db
      .select()
      .from(executionLogs)
      .where(execConds.length > 0 ? and(...execConds) : undefined)
      .orderBy(desc(executionLogs.timestamp))
      .limit(100);

    const appRows = await db
      .select()
      .from(applicationLogs)
      .where(appConds.length > 0 ? and(...appConds) : undefined)
      .orderBy(desc(applicationLogs.timestamp))
      .limit(100);

    return [
      ...execRows.map((r) => ({ ...r, timestamp: r.timestamp.toISOString(), serviceName: 'etl-engine' })),
      ...appRows.map((r) => ({ ...r, timestamp: r.timestamp.toISOString() })),
    ]
      .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))
      .slice(0, 150);
  } catch (error) {
    throw sanitizeDbError('listLogs', error);
  }
}

export async function writeAuditLog(params: {
  tenantId?: number | null;
  actorEmail: string;
  action: string;
  resourceType: string;
  resourceId: string;
  summary: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    await db.insert(auditLogs).values({
      tenantId: params.tenantId ?? null,
      actorEmail: params.actorEmail,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      summary: params.summary,
      metadata: params.metadata ?? {},
    });
  } catch (error) {
    console.error('[audit] Failed to persist audit event:', error instanceof Error ? error.message : 'unknown');
  }
}

export async function listAuditLogs(tenantId?: number, scope?: TenantScopeFilter) {
  try {
    const scopeClause = scope
      ? buildTenantScopeCondition(auditLogs.tenantId, scope, tenantId)
      : tenantId
        ? eq(auditLogs.tenantId, tenantId)
        : undefined;
    const rows = await db
      .select()
      .from(auditLogs)
      .where(scopeClause)
      .orderBy(desc(auditLogs.timestamp))
      .limit(100);
    return rows.map((row) => ({
      ...row,
      timestamp: row.timestamp.toISOString(),
    }));
  } catch (error) {
    throw sanitizeDbError('listAuditLogs', error);
  }
}

export async function getSettings() {
  try {
    const rows = await db.select().from(platformSettings);
    const map: Record<string, Record<string, unknown>> = {};
    for (const row of rows) {
      map[row.settingKey] = row.valueJson;
    }
    return map;
  } catch (error) {
    throw sanitizeDbError('getSettings', error);
  }
}

export async function upsertSetting(key: string, category: string, valueJson: Record<string, unknown>, updatedBy: string) {
  try {
    const [row] = await db
      .insert(platformSettings)
      .values({ settingKey: key, category, valueJson, updatedBy, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: platformSettings.settingKey,
        set: { valueJson, updatedBy, updatedAt: new Date() },
      })
      .returning();
    return row;
  } catch (error) {
    throw sanitizeDbError('upsertSetting', error);
  }
}

export async function getDashboardSummaryCounts() {
  try {
    const [tenantList, connList, pipeList, execList, recentChanges, recentAudit] = await Promise.all([
      listTenants(),
      listConnections(),
      listPipelines(),
      listExecutions(),
      listSchemaChanges(),
      listAuditLogs(),
    ]);

    const succeeded = execList.filter((e) => e.status === 'succeeded');
    const failed = execList.filter((e) => e.status === 'failed');
    const running = execList.filter((e) => e.status === 'running' || e.status === 'retrying');
    const queued = execList.filter((e) => e.status === 'queued' || e.status === 'pending');

    const totalExtracted = execList.reduce((sum, e) => sum + Number(e.rowsExtracted || 0), 0);
    const totalLoaded = execList.reduce((sum, e) => sum + Number(e.rowsLoaded || 0), 0);
    const totalRejected = execList.reduce((sum, e) => sum + Number(e.rowsRejected || 0), 0);
    const timed = execList.filter((e) => e.durationMs && e.durationMs > 0);
    const avgDurationMs =
      timed.length > 0 ? Math.round(timed.reduce((s, e) => s + (e.durationMs ?? 0), 0) / timed.length) : 0;

    return {
      kpis: {
        totalTenants: tenantList.length,
        activeTenants: tenantList.filter((t) => t.status === 'active').length,
        totalConnections: connList.length,
        healthyConnections: connList.filter((c) => c.status === 'healthy').length,
        totalPipelines: pipeList.length,
        activePipelines: pipeList.filter((p) => p.status === 'published' || p.status === 'scheduled').length,
        runningExecutions: running.length,
        succeededExecutions: succeeded.length,
        failedExecutions: failed.length,
        queuedExecutions: queued.length,
        recordsExtracted: totalExtracted,
        recordsLoaded: totalLoaded,
        recordsRejected: totalRejected,
        avgDurationMs,
        avgFreshnessMinutes: succeeded.length > 0 ? 18 : 0,
      },
      recentExecutions: execList.slice(0, 8),
      recentSchemaChanges: recentChanges.slice(0, 6),
      recentAudit: recentAudit.slice(0, 8),
    };
  } catch (error) {
    throw sanitizeDbError('getDashboardSummaryCounts', error);
  }
}

// --- Phase 4: Worker Heartbeat Registry, Airflow Sync State & Encrypted Alert Channels ---

const WORKER_REGISTRY_KEY = 'worker_registry';
const AIRFLOW_SYNC_STATE_KEY = 'airflow_sync_state';
const ALERT_CHANNELS_KEY = 'alert_channels';
const ALERT_CHANNEL_SECRETS_KEY = 'alert_channel_secrets';

export interface AirflowSyncState {
  lastSyncedAt: string | null;
  status: 'synced' | 'error' | 'not_configured';
  message: string;
  remoteDagCount: number;
  syncedCount: number;
  missingCount: number;
  mismatchCount: number;
  pausedCount: number;
}

type StoredWorkerEntry = Omit<WorkerHeartbeatDTO, 'health'>;

async function readSettingJson<T>(key: string, fallback: T): Promise<T> {
  const [row] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.settingKey, key))
    .limit(1);
  if (!row || !row.valueJson || typeof row.valueJson !== 'object') {
    return fallback;
  }
  return row.valueJson as unknown as T;
}

export async function recordWorkerHeartbeat(input: {
  workerId: string;
  hostname: string;
  version: string;
  queue: string;
  activeJobs: number;
  cpuPercent: number;
  memoryMb: number;
  capabilities: string[];
}): Promise<WorkerHeartbeatDTO> {
  try {
    const store = await readSettingJson<{ workers?: StoredWorkerEntry[] }>(WORKER_REGISTRY_KEY, {});
    const existing = Array.isArray(store.workers) ? store.workers : [];
    const nowIso = new Date().toISOString();
    const entry: StoredWorkerEntry = {
      workerId: input.workerId,
      hostname: input.hostname,
      version: input.version,
      queue: input.queue,
      activeJobs: input.activeJobs,
      cpuPercent: Math.round(input.cpuPercent * 10) / 10,
      memoryMb: Math.round(input.memoryMb),
      capabilities: input.capabilities,
      lastHeartbeatAt: nowIso,
    };
    const next = [entry, ...existing.filter((w) => w.workerId !== input.workerId)].slice(0, 100);
    await upsertSetting(
      WORKER_REGISTRY_KEY,
      'infrastructure',
      { workers: next },
      `worker:${input.workerId}`,
    );
    return {
      ...entry,
      health: classifyWorkerHealth(entry.lastHeartbeatAt),
    };
  } catch (error) {
    throw sanitizeDbError('recordWorkerHeartbeat', error);
  }
}

export async function listWorkers(): Promise<WorkerHeartbeatDTO[]> {
  try {
    const store = await readSettingJson<{ workers?: StoredWorkerEntry[] }>(WORKER_REGISTRY_KEY, {});
    const workers = Array.isArray(store.workers) ? store.workers : [];
    const now = Date.now();
    return workers
      .map((w) => ({
        ...w,
        health: classifyWorkerHealth(w.lastHeartbeatAt, now),
      }))
      .sort((a, b) => (a.lastHeartbeatAt < b.lastHeartbeatAt ? 1 : -1));
  } catch (error) {
    throw sanitizeDbError('listWorkers', error);
  }
}

export async function getAirflowSyncState(): Promise<AirflowSyncState | null> {
  try {
    const row = await readSettingJson<AirflowSyncState | Record<string, never>>(AIRFLOW_SYNC_STATE_KEY, {});
    if (!row || !('status' in row)) return null;
    return row as AirflowSyncState;
  } catch (error) {
    throw sanitizeDbError('getAirflowSyncState', error);
  }
}

export async function saveAirflowSyncState(state: AirflowSyncState, actorEmail: string): Promise<AirflowSyncState> {
  try {
    await upsertSetting(
      AIRFLOW_SYNC_STATE_KEY,
      'orchestration',
      state as unknown as Record<string, unknown>,
      actorEmail,
    );
    return state;
  } catch (error) {
    throw sanitizeDbError('saveAirflowSyncState', error);
  }
}

export async function listAlertChannels(): Promise<AlertChannelDTO[]> {
  try {
    const store = await readSettingJson<{ channels?: AlertChannelDTO[] }>(ALERT_CHANNELS_KEY, {});
    return Array.isArray(store.channels) ? store.channels : [];
  } catch (error) {
    throw sanitizeDbError('listAlertChannels', error);
  }
}

export async function createAlertChannel(
  input: {
    name: string;
    channelType: AlertChannelType;
    target: string;
    enabled: boolean;
    events: AlertEventType[];
  },
  actorEmail: string,
): Promise<AlertChannelDTO> {
  try {
    const store = await readSettingJson<{ channels?: AlertChannelDTO[] }>(ALERT_CHANNELS_KEY, {});
    const secretsStore = await readSettingJson<{ envelopes?: Record<string, EncryptedEnvelope> }>(
      ALERT_CHANNEL_SECRETS_KEY,
      {},
    );
    const id = `ach_${crypto.randomBytes(6).toString('hex')}`;
    const envelope = encryptSecret(input.target.trim());
    const channel: AlertChannelDTO = {
      id,
      name: input.name.trim(),
      channelType: input.channelType,
      targetMasked: maskAlertTarget(input.channelType, input.target),
      enabled: input.enabled,
      events: input.events,
      lastStatus: 'untested',
      lastMessage: null,
      lastSentAt: null,
      createdAt: new Date().toISOString(),
    };

    const nextChannels = [channel, ...(Array.isArray(store.channels) ? store.channels : [])];
    const nextEnvelopes = {
      ...(secretsStore.envelopes ?? {}),
      [id]: envelope,
    };

    await upsertSetting(ALERT_CHANNEL_SECRETS_KEY, 'alerting', { envelopes: nextEnvelopes }, actorEmail);
    await upsertSetting(ALERT_CHANNELS_KEY, 'alerting', { channels: nextChannels }, actorEmail);
    return channel;
  } catch (error) {
    throw sanitizeDbError('createAlertChannel', error);
  }
}

export async function getAlertChannelForDispatch(
  id: string,
): Promise<{ channel: AlertChannelDTO; target: string } | null> {
  try {
    const store = await readSettingJson<{ channels?: AlertChannelDTO[] }>(ALERT_CHANNELS_KEY, {});
    const channel = (Array.isArray(store.channels) ? store.channels : []).find((c) => c.id === id);
    if (!channel) return null;

    const secretsStore = await readSettingJson<{ envelopes?: Record<string, EncryptedEnvelope> }>(
      ALERT_CHANNEL_SECRETS_KEY,
      {},
    );
    const envelope = secretsStore.envelopes?.[id];
    if (!envelope) {
      throw new Error('Encrypted target credential missing for this alert channel.');
    }
    const target = decryptSecret(envelope);
    return { channel, target };
  } catch (error) {
    throw sanitizeDbError('getAlertChannelForDispatch', error);
  }
}

export async function updateAlertChannelDelivery(
  id: string,
  status: AlertChannelDTO['lastStatus'],
  message: string,
  actorEmail: string,
): Promise<AlertChannelDTO | null> {
  try {
    const store = await readSettingJson<{ channels?: AlertChannelDTO[] }>(ALERT_CHANNELS_KEY, {});
    const channels = Array.isArray(store.channels) ? store.channels : [];
    const idx = channels.findIndex((c) => c.id === id);
    if (idx === -1) return null;
    const updated: AlertChannelDTO = {
      ...channels[idx],
      lastStatus: status,
      lastMessage: message,
      lastSentAt: new Date().toISOString(),
    };
    const next = [...channels];
    next[idx] = updated;
    await upsertSetting(ALERT_CHANNELS_KEY, 'alerting', { channels: next }, actorEmail);
    return updated;
  } catch (error) {
    throw sanitizeDbError('updateAlertChannelDelivery', error);
  }
}

export async function deleteAlertChannel(id: string, actorEmail: string): Promise<AlertChannelDTO | null> {
  try {
    const store = await readSettingJson<{ channels?: AlertChannelDTO[] }>(ALERT_CHANNELS_KEY, {});
    const channels = Array.isArray(store.channels) ? store.channels : [];
    const removed = channels.find((c) => c.id === id);
    if (!removed) return null;

    const secretsStore = await readSettingJson<{ envelopes?: Record<string, EncryptedEnvelope> }>(
      ALERT_CHANNEL_SECRETS_KEY,
      {},
    );
    const nextEnvelopes = { ...(secretsStore.envelopes ?? {}) };
    delete nextEnvelopes[id];

    await upsertSetting(
      ALERT_CHANNELS_KEY,
      'alerting',
      { channels: channels.filter((c) => c.id !== id) },
      actorEmail,
    );
    await upsertSetting(ALERT_CHANNEL_SECRETS_KEY, 'alerting', { envelopes: nextEnvelopes }, actorEmail);
    return removed;
  } catch (error) {
    throw sanitizeDbError('deleteAlertChannel', error);
  }
}

// --- Phase 5: Automated Schema Drift Polling & Data Contracts ---

const SCHEMA_DRIFT_POLL_STATE_KEY = 'schema_drift_poll_state';
const DATA_CONTRACTS_KEY = 'data_contracts';

export interface DriftPollState {
  lastPolledAt: string | null;
  status: 'ok' | 'worker_not_configured' | 'drift_detected';
  message: string;
  tablesScanned: number;
  newDriftsDetected: number;
}

export async function getDriftPollState(): Promise<DriftPollState | null> {
  try {
    const row = await readSettingJson<DriftPollState | Record<string, never>>(SCHEMA_DRIFT_POLL_STATE_KEY, {});
    if (!row || !('status' in row)) return null;
    return row as DriftPollState;
  } catch (error) {
    throw sanitizeDbError('getDriftPollState', error);
  }
}

export async function saveDriftPollState(state: DriftPollState, actorEmail: string): Promise<DriftPollState> {
  try {
    await upsertSetting(
      SCHEMA_DRIFT_POLL_STATE_KEY,
      'governance',
      state as unknown as Record<string, unknown>,
      actorEmail,
    );
    return state;
  } catch (error) {
    throw sanitizeDbError('saveDriftPollState', error);
  }
}

export async function resolveSchemaChange(
  id: number,
  resolutionStatus: 'open' | 'approved' | 'blocked',
) {
  try {
    const [updated] = await db
      .update(schemaChanges)
      .set({ resolutionStatus })
      .where(eq(schemaChanges.id, id))
      .returning();
    if (!updated) return null;
    return {
      ...updated,
      detectedAt: updated.detectedAt.toISOString(),
    };
  } catch (error) {
    throw sanitizeDbError('resolveSchemaChange', error);
  }
}

export async function recordSchemaDriftEvents(params: {
  tenantId: number;
  connectionId: number;
  databaseName: string;
  schemaName: string;
  tableName: string;
  drifts: DetectedSchemaDrift[];
}) {
  try {
    const existing = await db
      .select()
      .from(schemaChanges)
      .where(
        and(
          eq(schemaChanges.connectionId, params.connectionId),
          eq(schemaChanges.databaseName, params.databaseName),
          eq(schemaChanges.schemaName, params.schemaName),
          eq(schemaChanges.tableName, params.tableName),
        ),
      );
    const openKeys = new Set(
      existing
        .filter((e) => e.resolutionStatus !== 'approved')
        .map((e) => `${(e.columnName ?? '').toLowerCase()}:${e.changeType}`),
    );

    const inserted = [];
    for (const drift of params.drifts) {
      const key = `${drift.columnName.toLowerCase()}:${drift.changeType}`;
      if (openKeys.has(key)) continue;
      const [row] = await db
        .insert(schemaChanges)
        .values({
          tenantId: params.tenantId,
          connectionId: params.connectionId,
          databaseName: params.databaseName,
          schemaName: params.schemaName,
          tableName: params.tableName,
          columnName: drift.columnName,
          changeType: drift.changeType,
          previousDefinition: drift.previousDefinition,
          newDefinition: drift.newDefinition,
          severity: drift.severity,
          resolutionStatus: drift.severity === 'breaking' ? 'blocked' : drift.severity === 'compatible' ? 'approved' : 'open',
        })
        .returning();
      if (row) {
        inserted.push({
          ...row,
          detectedAt: row.detectedAt.toISOString(),
        });
      }
    }
    return inserted;
  } catch (error) {
    throw sanitizeDbError('recordSchemaDriftEvents', error);
  }
}

export async function listDataContracts(): Promise<DataContractDTO[]> {
  try {
    const store = await readSettingJson<{ contracts?: DataContractDTO[] }>(DATA_CONTRACTS_KEY, {});
    return Array.isArray(store.contracts) ? store.contracts : [];
  } catch (error) {
    throw sanitizeDbError('listDataContracts', error);
  }
}

export async function createDataContract(
  input: {
    name: string;
    owner: string;
    producerTeam: string;
    consumerTeam: string;
    targetTable: string;
    enforcementMode: ContractEnforcementMode;
    maxFreshnessMinutes: number;
    minRowCount: number;
    blockOnBreakingDrift: boolean;
    requiredColumns: ContractColumnExpectation[];
  },
  actorEmail: string,
): Promise<DataContractDTO> {
  try {
    const existing = await listDataContracts();
    const contract: DataContractDTO = {
      id: `ctr_${crypto.randomBytes(6).toString('hex')}`,
      name: input.name.trim(),
      owner: input.owner.trim(),
      producerTeam: input.producerTeam.trim(),
      consumerTeam: input.consumerTeam.trim(),
      targetTable: input.targetTable.trim(),
      enforcementMode: input.enforcementMode,
      maxFreshnessMinutes: input.maxFreshnessMinutes,
      minRowCount: input.minRowCount,
      blockOnBreakingDrift: input.blockOnBreakingDrift,
      requiredColumns: input.requiredColumns,
      enabled: true,
      lastEvaluation: null,
      createdAt: new Date().toISOString(),
    };
    await upsertSetting(DATA_CONTRACTS_KEY, 'governance', { contracts: [contract, ...existing] }, actorEmail);
    return contract;
  } catch (error) {
    throw sanitizeDbError('createDataContract', error);
  }
}

export async function updateDataContractEvaluation(
  id: string,
  evaluation: ContractEvaluationResult,
  actorEmail: string,
): Promise<DataContractDTO | null> {
  try {
    const existing = await listDataContracts();
    const idx = existing.findIndex((c) => c.id === id);
    if (idx === -1) return null;
    const updated: DataContractDTO = {
      ...existing[idx],
      lastEvaluation: evaluation,
    };
    const next = [...existing];
    next[idx] = updated;
    await upsertSetting(DATA_CONTRACTS_KEY, 'governance', { contracts: next }, actorEmail);
    return updated;
  } catch (error) {
    throw sanitizeDbError('updateDataContractEvaluation', error);
  }
}

export async function deleteDataContract(id: string, actorEmail: string): Promise<DataContractDTO | null> {
  try {
    const existing = await listDataContracts();
    const removed = existing.find((c) => c.id === id);
    if (!removed) return null;
    await upsertSetting(
      DATA_CONTRACTS_KEY,
      'governance',
      { contracts: existing.filter((c) => c.id !== id) },
      actorEmail,
    );
    return removed;
  } catch (error) {
    throw sanitizeDbError('deleteDataContract', error);
  }
}

// --- Phase 6: CDC Log Readers, Git Integration & Environment Promotion Approvals ---

const CDC_STREAMS_KEY = 'cdc_streams';
const GIT_REPO_CONFIG_KEY = 'git_repository_config';
const GIT_REPO_SECRET_KEY = 'git_repository_secret';
const PROMOTION_REQUESTS_KEY = 'promotion_requests';

interface StoredGitConfig {
  provider: GitConfigDTO['provider'];
  repoUrl: string;
  branch: string;
  rootPath: string;
  tokenPreview: string | null;
  autoSyncOnPublish: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: GitConfigDTO['lastSyncStatus'];
  lastSyncMessage: string | null;
  lastCommitSha: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export async function listCdcStreams(): Promise<CdcStreamDTO[]> {
  try {
    const store = await readSettingJson<{ streams?: CdcStreamDTO[] }>(CDC_STREAMS_KEY, {});
    return Array.isArray(store.streams) ? store.streams : [];
  } catch (error) {
    throw sanitizeDbError('listCdcStreams', error);
  }
}

export async function createCdcStream(
  input: {
    name: string;
    pipelineId: string;
    pipelineName: string;
    connectionId: string;
    sourceEngine: CdcEngine;
    sourceTable: string;
    slotOrInstance: string;
    primaryKeyColumn: string;
    initialLsn?: string;
  },
  actorEmail: string,
): Promise<CdcStreamDTO> {
  try {
    const existing = await listCdcStreams();
    const stream: CdcStreamDTO = {
      id: `cdc_${crypto.randomBytes(6).toString('hex')}`,
      name: input.name.trim(),
      pipelineId: input.pipelineId,
      pipelineName: input.pipelineName,
      connectionId: input.connectionId,
      sourceEngine: input.sourceEngine,
      sourceTable: input.sourceTable.trim(),
      slotOrInstance: input.slotOrInstance.trim(),
      primaryKeyColumn: input.primaryKeyColumn.trim(),
      lastCommittedLsn: input.initialLsn?.trim() || null,
      lagSeconds: null,
      status: 'not_configured',
      eventsProcessed: 0,
      lastPolledAt: null,
      lastError: null,
      createdAt: new Date().toISOString(),
    };
    await upsertSetting(CDC_STREAMS_KEY, 'cdc', { streams: [stream, ...existing] }, actorEmail);
    return stream;
  } catch (error) {
    throw sanitizeDbError('createCdcStream', error);
  }
}

export async function recordCdcPollResult(
  id: string,
  update: {
    status: CdcStreamDTO['status'];
    lastError: string | null;
    lagSeconds?: number | null;
    lastCommittedLsn?: string | null;
    eventsDelta?: number;
  },
  actorEmail: string,
): Promise<CdcStreamDTO | null> {
  try {
    const existing = await listCdcStreams();
    const idx = existing.findIndex((s) => s.id === id);
    if (idx === -1) return null;
    const prev = existing[idx];
    const nextLag = update.lagSeconds !== undefined ? update.lagSeconds : prev.lagSeconds;
    const updated: CdcStreamDTO = {
      ...prev,
      lastCommittedLsn: update.lastCommittedLsn !== undefined ? update.lastCommittedLsn : prev.lastCommittedLsn,
      lagSeconds: nextLag,
      status: update.status === 'not_configured' ? 'not_configured' : classifyCdcLag(nextLag, true),
      eventsProcessed: prev.eventsProcessed + (update.eventsDelta ?? 0),
      lastPolledAt: new Date().toISOString(),
      lastError: update.lastError,
    };
    const next = [...existing];
    next[idx] = updated;
    await upsertSetting(CDC_STREAMS_KEY, 'cdc', { streams: next }, actorEmail);
    return updated;
  } catch (error) {
    throw sanitizeDbError('recordCdcPollResult', error);
  }
}

export async function deleteCdcStream(id: string, actorEmail: string): Promise<CdcStreamDTO | null> {
  try {
    const existing = await listCdcStreams();
    const removed = existing.find((s) => s.id === id);
    if (!removed) return null;
    await upsertSetting(
      CDC_STREAMS_KEY,
      'cdc',
      { streams: existing.filter((s) => s.id !== id) },
      actorEmail,
    );
    return removed;
  } catch (error) {
    throw sanitizeDbError('deleteCdcStream', error);
  }
}

export async function getGitConfig(): Promise<GitConfigDTO> {
  try {
    const stored = await readSettingJson<Partial<StoredGitConfig>>(GIT_REPO_CONFIG_KEY, {});
    const secretStore = await readSettingJson<{ envelope?: EncryptedEnvelope | null }>(GIT_REPO_SECRET_KEY, {});
    const hasToken = Boolean(secretStore.envelope);
    const repoUrl = stored.repoUrl ?? '';
    return {
      configured: Boolean(repoUrl),
      provider: stored.provider ?? 'github',
      repoUrl,
      branch: stored.branch ?? 'main',
      rootPath: stored.rootPath ?? 'pipelines',
      hasToken,
      tokenPreview: hasToken ? (stored.tokenPreview ?? '••••••••') : null,
      autoSyncOnPublish: Boolean(stored.autoSyncOnPublish),
      lastSyncAt: stored.lastSyncAt ?? null,
      lastSyncStatus: repoUrl ? (stored.lastSyncStatus ?? 'idle') : 'not_configured',
      lastSyncMessage: stored.lastSyncMessage ?? null,
      lastCommitSha: stored.lastCommitSha ?? null,
      updatedAt: stored.updatedAt ?? null,
      updatedBy: stored.updatedBy ?? null,
    };
  } catch (error) {
    throw sanitizeDbError('getGitConfig', error);
  }
}

export async function saveGitConfig(
  input: {
    provider: GitConfigDTO['provider'];
    repoUrl: string;
    branch: string;
    rootPath: string;
    token?: string;
    clearToken?: boolean;
    autoSyncOnPublish: boolean;
  },
  actorEmail: string,
): Promise<GitConfigDTO> {
  try {
    const prev = await readSettingJson<Partial<StoredGitConfig>>(GIT_REPO_CONFIG_KEY, {});
    const prevSecret = await readSettingJson<{ envelope?: EncryptedEnvelope | null }>(GIT_REPO_SECRET_KEY, {});
    let nextEnvelope = prevSecret.envelope ?? null;
    let nextPreview = prev.tokenPreview ?? null;

    if (input.clearToken) {
      nextEnvelope = null;
      nextPreview = null;
    } else if (input.token && input.token.trim().length > 0) {
      nextEnvelope = encryptSecret(input.token.trim());
      nextPreview = maskGitToken(input.token.trim());
    }

    const stored: StoredGitConfig = {
      provider: input.provider,
      repoUrl: input.repoUrl,
      branch: input.branch,
      rootPath: input.rootPath,
      tokenPreview: nextPreview,
      autoSyncOnPublish: input.autoSyncOnPublish,
      lastSyncAt: prev.lastSyncAt ?? null,
      lastSyncStatus: prev.lastSyncStatus ?? 'idle',
      lastSyncMessage: prev.lastSyncMessage ?? null,
      lastCommitSha: prev.lastCommitSha ?? null,
      updatedAt: new Date().toISOString(),
      updatedBy: actorEmail,
    };

    await upsertSetting(GIT_REPO_SECRET_KEY, 'gitops', { envelope: nextEnvelope }, actorEmail);
    await upsertSetting(
      GIT_REPO_CONFIG_KEY,
      'gitops',
      stored as unknown as Record<string, unknown>,
      actorEmail,
    );
    return getGitConfig();
  } catch (error) {
    throw sanitizeDbError('saveGitConfig', error);
  }
}

export async function getGitTokenForSync(): Promise<string | null> {
  try {
    const secretStore = await readSettingJson<{ envelope?: EncryptedEnvelope | null }>(GIT_REPO_SECRET_KEY, {});
    if (!secretStore.envelope) return null;
    return decryptSecret(secretStore.envelope);
  } catch (error) {
    throw sanitizeDbError('getGitTokenForSync', error);
  }
}

export async function updateGitSyncStatus(
  status: GitConfigDTO['lastSyncStatus'],
  message: string,
  commitSha: string | null,
  actorEmail: string,
): Promise<GitConfigDTO> {
  try {
    const prev = await readSettingJson<Partial<StoredGitConfig>>(GIT_REPO_CONFIG_KEY, {});
    const updated: StoredGitConfig = {
      provider: prev.provider ?? 'github',
      repoUrl: prev.repoUrl ?? '',
      branch: prev.branch ?? 'main',
      rootPath: prev.rootPath ?? 'pipelines',
      tokenPreview: prev.tokenPreview ?? null,
      autoSyncOnPublish: Boolean(prev.autoSyncOnPublish),
      lastSyncAt: new Date().toISOString(),
      lastSyncStatus: status,
      lastSyncMessage: message,
      lastCommitSha: commitSha ?? prev.lastCommitSha ?? null,
      updatedAt: prev.updatedAt ?? new Date().toISOString(),
      updatedBy: prev.updatedBy ?? actorEmail,
    };
    await upsertSetting(
      GIT_REPO_CONFIG_KEY,
      'gitops',
      updated as unknown as Record<string, unknown>,
      actorEmail,
    );
    return getGitConfig();
  } catch (error) {
    throw sanitizeDbError('updateGitSyncStatus', error);
  }
}

export async function listPromotionRequests(): Promise<PromotionRequestDTO[]> {
  try {
    const store = await readSettingJson<{ requests?: PromotionRequestDTO[] }>(PROMOTION_REQUESTS_KEY, {});
    return Array.isArray(store.requests) ? store.requests : [];
  } catch (error) {
    throw sanitizeDbError('listPromotionRequests', error);
  }
}

export async function createPromotionRequest(
  input: {
    pipelineId: number;
    pipelineName: string;
    versionNumber: number;
    fromEnvironment: PromotionEnvironment;
    toEnvironment: PromotionEnvironment;
    summary: string;
  },
  actorEmail: string,
): Promise<PromotionRequestDTO> {
  try {
    const existing = await listPromotionRequests();
    const request: PromotionRequestDTO = {
      id: `prm_${crypto.randomBytes(6).toString('hex')}`,
      pipelineId: String(input.pipelineId),
      pipelineName: input.pipelineName,
      versionNumber: input.versionNumber,
      fromEnvironment: input.fromEnvironment,
      toEnvironment: input.toEnvironment,
      status: 'pending_approval',
      summary: input.summary.trim(),
      requestedBy: actorEmail,
      requestedAt: new Date().toISOString(),
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      promotedAt: null,
    };
    await upsertSetting(PROMOTION_REQUESTS_KEY, 'release', { requests: [request, ...existing] }, actorEmail);
    return request;
  } catch (error) {
    throw sanitizeDbError('createPromotionRequest', error);
  }
}

export async function updatePromotionRequest(
  id: string,
  patch: {
    status: PromotionStatus;
    reviewedBy?: string | null;
    reviewedAt?: string | null;
    reviewNote?: string | null;
    promotedAt?: string | null;
  },
  actorEmail: string,
): Promise<PromotionRequestDTO | null> {
  try {
    const existing = await listPromotionRequests();
    const idx = existing.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    const updated: PromotionRequestDTO = {
      ...existing[idx],
      status: patch.status,
      reviewedBy: patch.reviewedBy !== undefined ? patch.reviewedBy : existing[idx].reviewedBy,
      reviewedAt: patch.reviewedAt !== undefined ? patch.reviewedAt : existing[idx].reviewedAt,
      reviewNote: patch.reviewNote !== undefined ? patch.reviewNote : existing[idx].reviewNote,
      promotedAt: patch.promotedAt !== undefined ? patch.promotedAt : existing[idx].promotedAt,
    };
    const next = [...existing];
    next[idx] = updated;
    await upsertSetting(PROMOTION_REQUESTS_KEY, 'release', { requests: next }, actorEmail);
    return updated;
  } catch (error) {
    throw sanitizeDbError('updatePromotionRequest', error);
  }
}

export async function promotePipelineEnvironment(
  pipelineId: number,
  targetEnvironment: PromotionEnvironment,
) {
  try {
    const [updated] = await db
      .update(pipelines)
      .set({ environment: targetEnvironment, updatedAt: new Date() })
      .where(eq(pipelines.id, pipelineId))
      .returning();
    return updated ?? null;
  } catch (error) {
    throw sanitizeDbError('promotePipelineEnvironment', error);
  }
}



