import { and, desc, eq, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  connections,
  dataQualityResults,
  entityTags,
  etlComponents,
  executionJobs,
  nodeExecutions,
  pipelineExecutions,
  pipelineGraphs,
  pipelines,
  pipelineSchedules,
  quarantinedRecordCorrections,
  quarantinedRecords,
  recordReprocessingHistory,
  runtimeNotifications,
  runtimeUpdateChecks,
  runtimeUpdateHistory,
  secretReferences,
  tenants,
} from '../../db/schema.ts';
import {
  SecretConfigurationError,
  encryptSecret,
  generateSecretReferenceKey,
  type EncryptedEnvelope,
} from '../infrastructure/crypto.ts';
import { COMPONENT_REGISTRY } from '../domain/component-registry.ts';
import {
  compileExecutionPlan,
  validatePipelineGraph,
  type PipelineEdgeDef,
  type PipelineNodeDef,
} from '../domain/dag-engine.ts';
import {
  buildCorrectionDiff,
  planIdempotentReprocessing,
  validateFieldValue,
  type ExpectedFieldRule,
  type RowValidationError,
} from '../domain/quarantine-logic.ts';
import { compileScheduleToCron } from '../domain/schedule-logic.ts';
import {
  buildTenantScopeCondition,
  type TenantScopeFilter,
} from '../middleware/tenant-scope.ts';

function sanitizeErr(context: string, err: unknown): Error {
  console.error(`[enterprise-repo] ${context}:`, err instanceof Error ? err.message : err);
  return new Error(`Database operation failed (${context}). Please try again later.`);
}

// ---------- Connection Edit & Dependencies ----------

export async function getConnectionDependencies(connectionId: number, tenantId?: number) {
  try {
    const cond = or(
      eq(pipelines.sourceConnectionId, connectionId),
      eq(pipelines.destinationConnectionId, connectionId),
    );
    const rows = await db
      .select({
        id: pipelines.id,
        code: pipelines.code,
        name: pipelines.name,
        status: pipelines.status,
        tenantId: pipelines.tenantId,
        sourceConnectionId: pipelines.sourceConnectionId,
        destinationConnectionId: pipelines.destinationConnectionId,
      })
      .from(pipelines)
      .where(tenantId ? and(cond, eq(pipelines.tenantId, tenantId)) : cond);

    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      status: r.status,
      role:
        r.sourceConnectionId === connectionId && r.destinationConnectionId === connectionId
          ? 'both'
          : r.sourceConnectionId === connectionId
            ? 'source'
            : 'destination',
    }));
  } catch (err) {
    throw sanitizeErr('getConnectionDependencies', err);
  }
}

export async function updateConnectionRecord(
  id: number,
  input: {
    name?: string;
    type?: string;
    role?: string;
    host?: string;
    port?: number;
    databaseName?: string;
    defaultSchema?: string;
    description?: string;
    extraParams?: Record<string, string>;
    authType?: string;
    username?: string;
    password?: string;
    clearPassword?: boolean;
    sslEnabled?: boolean;
    timeoutSeconds?: number;
    poolSize?: number;
    environment?: string;
    owner?: string;
    status?: string;
  },
  actorEmail: string,
) {
  try {
    const encryptedPassword: EncryptedEnvelope | null =
      !input.clearPassword && input.password && input.password.length > 0
        ? encryptSecret(input.password)
        : null;

    const [existing] = await db.select().from(connections).where(eq(connections.id, id)).limit(1);
    if (!existing) return null;

    const updated = await db.transaction(async (tx) => {
      let nextSecretRefKey = existing.secretRefKey;

      if (input.clearPassword) {
        if (existing.secretRefKey) {
          await tx.delete(secretReferences).where(eq(secretReferences.referenceKey, existing.secretRefKey));
        }
        nextSecretRefKey = null;
      } else if (encryptedPassword) {
        if (existing.secretRefKey) {
          await tx
            .update(secretReferences)
            .set({
              cipherText: encryptedPassword.cipherText,
              iv: encryptedPassword.iv,
              authTag: encryptedPassword.authTag,
              keyVersion: encryptedPassword.keyVersion,
              rotatedAt: new Date(),
            })
            .where(eq(secretReferences.referenceKey, existing.secretRefKey));
        } else {
          const [tenantRow] = await tx
            .select({ code: tenants.code })
            .from(tenants)
            .where(eq(tenants.id, existing.tenantId))
            .limit(1);
          const key = generateSecretReferenceKey(tenantRow?.code ?? 'TENANT', existing.code);
          await tx.insert(secretReferences).values({
            tenantId: existing.tenantId,
            referenceKey: key,
            cipherText: encryptedPassword.cipherText,
            iv: encryptedPassword.iv,
            authTag: encryptedPassword.authTag,
            keyVersion: encryptedPassword.keyVersion,
          });
          nextSecretRefKey = key;
        }
      }

      const [row] = await tx
        .update(connections)
        .set({
          name: input.name ?? existing.name,
          type: input.type ?? existing.type,
          role: input.role ?? existing.role,
          host: input.host !== undefined ? input.host : existing.host,
          port: input.port !== undefined ? input.port : existing.port,
          databaseName: input.databaseName !== undefined ? input.databaseName : existing.databaseName,
          defaultSchema: input.defaultSchema !== undefined ? input.defaultSchema : existing.defaultSchema,
          description: input.description !== undefined ? input.description : existing.description,
          extraParams: input.extraParams !== undefined ? input.extraParams : existing.extraParams,
          authType: input.authType ?? existing.authType,
          username: input.username !== undefined ? input.username : existing.username,
          secretRefKey: nextSecretRefKey,
          sslEnabled: input.sslEnabled !== undefined ? input.sslEnabled : existing.sslEnabled,
          timeoutSeconds: input.timeoutSeconds ?? existing.timeoutSeconds,
          poolSize: input.poolSize ?? existing.poolSize,
          environment: input.environment ?? existing.environment,
          owner: input.owner ?? existing.owner,
          status: input.status ?? existing.status,
          updatedBy: actorEmail,
          updatedAt: new Date(),
        })
        .where(eq(connections.id, id))
        .returning();
      return row;
    });

    return {
      id: updated.id,
      tenantId: updated.tenantId,
      code: updated.code,
      name: updated.name,
      type: updated.type,
      role: updated.role,
      host: updated.host,
      port: updated.port,
      databaseName: updated.databaseName,
      defaultSchema: updated.defaultSchema,
      description: updated.description,
      extraParams: updated.extraParams ?? {},
      authType: updated.authType,
      username: updated.username,
      hasSecret: Boolean(updated.secretRefKey),
      secretRefKey: null,
      sslEnabled: updated.sslEnabled,
      timeoutSeconds: updated.timeoutSeconds,
      poolSize: updated.poolSize,
      environment: updated.environment,
      owner: updated.owner,
      updatedBy: updated.updatedBy,
      status: updated.status,
      lastTestedAt: updated.lastTestedAt ? updated.lastTestedAt.toISOString() : null,
      lastTestMessage: updated.lastTestMessage,
      latencyMs: updated.latencyMs,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  } catch (err) {
    if (err instanceof SecretConfigurationError) {
      throw err;
    }
    throw sanitizeErr('updateConnectionRecord', err);
  }
}

// ---------- Component Registry ----------

export async function listRegistryComponents() {
  try {
    const dbRows = await db.select().from(etlComponents);
    const disabledIds = new Set(dbRows.filter((r) => !r.enabled).map((r) => r.id));
    return COMPONENT_REGISTRY.filter((c) => !disabledIds.has(c.id));
  } catch {
    return COMPONENT_REGISTRY;
  }
}

export async function seedRegistryComponentsIfEmpty() {
  try {
    const existing = await db.select({ count: sql<number>`count(*)::int` }).from(etlComponents);
    if ((existing[0]?.count ?? 0) > 0) return;
    for (const comp of COMPONENT_REGISTRY) {
      await db
        .insert(etlComponents)
        .values({
          id: comp.id,
          category: comp.category,
          displayName: comp.name,
          shortDescription: comp.shortDescription,
          engineType: comp.runtimeKey ?? 'declarative',
          supportedDrivers: comp.supportedDrivers ?? [],
          configSchemaJson: { fields: comp.configFields, defaultConfig: comp.defaultConfig },
          enabled: true,
        })
        .onConflictDoNothing();
    }
  } catch (err) {
    console.warn('[enterprise-repo] Component registry seed skipped:', err instanceof Error ? err.message : err);
  }
}

// ---------- Runtime Update Checks, History & Notifications ----------

export async function recordRuntimeCheck(entry: {
  componentId: string;
  packageName: string;
  installedVersion: string | null;
  latestVersion: string | null;
  availableVersions: string[];
  releaseDate: string | null;
  releaseSummary: string | null;
  updateAvailable: boolean;
  checkError: string | null;
}) {
  try {
    const [row] = await db.insert(runtimeUpdateChecks).values(entry).returning();
    return row;
  } catch (err) {
    throw sanitizeErr('recordRuntimeCheck', err);
  }
}

export async function getLatestRuntimeChecksMap() {
  try {
    const rows = await db
      .select()
      .from(runtimeUpdateChecks)
      .orderBy(desc(runtimeUpdateChecks.checkedAt))
      .limit(100);
    const map = new Map<string, typeof rows[number]>();
    for (const r of rows) {
      if (!map.has(r.componentId)) map.set(r.componentId, r);
    }
    return map;
  } catch {
    return new Map();
  }
}

export async function recordRuntimeHistory(entry: {
  componentId: string;
  packageName: string;
  action: 'check' | 'stage_upgrade' | 'approve_upgrade' | 'rollback' | 'failed';
  fromVersion: string | null;
  toVersion: string | null;
  status: 'succeeded' | 'pending_approval' | 'failed' | 'rolled_back';
  message: string;
  actorEmail: string;
}) {
  try {
    const [row] = await db.insert(runtimeUpdateHistory).values(entry).returning();
    return {
      ...row,
      createdAt: row.createdAt.toISOString(),
    };
  } catch (err) {
    throw sanitizeErr('recordRuntimeHistory', err);
  }
}

export async function listRuntimeHistory(componentId?: string) {
  try {
    const rows = componentId
      ? await db
          .select()
          .from(runtimeUpdateHistory)
          .where(eq(runtimeUpdateHistory.componentId, componentId))
          .orderBy(desc(runtimeUpdateHistory.createdAt))
          .limit(50)
      : await db.select().from(runtimeUpdateHistory).orderBy(desc(runtimeUpdateHistory.createdAt)).limit(50);
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  } catch (err) {
    throw sanitizeErr('listRuntimeHistory', err);
  }
}

export async function upsertRuntimeNotification(entry: {
  componentId: string;
  packageName: string;
  installedVersion: string | null;
  latestVersion: string;
  releaseDate: string | null;
  releaseNotes: string;
  isSecurityUpdate: boolean;
}) {
  try {
    const existing = await db
      .select()
      .from(runtimeNotifications)
      .where(
        and(
          eq(runtimeNotifications.componentId, entry.componentId),
          eq(runtimeNotifications.latestVersion, entry.latestVersion),
        ),
      )
      .limit(1);
    if (existing.length > 0) return existing[0];
    const [created] = await db.insert(runtimeNotifications).values(entry).returning();
    return created;
  } catch (err) {
    throw sanitizeErr('upsertRuntimeNotification', err);
  }
}

export async function listRuntimeNotifications() {
  try {
    const rows = await db
      .select()
      .from(runtimeNotifications)
      .orderBy(desc(runtimeNotifications.createdAt))
      .limit(50);
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  } catch (err) {
    throw sanitizeErr('listRuntimeNotifications', err);
  }
}

export async function updateRuntimeNotificationStatus(
  id: number,
  status: 'unread' | 'reviewed' | 'approved' | 'dismissed',
  installedVersion?: string | null,
) {
  try {
    const [updated] = await db
      .update(runtimeNotifications)
      .set(installedVersion === undefined ? { status } : { status, installedVersion })
      .where(eq(runtimeNotifications.id, id))
      .returning();
    return updated ? { ...updated, createdAt: updated.createdAt.toISOString() } : null;
  } catch (err) {
    throw sanitizeErr('updateRuntimeNotificationStatus', err);
  }
}

// ---------- Visual Pipeline Graphs ----------

export async function getPipelineGraph(pipelineId: number) {
  try {
    const [row] = await db
      .select()
      .from(pipelineGraphs)
      .where(eq(pipelineGraphs.pipelineId, pipelineId))
      .limit(1);
    if (!row) return null;
    return {
      pipelineId: row.pipelineId,
      tenantId: row.tenantId,
      nodes: row.nodesJson,
      edges: row.edgesJson,
      viewport: row.viewportJson,
      executionPlan: row.executionPlanJson,
      validation: row.validationJson,
      versionNumber: row.versionNumber,
      updatedBy: row.updatedBy,
      updatedAt: row.updatedAt.toISOString(),
    };
  } catch (err) {
    throw sanitizeErr('getPipelineGraph', err);
  }
}

export async function savePipelineGraph(input: {
  pipelineId: number;
  nodes: PipelineNodeDef[];
  edges: PipelineEdgeDef[];
  viewport?: { x: number; y: number; zoom: number };
  actorEmail: string;
}) {
  try {
    const [pipeline] = await db
      .select()
      .from(pipelines)
      .where(eq(pipelines.id, input.pipelineId))
      .limit(1);
    if (!pipeline) return null;

    const validation = validatePipelineGraph({ nodes: input.nodes, edges: input.edges });
    const plan = validation.valid
      ? compileExecutionPlan({ nodes: input.nodes, edges: input.edges })
      : null;

    const [existing] = await db
      .select()
      .from(pipelineGraphs)
      .where(eq(pipelineGraphs.pipelineId, input.pipelineId))
      .limit(1);

    const nextVersion = existing ? existing.versionNumber + 1 : 1;

    const [saved] = existing
      ? await db
          .update(pipelineGraphs)
          .set({
            nodesJson: input.nodes as unknown as Array<Record<string, unknown>>,
            edgesJson: input.edges as unknown as Array<Record<string, unknown>>,
            viewportJson: (input.viewport ?? existing.viewportJson) as Record<string, unknown>,
            executionPlanJson: (plan ?? {}) as unknown as Record<string, unknown>,
            validationJson: validation as unknown as Record<string, unknown>,
            versionNumber: nextVersion,
            updatedBy: input.actorEmail,
            updatedAt: new Date(),
          })
          .where(eq(pipelineGraphs.pipelineId, input.pipelineId))
          .returning()
      : await db
          .insert(pipelineGraphs)
          .values({
            pipelineId: input.pipelineId,
            tenantId: pipeline.tenantId,
            nodesJson: input.nodes as unknown as Array<Record<string, unknown>>,
            edgesJson: input.edges as unknown as Array<Record<string, unknown>>,
            viewportJson: (input.viewport ?? { x: 0, y: 0, zoom: 1 }) as Record<string, unknown>,
            executionPlanJson: (plan ?? {}) as unknown as Record<string, unknown>,
            validationJson: validation as unknown as Record<string, unknown>,
            versionNumber: 1,
            updatedBy: input.actorEmail,
          })
          .returning();

    // Keep summary references on pipelines aligned with active source/destination object nodes
    const activeSources = input.nodes.filter((n) => !n.disabled && n.category === 'sources' && String(n.config.table ?? '').trim());
    const activeDestinations = input.nodes.filter((n) => !n.disabled && n.category === 'destinations' && String(n.config.table ?? '').trim());
    const pipelinePatch: Partial<typeof pipelines.$inferInsert> = { updatedAt: new Date() };
    if (activeSources.length > 0) {
      const firstSrc = activeSources[0];
      const firstSrcConn = Number(firstSrc.config.connectionId);
      pipelinePatch.sourceConnectionId = Number.isInteger(firstSrcConn) && firstSrcConn > 0 ? firstSrcConn : pipeline.sourceConnectionId;
      pipelinePatch.sourceTable = activeSources
        .map((n) => {
          const schema = String(n.config.schema ?? '').trim();
          const table = String(n.config.table ?? '').trim();
          return schema ? `${schema}.${table}` : table;
        })
        .join(', ')
        .slice(0, 200);
    }
    if (activeDestinations.length > 0) {
      const firstDst = activeDestinations[0];
      const firstDstConn = Number(firstDst.config.connectionId);
      pipelinePatch.destinationConnectionId = Number.isInteger(firstDstConn) && firstDstConn > 0 ? firstDstConn : pipeline.destinationConnectionId;
      pipelinePatch.destinationTable = activeDestinations
        .map((n) => {
          const schema = String(n.config.schema ?? '').trim();
          const table = String(n.config.table ?? '').trim();
          return schema ? `${schema}.${table}` : table;
        })
        .join(', ')
        .slice(0, 200);
    }
    if (Object.keys(pipelinePatch).length > 1) {
      await db.update(pipelines).set(pipelinePatch).where(eq(pipelines.id, input.pipelineId));
    }

    return {
      graph: {
        pipelineId: saved.pipelineId,
        tenantId: saved.tenantId,
        nodes: saved.nodesJson,
        edges: saved.edgesJson,
        viewport: saved.viewportJson,
        executionPlan: saved.executionPlanJson,
        validation: saved.validationJson,
        versionNumber: saved.versionNumber,
        updatedBy: saved.updatedBy,
        updatedAt: saved.updatedAt.toISOString(),
      },
      validation,
      executionPlan: plan,
    };
  } catch (err) {
    throw sanitizeErr('savePipelineGraph', err);
  }
}

// ---------- Pipeline Schedules ----------

export async function getPipelineSchedule(pipelineId: number) {
  try {
    const [row] = await db
      .select()
      .from(pipelineSchedules)
      .where(eq(pipelineSchedules.pipelineId, pipelineId))
      .limit(1);
    return row
      ? {
          ...row,
          lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
          updatedAt: row.updatedAt.toISOString(),
        }
      : null;
  } catch (err) {
    throw sanitizeErr('getPipelineSchedule', err);
  }
}

export async function listPipelineSchedules(tenantId?: number, scope?: TenantScopeFilter) {
  try {
    const scopeCondition = scope
      ? buildTenantScopeCondition(pipelineSchedules.tenantId, scope, tenantId)
      : tenantId
        ? eq(pipelineSchedules.tenantId, tenantId)
        : undefined;
    const pipeScopeCondition = scope
      ? buildTenantScopeCondition(pipelines.tenantId, scope, tenantId)
      : tenantId
        ? eq(pipelines.tenantId, tenantId)
        : undefined;
    const pipeRows = await db
      .select({
        id: pipelines.id,
        code: pipelines.code,
        name: pipelines.name,
        tenantId: pipelines.tenantId,
        lastExecutedAt: pipelines.lastExecutedAt,
        lastExecutionStatus: pipelines.lastExecutionStatus,
      })
      .from(pipelines)
      .where(pipeScopeCondition);
    const pipeMap = new Map(pipeRows.map((p) => [p.id, p]));
    const rows = await db
      .select()
      .from(pipelineSchedules)
      .where(scopeCondition)
      .orderBy(desc(pipelineSchedules.updatedAt));

    return rows.map((r) => {
      const p = pipeMap.get(r.pipelineId);
      return {
        ...r,
        pipelineCode: p?.code,
        pipelineName: p?.name,
        lastRunAt: p?.lastExecutedAt ? p.lastExecutedAt.toISOString() : null,
        lastRunStatus: p?.lastExecutionStatus ?? null,
        lastSyncedAt: r.lastSyncedAt ? r.lastSyncedAt.toISOString() : null,
        updatedAt: r.updatedAt.toISOString(),
      };
    });
  } catch (err) {
    throw sanitizeErr('listPipelineSchedules', err);
  }
}

export async function getPipelineScheduleById(id: number) {
  try {
    const [row] = await db
      .select()
      .from(pipelineSchedules)
      .where(eq(pipelineSchedules.id, id))
      .limit(1);
    if (!row) return null;
    const [pipe] = await db
      .select({
        id: pipelines.id,
        code: pipelines.code,
        name: pipelines.name,
        lastExecutedAt: pipelines.lastExecutedAt,
        lastExecutionStatus: pipelines.lastExecutionStatus,
      })
      .from(pipelines)
      .where(eq(pipelines.id, row.pipelineId))
      .limit(1);
    return {
      ...row,
      pipelineCode: pipe?.code,
      pipelineName: pipe?.name,
      lastRunAt: pipe?.lastExecutedAt ? pipe.lastExecutedAt.toISOString() : null,
      lastRunStatus: pipe?.lastExecutionStatus ?? null,
      lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  } catch (err) {
    throw sanitizeErr('getPipelineScheduleById', err);
  }
}

export async function updatePipelineScheduleEnabled(
  id: number,
  enabled: boolean,
  actorEmail: string,
) {
  try {
    const [existing] = await db
      .select()
      .from(pipelineSchedules)
      .where(eq(pipelineSchedules.id, id))
      .limit(1);
    if (!existing) return null;

    const effectiveEnabled = enabled && existing.mode !== 'manual';
    const [updated] = await db
      .update(pipelineSchedules)
      .set({
        enabled: effectiveEnabled,
        updatedBy: actorEmail,
        updatedAt: new Date(),
      })
      .where(eq(pipelineSchedules.id, id))
      .returning();

    const [pipe] = await db
      .select({ id: pipelines.id, status: pipelines.status, code: pipelines.code, name: pipelines.name })
      .from(pipelines)
      .where(eq(pipelines.id, existing.pipelineId))
      .limit(1);

    if (pipe) {
      await db
        .update(pipelines)
        .set({
          status: effectiveEnabled ? 'scheduled' : pipe.status === 'scheduled' ? 'published' : pipe.status,
          updatedAt: new Date(),
        })
        .where(eq(pipelines.id, pipe.id));
    }

    return {
      ...updated,
      pipelineCode: pipe?.code,
      pipelineName: pipe?.name,
      lastSyncedAt: updated.lastSyncedAt ? updated.lastSyncedAt.toISOString() : null,
      updatedAt: updated.updatedAt.toISOString(),
    };
  } catch (err) {
    throw sanitizeErr('updatePipelineScheduleEnabled', err);
  }
}

export async function savePipelineSchedule(
  pipelineId: number,
  input: {
    mode: 'manual' | 'one_time' | 'interval' | 'cron' | 'daily' | 'weekly' | 'monthly';
    enabled: boolean;
    cronExpression?: string | null;
    intervalMinutes?: number | null;
    runAtTime?: string | null;
    dayOfWeek?: number | null;
    dayOfMonth?: number | null;
    oneTimeAt?: string | null;
    timezone: string;
    startDate?: string | null;
    endDate?: string | null;
    retryCount: number;
    retryDelaySeconds: number;
    maxConcurrentRuns: number;
    timeoutSeconds: number;
    catchup: boolean;
    backfillEnabled: boolean;
  },
  actorEmail: string,
) {
  try {
    const [pipeline] = await db.select().from(pipelines).where(eq(pipelines.id, pipelineId)).limit(1);
    if (!pipeline) return null;

    const compiledCron = compileScheduleToCron({
      mode: input.mode,
      enabled: input.enabled,
      timezone: input.timezone,
      cronExpression: input.cronExpression ?? null,
      intervalMinutes: input.intervalMinutes ?? null,
      runAtTime: input.runAtTime ?? null,
      dayOfWeek: input.dayOfWeek ?? null,
      dayOfMonth: input.dayOfMonth ?? null,
      oneTimeAt: input.oneTimeAt ?? null,
      startDate: input.startDate ?? null,
      endDate: input.endDate ?? null,
      retryCount: input.retryCount,
      retryDelaySeconds: input.retryDelaySeconds,
      maxConcurrentRuns: input.maxConcurrentRuns,
      timeoutSeconds: input.timeoutSeconds,
      catchup: input.catchup,
      backfillEnabled: input.backfillEnabled,
    });

    const airflowDagId = `meridian_t${pipeline.tenantId}_${pipeline.code.toLowerCase()}`;
    const [existing] = await db
      .select()
      .from(pipelineSchedules)
      .where(eq(pipelineSchedules.pipelineId, pipelineId))
      .limit(1);

    const payload = {
      tenantId: pipeline.tenantId,
      pipelineId,
      mode: input.mode,
      enabled: input.enabled && input.mode !== 'manual',
      cronExpression: compiledCron,
      intervalMinutes: input.intervalMinutes ?? null,
      runAtTime: input.runAtTime ?? null,
      dayOfWeek: input.dayOfWeek ?? null,
      dayOfMonth: input.dayOfMonth ?? null,
      oneTimeAt: input.oneTimeAt ?? null,
      timezone: input.timezone,
      startDate: input.startDate ?? null,
      endDate: input.endDate ?? null,
      retryCount: input.retryCount,
      retryDelaySeconds: input.retryDelaySeconds,
      maxConcurrentRuns: input.maxConcurrentRuns,
      timeoutSeconds: input.timeoutSeconds,
      catchup: input.catchup,
      backfillEnabled: input.backfillEnabled,
      airflowDagId,
      updatedBy: actorEmail,
      updatedAt: new Date(),
    };

    const [saved] = existing
      ? await db
          .update(pipelineSchedules)
          .set(payload)
          .where(eq(pipelineSchedules.pipelineId, pipelineId))
          .returning()
      : await db.insert(pipelineSchedules).values(payload).returning();

    // Keep pipelines.scheduleCron in sync for backward compatibility
    await db
      .update(pipelines)
      .set({
        scheduleCron: compiledCron,
        status: payload.enabled ? 'scheduled' : pipeline.status === 'scheduled' ? 'published' : pipeline.status,
        updatedAt: new Date(),
      })
      .where(eq(pipelines.id, pipelineId));

    return {
      ...saved,
      pipelineCode: pipeline.code,
      pipelineName: pipeline.name,
      lastSyncedAt: saved.lastSyncedAt ? saved.lastSyncedAt.toISOString() : null,
      updatedAt: saved.updatedAt.toISOString(),
    };
  } catch (err) {
    throw sanitizeErr('savePipelineSchedule', err);
  }
}

export async function deletePipelineSchedule(id: number) {
  try {
    const [existing] = await db
      .select()
      .from(pipelineSchedules)
      .where(eq(pipelineSchedules.id, id))
      .limit(1);
    if (!existing) return null;

    await db.transaction(async (tx) => {
      await tx
        .delete(entityTags)
        .where(and(eq(entityTags.entityType, 'schedule'), eq(entityTags.entityId, id)));
      await tx.delete(pipelineSchedules).where(eq(pipelineSchedules.id, id));
      const [pipe] = await tx
        .select({ id: pipelines.id, status: pipelines.status })
        .from(pipelines)
        .where(eq(pipelines.id, existing.pipelineId))
        .limit(1);
      if (pipe) {
        await tx
          .update(pipelines)
          .set({
            scheduleCron: null,
            status: pipe.status === 'scheduled' ? 'published' : pipe.status,
            updatedAt: new Date(),
          })
          .where(eq(pipelines.id, pipe.id));
      }
    });

    return existing;
  } catch (err) {
    throw sanitizeErr('deletePipelineSchedule', err);
  }
}

// ---------- Node Executions & Cancel ----------

export async function listNodeExecutions(executionId: number) {
  try {
    const rows = await db
      .select()
      .from(nodeExecutions)
      .where(eq(nodeExecutions.executionId, executionId))
      .orderBy(nodeExecutions.startedAt);
    return rows.map((r) => ({
      ...r,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
    }));
  } catch (err) {
    throw sanitizeErr('listNodeExecutions', err);
  }
}

const REMOVABLE_EXECUTION_STATUSES = new Set(['queued', 'pending']);

async function refreshPipelineLastExecution(pipelineId: number) {
  const [latest] = await db
    .select({
      status: pipelineExecutions.status,
      startedAt: pipelineExecutions.startedAt,
    })
    .from(pipelineExecutions)
    .where(eq(pipelineExecutions.pipelineId, pipelineId))
    .orderBy(desc(pipelineExecutions.startedAt))
    .limit(1);

  await db
    .update(pipelines)
    .set({
      lastExecutionStatus: latest?.status ?? null,
      lastExecutedAt: latest?.startedAt ?? null,
      updatedAt: new Date(),
    })
    .where(eq(pipelines.id, pipelineId));
}

export async function cancelExecutionRecord(executionId: number, actorEmail: string) {
  try {
    const [existing] = await db
      .select()
      .from(pipelineExecutions)
      .where(eq(pipelineExecutions.id, executionId))
      .limit(1);
    if (!existing) return null;
    if (['succeeded', 'failed', 'cancelled', 'timed_out', 'partially_succeeded'].includes(existing.status)) {
      return existing;
    }
    const finishedAt = new Date();
    const [updated] = await db
      .update(pipelineExecutions)
      .set({
        status: 'cancelled',
        currentStage: 'cancelled_by_user',
        errorMessage: `Cancelled by ${actorEmail}.`,
        finishedAt,
      })
      .where(eq(pipelineExecutions.id, executionId))
      .returning();

    await db
      .update(executionJobs)
      .set({
        status: 'cancelled',
        leaseToken: null,
        leaseExpiresAt: null,
        lastError: `Cancelled by ${actorEmail}.`,
        updatedAt: finishedAt,
      })
      .where(and(eq(executionJobs.executionId, executionId), or(eq(executionJobs.status, 'queued'), eq(executionJobs.status, 'claimed'))));

    await db
      .update(pipelines)
      .set({
        lastExecutionStatus: 'cancelled',
        updatedAt: finishedAt,
      })
      .where(eq(pipelines.id, existing.pipelineId));

    return updated;
  } catch (err) {
    throw sanitizeErr('cancelExecutionRecord', err);
  }
}

export async function deleteQueuedExecution(executionId: number) {
  try {
    const [existing] = await db
      .select()
      .from(pipelineExecutions)
      .where(eq(pipelineExecutions.id, executionId))
      .limit(1);
    if (!existing) return { ok: false as const, reason: 'not_found' as const };
    if (!REMOVABLE_EXECUTION_STATUSES.has(existing.status)) {
      return { ok: false as const, reason: 'not_queued' as const, status: existing.status };
    }

    await db.transaction(async (tx) => {
      await tx
        .delete(entityTags)
        .where(and(eq(entityTags.entityType, 'execution'), eq(entityTags.entityId, executionId)));
      await tx.delete(pipelineExecutions).where(eq(pipelineExecutions.id, executionId));
    });

    await refreshPipelineLastExecution(existing.pipelineId);
    return { ok: true as const, execution: existing };
  } catch (err) {
    throw sanitizeErr('deleteQueuedExecution', err);
  }
}

// ---------- Quarantine & Idempotent Targeted Reprocessing ----------

export async function listQuarantinedRecords(filters: {
  tenantId?: number;
  scope?: TenantScopeFilter;
  pipelineId?: number;
  status?: string;
  errorCode?: string;
  search?: string;
  limit?: number;
}) {
  try {
    const whereClauses = [];
    const scopeClause = filters.scope
      ? buildTenantScopeCondition(quarantinedRecords.tenantId, filters.scope, filters.tenantId)
      : filters.tenantId
        ? eq(quarantinedRecords.tenantId, filters.tenantId)
        : undefined;
    if (scopeClause) whereClauses.push(scopeClause);
    if (filters.pipelineId) whereClauses.push(eq(quarantinedRecords.pipelineId, filters.pipelineId));
    if (filters.status) whereClauses.push(eq(quarantinedRecords.status, filters.status));
    if (filters.errorCode) whereClauses.push(eq(quarantinedRecords.errorCode, filters.errorCode));

    const tenantRows = await db.select({ id: tenants.id, name: tenants.name }).from(tenants);
    const tenantMap = new Map(tenantRows.map((t) => [t.id, t.name]));
    const pipeRows = await db.select({ id: pipelines.id, code: pipelines.code, name: pipelines.name }).from(pipelines);
    const pipeMap = new Map(pipeRows.map((p) => [p.id, p]));
    const execRows = await db.select({ id: pipelineExecutions.id, code: pipelineExecutions.executionCode }).from(pipelineExecutions);
    const execMap = new Map(execRows.map((e) => [e.id, e.code]));

    const rows = await db
      .select()
      .from(quarantinedRecords)
      .where(whereClauses.length > 0 ? and(...whereClauses) : undefined)
      .orderBy(desc(quarantinedRecords.detectedAt))
      .limit(filters.limit ?? 200);

    const filtered = rows.filter((r) => {
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const hit =
          r.businessKey.toLowerCase().includes(q) ||
          r.errorMessage.toLowerCase().includes(q) ||
          r.sourceTable.toLowerCase().includes(q) ||
          r.failedRule.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

    return filtered.map((r) => ({
      id: r.id,
      tenantId: r.tenantId,
      tenantName: tenantMap.get(r.tenantId),
      pipelineId: r.pipelineId,
      pipelineCode: pipeMap.get(r.pipelineId)?.code,
      pipelineName: pipeMap.get(r.pipelineId)?.name,
      pipelineVersion: r.pipelineVersion,
      executionId: r.executionId,
      executionCode: r.executionId ? execMap.get(r.executionId) : undefined,
      sourceComponentId: r.sourceComponentId,
      sourceConnectionId: r.sourceConnectionId,
      sourceTable: r.sourceTable,
      destinationTable: r.destinationTable,
      businessKey: r.businessKey,
      originalPayload: r.originalPayload,
      correctedPayload: r.correctedPayload,
      originalDataTypes: r.originalDataTypes,
      expectedDataTypes: r.expectedDataTypes,
      errors: r.errorsJson as unknown as RowValidationError[],
      errorCode: r.errorCode,
      errorMessage: r.errorMessage,
      failedRule: r.failedRule,
      status: r.status,
      detectedAt: r.detectedAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      corrections: [],
      reprocessingHistory: [],
    }));
  } catch (err) {
    throw sanitizeErr('listQuarantinedRecords', err);
  }
}

export async function getQuarantinedRecordById(id: number) {
  try {
    const [row] = await db
      .select()
      .from(quarantinedRecords)
      .where(eq(quarantinedRecords.id, id))
      .limit(1);
    if (!row) return null;

    const corrections = await db
      .select()
      .from(quarantinedRecordCorrections)
      .where(eq(quarantinedRecordCorrections.quarantinedRecordId, id))
      .orderBy(desc(quarantinedRecordCorrections.createdAt));

    const history = await db
      .select()
      .from(recordReprocessingHistory)
      .where(eq(recordReprocessingHistory.quarantinedRecordId, id))
      .orderBy(desc(recordReprocessingHistory.processedAt));

    return {
      id: row.id,
      tenantId: row.tenantId,
      pipelineId: row.pipelineId,
      pipelineVersion: row.pipelineVersion,
      executionId: row.executionId,
      sourceComponentId: row.sourceComponentId,
      sourceConnectionId: row.sourceConnectionId,
      sourceTable: row.sourceTable,
      destinationTable: row.destinationTable,
      businessKey: row.businessKey,
      originalPayload: row.originalPayload,
      correctedPayload: row.correctedPayload,
      originalDataTypes: row.originalDataTypes,
      expectedDataTypes: row.expectedDataTypes,
      errors: row.errorsJson as unknown as RowValidationError[],
      errorCode: row.errorCode,
      errorMessage: row.errorMessage,
      failedRule: row.failedRule,
      status: row.status,
      detectedAt: row.detectedAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      corrections: corrections.map((c) => ({
        id: c.id,
        quarantinedRecordId: c.quarantinedRecordId,
        correctedPayload: c.correctedPayload,
        changedFields: c.changedFieldsJson,
        note: c.note,
        actorEmail: c.actorEmail,
        createdAt: c.createdAt.toISOString(),
      })),
      reprocessingHistory: history.map((h) => ({
        id: h.id,
        quarantinedRecordId: h.quarantinedRecordId,
        strategy: h.strategy,
        idempotencyKey: h.idempotencyKey,
        status: h.status,
        rowsAffected: h.rowsAffected,
        message: h.message,
        actorEmail: h.actorEmail,
        processedAt: h.processedAt.toISOString(),
      })),
    };
  } catch (err) {
    throw sanitizeErr('getQuarantinedRecordById', err);
  }
}

export async function correctQuarantinedRecord(
  id: number,
  correctedPayload: Record<string, unknown>,
  note: string,
  actorEmail: string,
  markStatus?: 'corrected' | 'ready_for_reprocessing' | 'ignored',
) {
  try {
    const [existing] = await db
      .select()
      .from(quarantinedRecords)
      .where(eq(quarantinedRecords.id, id))
      .limit(1);
    if (!existing) return null;

    const baseline = existing.correctedPayload ?? existing.originalPayload;
    const diff = buildCorrectionDiff(baseline, correctedPayload);

    // Re-validate expected types without mutating originalPayload
    const validationErrors: RowValidationError[] = [];
    for (const [column, expectedType] of Object.entries(existing.expectedDataTypes ?? {})) {
      const normalized = expectedType.toUpperCase().split('(')[0] as ExpectedFieldRule['expectedType'];
      const rule: ExpectedFieldRule = {
        column,
        expectedType: normalized,
      };
      const err = validateFieldValue(correctedPayload[column], rule);
      if (err) validationErrors.push(err);
    }

    const nextStatus =
      markStatus ?? (validationErrors.length === 0 ? 'ready_for_reprocessing' : 'corrected');

    await db.insert(quarantinedRecordCorrections).values({
      quarantinedRecordId: id,
      tenantId: existing.tenantId,
      correctedPayload,
      changedFieldsJson: diff,
      note,
      actorEmail,
    });

    await db
      .update(quarantinedRecords)
      .set({
        // originalPayload is intentionally immutable!
        correctedPayload,
        status: nextStatus,
        updatedAt: new Date(),
      })
      .where(eq(quarantinedRecords.id, id));

    return {
      record: await getQuarantinedRecordById(id),
      validationErrors,
      diff,
    };
  } catch (err) {
    throw sanitizeErr('correctQuarantinedRecord', err);
  }
}

export async function reprocessQuarantinedRecord(
  id: number,
  strategy: 'insert' | 'upsert_merge',
  actorEmail: string,
) {
  try {
    const [existing] = await db
      .select()
      .from(quarantinedRecords)
      .where(eq(quarantinedRecords.id, id))
      .limit(1);
    if (!existing) return null;

    const prior = await db
      .select({ key: recordReprocessingHistory.idempotencyKey })
      .from(recordReprocessingHistory)
      .where(
        and(
          eq(recordReprocessingHistory.quarantinedRecordId, id),
          eq(recordReprocessingHistory.status, 'succeeded'),
        ),
      );

    const payload = existing.correctedPayload ?? existing.originalPayload;
    const plan = planIdempotentReprocessing({
      quarantinedRecordId: existing.id,
      businessKey: existing.businessKey,
      originalPayload: existing.originalPayload,
      correctedPayload: payload,
      existingDestinationKeys: new Set(prior.map((p) => p.key)),
      rules: Object.entries(existing.expectedDataTypes ?? {}).map(([column, expectedType]) => ({
        column,
        expectedType: expectedType.toUpperCase().split('(')[0] as ExpectedFieldRule['expectedType'],
      })),
    });

    if (!plan.canReprocess) {
      await db
        .update(quarantinedRecords)
        .set({ status: 'failed_again', updatedAt: new Date() })
        .where(eq(quarantinedRecords.id, id));
      return {
        ok: false,
        reason: plan.reason,
        validationErrors: plan.validationErrors,
        record: await getQuarantinedRecordById(id),
      };
    }

    const workerUrl = process.env['ETL_WORKER_API_URL']?.trim();
    const workerToken = process.env['ETL_WORKER_API_TOKEN']?.trim();
    if (!workerUrl || !workerToken) {
      await db
        .insert(recordReprocessingHistory)
        .values({
          quarantinedRecordId: id,
          tenantId: existing.tenantId,
          strategy: strategy === 'insert' ? 'insert' : 'upsert_merge',
          idempotencyKey: `${plan.idempotencyKey}:pending`,
          status: 'pending_worker',
          rowsAffected: 0,
          message:
            'Validation passed, but ETL_WORKER_API_URL / ETL_WORKER_API_TOKEN is unset. Record remains unresolved until written by a live Python worker.',
          actorEmail,
        })
        .onConflictDoNothing();

      return {
        ok: false,
        status: 'worker_not_configured' as const,
        reason:
          'Destination write requires a configured Python ETL worker (ETL_WORKER_API_URL + ETL_WORKER_API_TOKEN). Record remains unresolved.',
        idempotencyKey: plan.idempotencyKey,
        record: await getQuarantinedRecordById(id),
      };
    }

    const res = await fetch(`${workerUrl.replace(/\/+$/, '')}/v2/quarantine/reprocess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${workerToken}`,
      },
      body: JSON.stringify({
        quarantinedRecordId: id,
        tenantId: existing.tenantId,
        pipelineId: existing.pipelineId,
        destinationTable: existing.destinationTable,
        businessKey: existing.businessKey,
        strategy: strategy === 'insert' ? 'insert' : 'upsert_merge',
        idempotencyKey: plan.idempotencyKey,
        correctedPayload: payload,
      }),
      signal: AbortSignal.timeout(10000),
    });

    const body = (await res.json().catch(() => ({}))) as {
      applied?: boolean;
      status?: string;
      message?: string;
    };

    const applied = res.ok && body.applied === true;
    await db
      .insert(recordReprocessingHistory)
      .values({
        quarantinedRecordId: id,
        tenantId: existing.tenantId,
        strategy: strategy === 'insert' ? 'insert' : 'upsert_merge',
        idempotencyKey: applied ? plan.idempotencyKey : `${plan.idempotencyKey}:${Date.now()}`,
        status: applied ? 'succeeded' : body.status ?? 'failed',
        rowsAffected: applied ? 1 : 0,
        message:
          body.message ??
          (applied
            ? `Idempotent ${strategy} committed by Python worker.`
            : `Worker did not apply record (HTTP ${res.status}).`),
        actorEmail,
      })
      .onConflictDoNothing();

    if (applied) {
      await db
        .update(quarantinedRecords)
        .set({ status: 'resolved', updatedAt: new Date() })
        .where(eq(quarantinedRecords.id, id));
    }

    return {
      ok: applied,
      status: applied ? 'succeeded' : body.status ?? 'worker_not_applied',
      reason: applied
        ? undefined
        : body.message ??
          'Worker did not confirm destination commit. Record remains unresolved.',
      idempotencyKey: plan.idempotencyKey,
      record: await getQuarantinedRecordById(id),
    };
  } catch (err) {
    throw sanitizeErr('reprocessQuarantinedRecord', err);
  }
}

export async function getDataQualityReports(tenantId?: number, scope?: TenantScopeFilter) {
  try {
    const qRows = await listQuarantinedRecords({ tenantId, scope, limit: 500 });
    const dqScopeClause = scope
      ? buildTenantScopeCondition(dataQualityResults.tenantId, scope, tenantId)
      : tenantId
        ? eq(dataQualityResults.tenantId, tenantId)
        : undefined;
    const dRows = await db
      .select()
      .from(dataQualityResults)
      .where(dqScopeClause)
      .orderBy(desc(dataQualityResults.checkedAt))
      .limit(100);

    const byStatus: Record<string, number> = {};
    const byErrorCode: Record<string, number> = {};
    for (const r of qRows) {
      byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
      byErrorCode[r.errorCode] = (byErrorCode[r.errorCode] ?? 0) + 1;
    }

    const totalChecked = dRows.reduce((acc, r) => acc + r.rowsChecked, 0);
    const totalFailed = dRows.reduce((acc, r) => acc + r.rowsFailed, 0);

    return {
      totalQuarantined: qRows.length,
      openQuarantined: qRows.filter((r) => !['resolved', 'ignored'].includes(r.status)).length,
      resolvedQuarantined: qRows.filter((r) => r.status === 'resolved').length,
      byStatus,
      byErrorCode,
      totalRowsChecked: totalChecked,
      totalRowsFailed: totalFailed,
      qualityPassRate:
        totalChecked > 0 ? Number((((totalChecked - totalFailed) / totalChecked) * 100).toFixed(4)) : 100,
      recentResults: dRows.map((d) => ({ ...d, checkedAt: d.checkedAt.toISOString() })),
    };
  } catch (err) {
    throw sanitizeErr('getDataQualityReports', err);
  }
}
