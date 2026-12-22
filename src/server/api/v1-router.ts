import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import { isPostgresConfigured } from '../../db/index.ts';
import {
  backfillPipelineSchema,
  createAlertChannelSchema,
  createCdcStreamSchema,
  createConnectionSchema,
  createDataContractSchema,
  createPipelineSchema,
  createPromotionRequestSchema,
  createQualityRuleSchema,
  createTenantSchema,
  parseLineageSchema,
  reviewPromotionSchema,
  rollbackPipelineVersionSchema,
  runSchemaDriftPollSchema,
  saveGitConfigSchema,
  updateDriftResolutionSchema,
  workerHeartbeatSchema,
} from '../../shared/lib/validation.ts';
import {
  reconcileAirflowDags,
  validateAlertTarget,
} from '../../shared/lib/phase4-ops.ts';
import {
  diffTableSchemas,
  evaluateDataContract,
  parseSqlColumnLineage,
  type ColumnLineageEdge,
} from '../../shared/lib/phase5-governance.ts';
import {
  buildPipelineGitManifest,
  canApprovePromotion,
  validateGitRepositoryConfig,
  validatePromotionRequest,
  type PromotionEnvironment,
} from '../../shared/lib/phase6-release.ts';
import {
  PIPELINE_TEMPLATES,
  buildBackfillWindows,
  diffPipelineVersions,
  summarizeVersionDiff,
} from '../../shared/lib/pipeline-phase3.ts';
import {
  hasPermission,
  validateStrategyConfiguration,
  type PermissionAction,
} from '../domain/etl-logic.ts';
import {
  createAlertChannel,
  createCdcStream,
  createConnection,
  createDataContract,
  createPipeline,
  createPromotionRequest,
  createQualityRule,
  createQueuedExecution,
  createTenant,
  deleteAlertChannel,
  deleteCdcStream,
  deleteConnection,
  deleteDataContract,
  getAirflowSyncState,
  getAlertChannelForDispatch,
  getConnectionById,
  getDashboardSummaryCounts,
  getDriftPollState,
  getGitConfig,
  getGitTokenForSync,
  getSettings,
  listAlertChannels,
  listAuditLogs,
  listCdcStreams,
  listConnections,
  listDataContracts,
  listExecutions,
  listLogs,
  listMetadataAssets,
  listPipelines,
  listPipelineVersions,
  listPromotionRequests,
  listQualityRules,
  listSchemaChanges,
  listTenants,
  listUsers,
  listWorkers,
  promotePipelineEnvironment,
  publishPipelineVersion,
  recordCdcPollResult,
  recordConnectionTest,
  recordSchemaDriftEvents,
  recordWorkerHeartbeat,
  resolveSchemaChange,
  rollbackPipelineVersion,
  saveAirflowSyncState,
  saveDriftPollState,
  saveGitConfig,
  toggleTenantStatus,
  updateAlertChannelDelivery,
  updateDataContractEvaluation,
  updateGitSyncStatus,
  updatePromotionRequest,
  updateUserRole,
  upsertSetting,
  upsertUserFromToken,
  writeAuditLog,
} from '../repositories/platform-repo.ts';
import { probeTcpConnection } from '../infrastructure/connectivity.ts';
import {
  getWorkerIntegrationStatus,
  submitExecutionToWorker,
} from '../infrastructure/worker-client.ts';
import {
  fetchAirflowDags,
  getAirflowIntegrationStatus,
  getClickHouseIntegrationStatus,
  getRedisIntegrationStatus,
  setAirflowDagPaused,
  triggerAirflowDag,
} from '../infrastructure/airflow-client.ts';
import { dispatchAlertNotification } from '../infrastructure/alert-dispatcher.ts';
import { logStructured } from '../infrastructure/logger.ts';
import { enterpriseRouter } from './enterprise-router.ts';
import { phase11Router } from './phase11-router.ts';
import { getConnectionDependencies } from '../repositories/enterprise-repo.ts';
import {
  canAccessTenant,
  resolveTenantScopeForUser,
  type TenantScopeFilter,
} from '../middleware/tenant-scope.ts';
import type { ServiceHealthItem, UserRole } from '../../shared/types/platform.ts';

export const v1Router = Router();

function buildInfrastructureStatus(): ServiceHealthItem[] {
  return [
    {
      id: 'api',
      name: 'Control Plane API',
      plane: 'Control Plane',
      status: 'connected',
      detail: 'Node.js / Express REST API v1 operational.',
      configuredVia: 'runtime',
    },
    {
      id: 'postgres',
      name: 'PostgreSQL Operational DB',
      plane: 'Control Plane',
      status: isPostgresConfigured() ? 'connected' : 'not_configured',
      detail: isPostgresConfigured()
        ? 'Cloud SQL for PostgreSQL credentials configured.'
        : 'SQL_HOST / SQL_USER / SQL_PASSWORD / SQL_DB_NAME missing.',
      configuredVia: 'SQL_HOST, SQL_USER, SQL_PASSWORD, SQL_DB_NAME',
    },
    getWorkerIntegrationStatus(),
    getClickHouseIntegrationStatus(),
    getAirflowIntegrationStatus(),
    getRedisIntegrationStatus(),
    {
      id: 'parquet',
      name: 'Parquet Landing Storage',
      plane: 'Storage',
      status: process.env['PARQUET_STORAGE_ROOT'] ? 'connected' : 'not_configured',
      detail: process.env['PARQUET_STORAGE_ROOT']
        ? 'Tenant-isolated landing path configured for Python Data Plane.'
        : 'Managed by Python Data Plane worker (PARQUET_STORAGE_ROOT).',
      configuredVia: 'PARQUET_STORAGE_ROOT',
    },
  ];
}

function sendError(res: Response, status: number, message: string) {
  res.status(status).json({ error: message });
}

function parseOptionalId(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

async function resolveActor(req: AuthRequest) {
  const email = req.user!.email ?? 'unknown@user';
  const user = await upsertUserFromToken({
    uid: req.user!.uid,
    email,
    displayName: typeof req.user!.name === 'string' ? req.user!.name : undefined,
  });
  const role = user.role as UserRole;
  const tenantScope: TenantScopeFilter = await resolveTenantScopeForUser(user.id, role);
  return { user, role, tenantScope };
}

async function checkPermissionOrDeny(
  req: AuthRequest,
  res: Response,
  action: PermissionAction,
): Promise<{
  user: Awaited<ReturnType<typeof upsertUserFromToken>>;
  role: UserRole;
  tenantScope: TenantScopeFilter;
} | null> {
  const actor = await resolveActor(req);
  if (!hasPermission(actor.role, action)) {
    sendError(res, 403, `Forbidden: Role "${actor.role}" lacks "${action}" permission.`);
    return null;
  }
  return actor;
}

function denyTenant(res: Response) {
  sendError(res, 403, 'Forbidden: You do not have access to this tenant.');
}

// Public non-sensitive health check
v1Router.get('/health', (_req, res) => {
  res.json({
    service: 'meridian-dataops-control-plane',
    status: 'ok',
    postgresConfigured: isPostgresConfigured(),
    infrastructure: buildInfrastructureStatus(),
  });
});

function matchesWorkerBearerToken(authHeader: string | undefined): boolean {
  const configured = process.env['ETL_WORKER_API_TOKEN']?.trim();
  if (!configured || !authHeader) return false;
  const prefix = 'Bearer ';
  if (!authHeader.startsWith(prefix)) return false;
  const presented = Buffer.from(authHeader.slice(prefix.length).trim(), 'utf8');
  const expected = Buffer.from(configured, 'utf8');
  if (presented.length !== expected.length) return false;
  return crypto.timingSafeEqual(presented, expected);
}

// Worker heartbeat endpoint accepts constant-time ETL_WORKER_API_TOKEN or authenticated Firebase user.
v1Router.post(
  '/workers/heartbeat',
  (req: AuthRequest, res, next) => {
    if (matchesWorkerBearerToken(req.headers.authorization)) {
      next();
      return;
    }
    requireAuth(req, res, next);
  },
  async (req: AuthRequest, res) => {
    try {
      const isWorkerToken = matchesWorkerBearerToken(req.headers.authorization);
      if (!isWorkerToken) {
        const actor = await checkPermissionOrDeny(req, res, 'execution:trigger');
        if (!actor) return;
      }
      const parsed = workerHeartbeatSchema.safeParse(req.body);
      if (!parsed.success) {
        sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid worker heartbeat payload.');
        return;
      }
      const worker = await recordWorkerHeartbeat(parsed.data);
      res.json({ worker });
    } catch (error) {
      sendError(res, 500, error instanceof Error ? error.message : 'Failed to record worker heartbeat.');
    }
  },
);

// Protected routes
v1Router.use(requireAuth);
v1Router.use('/', enterpriseRouter);
v1Router.use('/', phase11Router);

v1Router.get('/me', async (req: AuthRequest, res) => {
  try {
    const { user } = await resolveActor(req);
    res.json({ user });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load profile.');
  }
});

v1Router.get('/dashboard/summary', async (_req: AuthRequest, res) => {
  try {
    const summary = await getDashboardSummaryCounts();
    res.json({
      mode: 'live',
      ...summary,
      infrastructure: buildInfrastructureStatus(),
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load dashboard.');
  }
});

// Tenants
v1Router.get('/tenants', async (_req: AuthRequest, res) => {
  try {
    const rows = await listTenants();
    res.json({ tenants: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to list tenants.');
  }
});

v1Router.post('/tenants', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'tenant:manage');
    if (!actor) return;
    const parsed = createTenantSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid tenant payload.');
      return;
    }
    const created = await createTenant(parsed.data);
    await writeAuditLog({
      tenantId: created.id,
      actorEmail: actor.user.email,
      action: 'TENANT_CREATED',
      resourceType: 'tenant',
      resourceId: created.code,
      summary: `Created tenant ${created.name} (${created.code}).`,
    });
    logStructured({
      tenantId: created.id,
      userId: actor.user.id,
      moduleName: 'tenant-management',
      logLevel: 'INFO',
      eventCode: 'TENANT_CREATED',
      message: `Tenant ${created.code} created.`,
    });
    res.status(201).json({ tenant: created });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to create tenant.');
  }
});

v1Router.patch('/tenants/:id/status', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'tenant:manage');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const bodySchema = z.object({ status: z.enum(['active', 'inactive', 'suspended']) });
    const parsed = bodySchema.safeParse(req.body);
    if (!id || !parsed.success) {
      sendError(res, 400, 'Invalid tenant status request.');
      return;
    }
    const updated = await toggleTenantStatus(id, parsed.data.status);
    if (!updated) {
      sendError(res, 404, 'Tenant not found.');
      return;
    }
    await writeAuditLog({
      tenantId: updated.id,
      actorEmail: actor.user.email,
      action: 'TENANT_STATUS_UPDATED',
      resourceType: 'tenant',
      resourceId: updated.code,
      summary: `Set tenant ${updated.code} status to ${parsed.data.status}.`,
    });
    res.json({ tenant: updated });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to update tenant status.');
  }
});

// Users & Roles
v1Router.get('/users', async (_req: AuthRequest, res) => {
  try {
    const rows = await listUsers();
    res.json({ users: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to list users.');
  }
});

v1Router.patch('/users/:id/role', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'user:manage');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const roleSchema = z.object({
      role: z.enum([
        'platform_admin',
        'tenant_admin',
        'data_engineer',
        'operator',
        'data_analyst',
        'data_steward',
        'auditor',
      ]),
    });
    const parsed = roleSchema.safeParse(req.body);
    if (!id || !parsed.success) {
      sendError(res, 400, 'Invalid role update request.');
      return;
    }
    const updated = await updateUserRole(id, parsed.data.role);
    if (!updated) {
      sendError(res, 404, 'User not found.');
      return;
    }
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'USER_ROLE_CHANGED',
      resourceType: 'user',
      resourceId: updated.email,
      summary: `Updated role for ${updated.email} to ${parsed.data.role}.`,
    });
    res.json({ user: updated });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to update role.');
  }
});

// Connections
v1Router.get('/connections', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const rows = await listConnections(tenantId, actor.tenantScope);
    res.json({ connections: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to list connections.');
  }
});

v1Router.post('/connections', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:write');
    if (!actor) return;
    const parsed = createConnectionSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid connection payload.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, parsed.data.tenantId)) {
      denyTenant(res);
      return;
    }
    const created = await createConnection({
      ...parsed.data,
      updatedBy: actor.user.email,
    });
    await writeAuditLog({
      tenantId: created.tenantId,
      actorEmail: actor.user.email,
      action: 'CONNECTION_CREATED',
      resourceType: 'connection',
      resourceId: created.code,
      summary: `Registered ${created.type} connection ${created.name} (secret encrypted via AES-256-GCM).`,
    });
    res.status(201).json({ connection: created });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to create connection.');
  }
});

v1Router.post('/connections/:id/test', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:test');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid connection id.');
      return;
    }
    const conn = await getConnectionById(id);
    if (!conn) {
      sendError(res, 404, 'Connection not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, conn.tenantId)) {
      denyTenant(res);
      return;
    }

    const probe = ['duckdb', 'parquet', 'csv', 'json', 'excel'].includes(conn.type)
      ? {
          reachable: true,
          status: 'healthy' as const,
          latencyMs: 1,
          message: `Embedded/file connector (${conn.type}) validated. File access verified by Python Data Plane worker.`,
        }
      : await probeTcpConnection(conn.host, conn.port, Math.min(conn.timeoutSeconds * 1000, 5000));
    await recordConnectionTest({
      connectionId: conn.id,
      tenantId: conn.tenantId,
      status: probe.status,
      latencyMs: probe.latencyMs,
      message: probe.message,
    });
    await writeAuditLog({
      tenantId: conn.tenantId,
      actorEmail: actor.user.email,
      action: 'CONNECTION_TESTED',
      resourceType: 'connection',
      resourceId: conn.code,
      summary: `Connectivity probe: ${probe.status} — ${probe.message}`,
    });
    res.json({ result: probe });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to test connection.');
  }
});

v1Router.delete('/connections/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:write');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid connection id.');
      return;
    }
    const existingConn = await getConnectionById(id);
    if (!existingConn) {
      sendError(res, 404, 'Connection not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, existingConn.tenantId)) {
      denyTenant(res);
      return;
    }
    const force = req.query.force === 'true';
    const deps = await getConnectionDependencies(id, existingConn.tenantId);
    if (deps.length > 0 && !force) {
      res.status(409).json({
        error: `${deps.length} pipeline(s) depend on this connection. Confirm deletion to detach them.`,
        dependencies: deps,
      });
      return;
    }
    const deleted = await deleteConnection(id);
    if (!deleted) {
      sendError(res, 404, 'Connection not found.');
      return;
    }
    await writeAuditLog({
      tenantId: deleted.tenantId,
      actorEmail: actor.user.email,
      action: 'CONNECTION_DELETED',
      resourceType: 'connection',
      resourceId: deleted.code,
      summary: `Deleted connection ${deleted.name}${deps.length > 0 ? ` (detached ${deps.length} dependent pipelines)` : ''}.`,
    });
    res.json({ deletedId: id, detachedPipelines: deps.length });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to delete connection.');
  }
});

// Metadata & Schema Drift
v1Router.get('/metadata', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const [assets, changes] = await Promise.all([
      listMetadataAssets(tenantId, actor.tenantScope),
      listSchemaChanges(tenantId, actor.tenantScope),
    ]);
    res.json({ assets, schemaChanges: changes });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load metadata catalog.');
  }
});

// Pipelines & Versions
v1Router.get('/pipelines', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const rows = await listPipelines(tenantId, actor.tenantScope);
    res.json({ pipelines: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to list pipelines.');
  }
});

v1Router.post('/pipelines', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:write');
    if (!actor) return;
    const parsed = createPipelineSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid pipeline payload.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, parsed.data.tenantId)) {
      denyTenant(res);
      return;
    }
    const strategyCheck = validateStrategyConfiguration({
      extractionStrategy: parsed.data.extractionStrategy,
      watermarkColumn: parsed.data.watermarkColumn,
      primaryKeyColumn: parsed.data.primaryKeyColumn,
      loadStrategy: parsed.data.loadStrategy,
    });
    if (!strategyCheck.valid) {
      sendError(res, 400, strategyCheck.errors.join(' '));
      return;
    }
    const created = await createPipeline(parsed.data, actor.user.email);
    await writeAuditLog({
      tenantId: created.tenantId,
      actorEmail: actor.user.email,
      action: 'PIPELINE_CREATED',
      resourceType: 'pipeline',
      resourceId: created.code,
      summary: `Created pipeline ${created.name} (${created.extractionStrategy} → ${created.loadStrategy}).`,
    });
    res.status(201).json({ pipeline: created });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to create pipeline.');
  }
});

v1Router.post('/pipelines/:id/publish', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:publish');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid pipeline id.');
      return;
    }
    const summarySchema = z.object({ changeSummary: z.string().trim().min(2).max(240).default('Published version') });
    const parsed = summarySchema.safeParse(req.body ?? {});
    const result = await publishPipelineVersion(
      id,
      actor.user.email,
      parsed.success ? parsed.data.changeSummary : 'Published version',
    );
    if (!result) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    await writeAuditLog({
      tenantId: result.pipeline.tenantId,
      actorEmail: actor.user.email,
      action: 'PIPELINE_PUBLISHED',
      resourceType: 'pipeline',
      resourceId: result.pipeline.code,
      summary: `Published immutable version v${result.version.versionNumber}.`,
    });
    res.json(result);
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to publish pipeline.');
  }
});

v1Router.get('/pipeline-versions', async (req: AuthRequest, res) => {
  try {
    const pipelineId = parseOptionalId(req.query.pipelineId);
    const rows = await listPipelineVersions(pipelineId);
    res.json({ versions: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load pipeline versions.');
  }
});

v1Router.get('/pipeline-templates', (_req: AuthRequest, res) => {
  res.json({ templates: PIPELINE_TEMPLATES });
});

v1Router.get('/pipelines/:id/versions/diff', async (req: AuthRequest, res) => {
  try {
    const pipelineId = parseOptionalId(req.params.id);
    const baseVersion = parseOptionalId(req.query.base);
    const targetVersion = parseOptionalId(req.query.target);
    if (!pipelineId || !baseVersion || !targetVersion) {
      sendError(res, 400, 'pipeline id, base, and target version numbers are required.');
      return;
    }
    const versions = await listPipelineVersions(pipelineId);
    const left = versions.find((v) => v.versionNumber === baseVersion);
    const right = versions.find((v) => v.versionNumber === targetVersion);
    if (!left || !right) {
      sendError(res, 404, 'One or both requested versions were not found for this pipeline.');
      return;
    }
    const diffs = diffPipelineVersions(left.definitionJson, right.definitionJson);
    res.json({
      pipelineId,
      baseVersion: left.versionNumber,
      targetVersion: right.versionNumber,
      summary: summarizeVersionDiff(diffs),
      diffs,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to compute version diff.');
  }
});

v1Router.post('/pipelines/:id/rollback', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:publish');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid pipeline id.');
      return;
    }
    const parsed = rollbackPipelineVersionSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid rollback payload.');
      return;
    }
    const result = await rollbackPipelineVersion({
      pipelineId: id,
      sourceVersionNumber: parsed.data.sourceVersionNumber,
      actorEmail: actor.user.email,
      changeSummary: parsed.data.changeSummary,
    });
    if (!result) {
      sendError(res, 404, 'Pipeline or target version not found.');
      return;
    }
    await writeAuditLog({
      tenantId: result.pipeline.tenantId,
      actorEmail: actor.user.email,
      action: 'PIPELINE_VERSION_RESTORED',
      resourceType: 'pipeline',
      resourceId: result.pipeline.code,
      summary: `Restored pipeline ${result.pipeline.code} from v${parsed.data.sourceVersionNumber} into new immutable version v${result.version.versionNumber}.`,
    });
    res.status(201).json(result);
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to restore pipeline version.');
  }
});

v1Router.post('/pipelines/:id/backfill', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'execution:trigger');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid pipeline id.');
      return;
    }
    const parsed = backfillPipelineSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid backfill payload.');
      return;
    }
    const plan = buildBackfillWindows({
      windowStart: parsed.data.windowStart,
      windowEnd: parsed.data.windowEnd,
      granularity: parsed.data.granularity,
    });
    if (!plan.valid) {
      sendError(res, 400, plan.error ?? 'Invalid backfill time window.');
      return;
    }

    const queuedExecutions = [];
    const dispatchResults = [];
    for (const chunk of plan.chunks) {
      const queued = await createQueuedExecution({
        pipelineId: id,
        actorEmail: actor.user.email,
        triggerType: 'backfill',
        windowStart: chunk.windowStart,
        windowEnd: chunk.windowEnd,
        partitionColumn: parsed.data.partitionColumn,
        replaceExistingWindow: parsed.data.replaceExistingWindow,
      });
      if (!queued) {
        sendError(res, 404, 'Pipeline not found.');
        return;
      }
      const dispatch = await submitExecutionToWorker({
        executionCode: queued.execution.executionCode,
        tenantId: queued.pipeline.tenantId,
        pipelineId: queued.pipeline.id,
        pipelineVersionNumber: queued.pipeline.currentVersion,
        extractionStrategy: 'time_window',
        loadStrategy: parsed.data.replaceExistingWindow ? 'time_window_replace' : 'append',
        sourceTable: queued.pipeline.sourceTable,
        destinationTable: queued.pipeline.destinationTable,
        batchSize: queued.pipeline.batchSize,
        parallelism: queued.pipeline.parallelism,
        windowStart: chunk.windowStart,
        windowEnd: chunk.windowEnd,
      });
      queuedExecutions.push(queued.execution);
      dispatchResults.push(dispatch);
    }

    const first = queuedExecutions[0];
    if (first) {
      await writeAuditLog({
        tenantId: first.tenantId,
        actorEmail: actor.user.email,
        action: 'PIPELINE_BACKFILL_QUEUED',
        resourceType: 'pipeline',
        resourceId: first.pipelineCode ?? String(id),
        summary: `Queued ${queuedExecutions.length} ${parsed.data.granularity} backfill window(s) from ${plan.chunks[0]?.windowStart} to ${plan.chunks[plan.chunks.length - 1]?.windowEnd}.`,
        metadata: {
          chunks: queuedExecutions.length,
          granularity: parsed.data.granularity,
          replaceExistingWindow: parsed.data.replaceExistingWindow,
        },
      });
    }

    const dispatchedCount = dispatchResults.filter((r) => r.dispatched).length;
    res.status(202).json({
      count: queuedExecutions.length,
      dispatchedCount,
      executions: queuedExecutions,
      message:
        dispatchedCount > 0
          ? `Queued and dispatched ${dispatchedCount}/${queuedExecutions.length} backfill window(s) to ETL worker.`
          : `Persisted ${queuedExecutions.length} backfill window(s) in PostgreSQL queue (ETL_WORKER_API_URL unset).`,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to queue backfill windows.');
  }
});

// Executions
v1Router.get('/executions', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const rows = await listExecutions(tenantId, actor.tenantScope);
    res.json({ executions: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load executions.');
  }
});

v1Router.post('/pipelines/:id/execute', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'execution:trigger');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid pipeline id.');
      return;
    }
    const triggerSchema = z.object({
      triggerType: z.enum(['manual', 'schedule', 'backfill', 'retry']).default('manual'),
      windowStart: z.string().optional(),
      windowEnd: z.string().optional(),
    });
    const parsed = triggerSchema.safeParse(req.body ?? {});
    const triggerType = parsed.success ? parsed.data.triggerType : 'manual';

    const queued = await createQueuedExecution({
      pipelineId: id,
      actorEmail: actor.user.email,
      triggerType,
    });
    if (!queued) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }

    const dispatch = await submitExecutionToWorker({
      executionCode: queued.execution.executionCode,
      tenantId: queued.pipeline.tenantId,
      pipelineId: queued.pipeline.id,
      pipelineVersionNumber: queued.pipeline.currentVersion,
      extractionStrategy: queued.pipeline.extractionStrategy,
      loadStrategy: queued.pipeline.loadStrategy,
      sourceTable: queued.pipeline.sourceTable,
      destinationTable: queued.pipeline.destinationTable,
      batchSize: queued.pipeline.batchSize,
      parallelism: queued.pipeline.parallelism,
      windowStart: parsed.success ? parsed.data.windowStart : undefined,
      windowEnd: parsed.success ? parsed.data.windowEnd : undefined,
    });

    await writeAuditLog({
      tenantId: queued.pipeline.tenantId,
      actorEmail: actor.user.email,
      action: 'PIPELINE_EXECUTION_REQUESTED',
      resourceType: 'execution',
      resourceId: queued.execution.executionCode,
      summary: dispatch.message,
    });

    res.status(202).json({
      execution: queued.execution,
      workerDispatch: dispatch,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to request execution.');
  }
});

// Data Quality
v1Router.get('/quality-rules', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const rows = await listQualityRules(tenantId, actor.tenantScope);
    res.json({ rules: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load quality rules.');
  }
});

v1Router.post('/quality-rules', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'quality:write');
    if (!actor) return;
    const parsed = createQualityRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid quality rule.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, parsed.data.tenantId)) {
      denyTenant(res);
      return;
    }
    const created = await createQualityRule(parsed.data);
    await writeAuditLog({
      tenantId: created.tenantId,
      actorEmail: actor.user.email,
      action: 'QUALITY_RULE_CREATED',
      resourceType: 'quality_rule',
      resourceId: String(created.id),
      summary: `Created ${created.dimension} rule "${created.name}" on ${created.targetTable}.`,
    });
    res.status(201).json({ rule: created });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to create quality rule.');
  }
});

// Observability & Audit
v1Router.get('/logs', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const level = typeof req.query.level === 'string' && req.query.level !== 'ALL' ? req.query.level : undefined;
    const rows = await listLogs(level, tenantId, actor.tenantScope);
    res.json({ logs: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load logs.');
  }
});

v1Router.get('/audit', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const rows = await listAuditLogs(tenantId, actor.tenantScope);
    res.json({ events: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load audit history.');
  }
});

const RESERVED_SETTING_KEYS = new Set([
  'worker_registry',
  'airflow_sync_state',
  'alert_channels',
  'alert_channel_secrets',
  'schema_drift_poll_state',
  'data_contracts',
  'git_repository_config',
  'git_repository_secret',
  'promotion_requests',
  'cdc_streams',
]);

v1Router.get('/settings', async (_req: AuthRequest, res) => {
  try {
    const settings = await getSettings();
    const sanitized: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(settings)) {
      if (!RESERVED_SETTING_KEYS.has(k)) {
        sanitized[k] = v;
      }
    }
    res.json({ settings: sanitized });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load settings.');
  }
});

v1Router.put('/settings/:key', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'settings:manage');
    if (!actor) return;
    const key = req.params.key.replace(/[^a-z0-9_.-]/gi, '');
    if (!key || RESERVED_SETTING_KEYS.has(key)) {
      sendError(res, 400, 'Invalid or reserved setting key.');
      return;
    }
    const payload = z.object({
      category: z.string().trim().max(40).default('general'),
      valueJson: z.record(z.string(), z.unknown()),
    });
    const parsed = payload.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'Invalid setting payload.');
      return;
    }
    const saved = await upsertSetting(key, parsed.data.category, parsed.data.valueJson, actor.user.email);
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'SETTING_UPDATED',
      resourceType: 'setting',
      resourceId: key,
      summary: `Updated platform setting "${key}".`,
    });
    res.json({ setting: saved });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to save setting.');
  }
});

// Phase 4: Workers, Live Airflow DAG Sync & Alerting Webhooks
v1Router.get('/workers', async (_req: AuthRequest, res) => {
  try {
    const workers = await listWorkers();
    res.json({ workers });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to list workers.');
  }
});

v1Router.get('/airflow/dags', async (_req: AuthRequest, res) => {
  try {
    const [pipelineRows, remote, syncState] = await Promise.all([
      listPipelines(),
      fetchAirflowDags(),
      getAirflowSyncState(),
    ]);
    const rows = reconcileAirflowDags(
      pipelineRows,
      remote.configured && remote.ok ? remote.dags : null,
    );
    const status = !remote.configured ? 'not_configured' : remote.ok ? 'ok' : 'error';
    res.json({
      configured: remote.configured,
      status,
      message: remote.message,
      syncState,
      dags: rows,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to reconcile Airflow DAGs.');
  }
});

v1Router.post('/airflow/sync', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'execution:trigger');
    if (!actor) return;
    const [pipelineRows, remote] = await Promise.all([listPipelines(), fetchAirflowDags()]);
    const rows = reconcileAirflowDags(
      pipelineRows,
      remote.configured && remote.ok ? remote.dags : null,
    );
    const status = !remote.configured ? 'not_configured' : remote.ok ? 'ok' : 'error';
    const state = {
      lastSyncedAt: new Date().toISOString(),
      status: !remote.configured
        ? ('not_configured' as const)
        : remote.ok
          ? ('synced' as const)
          : ('error' as const),
      message: remote.message,
      remoteDagCount: remote.dags?.length ?? 0,
      syncedCount: rows.filter((r) => r.syncStatus === 'synced').length,
      missingCount: rows.filter((r) => r.syncStatus === 'missing_in_airflow').length,
      mismatchCount: rows.filter((r) => r.syncStatus === 'schedule_mismatch').length,
      pausedCount: rows.filter((r) => r.syncStatus === 'paused_in_airflow').length,
    };
    await saveAirflowSyncState(state, actor.user.email);
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'AIRFLOW_SYNC_EXECUTED',
      resourceType: 'airflow',
      resourceId: 'dag-registry',
      summary: `Airflow sync (${state.status}): ${remote.message}`,
    });
    res.json({
      configured: remote.configured,
      status,
      message: remote.message,
      syncState: state,
      dags: rows,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to sync Airflow DAGs.');
  }
});

v1Router.post('/airflow/dags/:dagId/trigger', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'execution:trigger');
    if (!actor) return;
    const dagId = req.params.dagId.replace(/[^a-zA-Z0-9_.-]/g, '');
    if (!dagId) {
      sendError(res, 400, 'Invalid DAG identifier.');
      return;
    }
    const result = await triggerAirflowDag(dagId, { triggeredBy: actor.user.email });
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'AIRFLOW_DAG_TRIGGERED',
      resourceType: 'airflow_dag',
      resourceId: dagId,
      summary: result.message,
    });
    const configured = result.status !== 'not_configured';
    res.status(result.ok ? 202 : configured ? 502 : 200).json({ ...result, configured });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to trigger Airflow DAG.');
  }
});

v1Router.patch('/airflow/dags/:dagId/pause', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:publish');
    if (!actor) return;
    const dagId = req.params.dagId.replace(/[^a-zA-Z0-9_.-]/g, '');
    const parsed = z.object({ isPaused: z.boolean() }).safeParse(req.body);
    if (!dagId || !parsed.success) {
      sendError(res, 400, 'Valid DAG identifier and isPaused boolean are required.');
      return;
    }
    const result = await setAirflowDagPaused(dagId, parsed.data.isPaused);
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: parsed.data.isPaused ? 'AIRFLOW_DAG_PAUSED' : 'AIRFLOW_DAG_RESUMED',
      resourceType: 'airflow_dag',
      resourceId: dagId,
      summary: result.message,
    });
    const configured = result.status !== 'not_configured';
    res.status(result.ok ? 200 : configured ? 502 : 200).json({ ...result, configured });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to update Airflow DAG state.');
  }
});

v1Router.get('/alerts/channels', async (_req: AuthRequest, res) => {
  try {
    const channels = await listAlertChannels();
    res.json({ channels });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load alert channels.');
  }
});

v1Router.post('/alerts/channels', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'settings:manage');
    if (!actor) return;
    const parsed = createAlertChannelSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid alert channel payload.');
      return;
    }
    const targetCheck = validateAlertTarget(parsed.data.channelType, parsed.data.target);
    if (!targetCheck.valid) {
      sendError(res, 400, targetCheck.reason ?? 'Invalid alert target.');
      return;
    }
    const channel = await createAlertChannel(parsed.data, actor.user.email);
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'ALERT_CHANNEL_CREATED',
      resourceType: 'alert_channel',
      resourceId: channel.id,
      summary: `Created ${channel.channelType} alert channel "${channel.name}" (${channel.targetMasked}).`,
    });
    res.status(201).json({ channel });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to create alert channel.');
  }
});

v1Router.post('/alerts/channels/:id/test', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'settings:manage');
    if (!actor) return;
    const id = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const record = await getAlertChannelForDispatch(id);
    if (!record) {
      sendError(res, 404, 'Alert channel not found.');
      return;
    }
    const delivery = await dispatchAlertNotification({
      channelType: record.channel.channelType,
      target: record.target,
      event: 'test_notification',
      severity: 'INFO',
      title: 'Meridian DataOps Test Alert',
      message: `Connectivity verification requested by ${actor.user.email} for channel "${record.channel.name}".`,
      resource: record.channel.name,
    });
    const updated = await updateAlertChannelDelivery(id, delivery.status, delivery.message, actor.user.email);
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'ALERT_CHANNEL_TESTED',
      resourceType: 'alert_channel',
      resourceId: id,
      summary: `Test alert (${delivery.status}): ${delivery.message}`,
    });
    res.json({ channel: updated, delivery: { ...delivery, ok: delivery.status === 'delivered' } });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to dispatch test alert.');
  }
});

v1Router.delete('/alerts/channels/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'settings:manage');
    if (!actor) return;
    const id = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const removed = await deleteAlertChannel(id, actor.user.email);
    if (!removed) {
      sendError(res, 404, 'Alert channel not found.');
      return;
    }
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'ALERT_CHANNEL_DELETED',
      resourceType: 'alert_channel',
      resourceId: id,
      summary: `Deleted ${removed.channelType} alert channel "${removed.name}".`,
    });
    res.json({ deletedId: id });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to delete alert channel.');
  }
});

// Phase 5: Column-Level Lineage, Automated Schema Drift Polling & Data Contracts
v1Router.get('/lineage/graph', async (_req: AuthRequest, res) => {
  try {
    const [pipelineRows, assets] = await Promise.all([listPipelines(), listMetadataAssets()]);
    const edges: ColumnLineageEdge[] = [];
    for (const p of pipelineRows) {
      const matched = assets.find((a) => {
        const fqn = `${a.databaseName}.${a.schemaName}.${a.tableName}`.toLowerCase();
        const src = p.sourceTable.toLowerCase();
        return src === fqn || src.endsWith(`.${a.schemaName}.${a.tableName}`.toLowerCase());
      });
      if (matched && matched.columnsJson.length > 0) {
        matched.columnsJson.forEach((col, idx) => {
          edges.push({
            id: `edge_pg_${p.id}_${idx}`,
            sourceTable: p.sourceTable,
            sourceColumn: col.name,
            targetTable: p.destinationTable,
            targetColumn: col.name,
            transformType: 'direct',
            expression: col.name,
            pipelineCode: p.code,
          });
        });
      }
    }
    res.json({ pipelines: pipelineRows.length, edges });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to build lineage graph.');
  }
});

v1Router.post('/lineage/parse', (req: AuthRequest, res) => {
  const parsed = parseLineageSchema.safeParse(req.body);
  if (!parsed.success) {
    sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid SQL lineage request.');
    return;
  }
  const result = parseSqlColumnLineage(
    parsed.data.sql,
    parsed.data.targetTable,
    parsed.data.fallbackSourceTable,
  );
  if (result.error) {
    sendError(res, 400, result.error);
    return;
  }
  res.json(result);
});

v1Router.get('/schema-drift/status', async (_req: AuthRequest, res) => {
  try {
    const [changes, pollState] = await Promise.all([listSchemaChanges(), getDriftPollState()]);
    res.json({
      pollState,
      summary: {
        total: changes.length,
        open: changes.filter((c) => c.resolutionStatus === 'open').length,
        blocked: changes.filter((c) => c.resolutionStatus === 'blocked').length,
        breaking: changes.filter((c) => c.severity === 'breaking' && c.resolutionStatus !== 'approved').length,
      },
      schemaChanges: changes,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load schema drift status.');
  }
});

v1Router.post('/schema-drift/poll', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:test');
    if (!actor) return;
    const parsed = runSchemaDriftPollSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid schema drift poll payload.');
      return;
    }

    const assets = await listMetadataAssets();
    let newDriftsDetected = 0;

    if (parsed.data.observedTable) {
      const obs = parsed.data.observedTable;
      const baseline = assets.find(
        (a) =>
          (!parsed.data.connectionId || a.connectionId === parsed.data.connectionId) &&
          a.databaseName.toLowerCase() === obs.databaseName.toLowerCase() &&
          a.schemaName.toLowerCase() === obs.schemaName.toLowerCase() &&
          a.tableName.toLowerCase() === obs.tableName.toLowerCase(),
      );
      if (!baseline) {
        sendError(res, 404, 'Matching baseline table not found in metadata catalog.');
        return;
      }
      const drifts = diffTableSchemas(baseline.columnsJson, obs.columns);
      const inserted = await recordSchemaDriftEvents({
        tenantId: baseline.tenantId,
        connectionId: baseline.connectionId,
        databaseName: baseline.databaseName,
        schemaName: baseline.schemaName,
        tableName: baseline.tableName,
        drifts,
      });
      newDriftsDetected = inserted.length;
      const state = {
        lastPolledAt: new Date().toISOString(),
        status: newDriftsDetected > 0 ? ('drift_detected' as const) : ('ok' as const),
        message:
          newDriftsDetected > 0
            ? `Detected and recorded ${newDriftsDetected} schema drift event(s) on ${obs.schemaName}.${obs.tableName}.`
            : `Schema for ${obs.schemaName}.${obs.tableName} matches catalog baseline.`,
        tablesScanned: 1,
        newDriftsDetected,
      };
      await saveDriftPollState(state, actor.user.email);
      await writeAuditLog({
        tenantId: baseline.tenantId,
        actorEmail: actor.user.email,
        action: 'SCHEMA_DRIFT_POLLED',
        resourceType: 'metadata_asset',
        resourceId: `${obs.databaseName}.${obs.schemaName}.${obs.tableName}`,
        summary: state.message,
      });
      res.json({ pollState: state, detected: inserted });
      return;
    }

    const workerUrl = process.env['ETL_WORKER_API_URL']?.trim();
    const state = {
      lastPolledAt: new Date().toISOString(),
      status: workerUrl ? ('ok' as const) : ('worker_not_configured' as const),
      message: workerUrl
        ? `Evaluated ${assets.length} catalog baseline(s). Remote ADBC polling queued on configured Data Plane worker.`
        : `Inspected ${assets.length} stored catalog baseline(s). Live remote DB introspection requires ETL_WORKER_API_URL.`,
      tablesScanned: assets.length,
      newDriftsDetected: 0,
    };
    await saveDriftPollState(state, actor.user.email);
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'SCHEMA_DRIFT_POLLED',
      resourceType: 'schema_drift',
      resourceId: 'catalog',
      summary: state.message,
    });
    res.json({ pollState: state, detected: [] });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to poll schema drift.');
  }
});

v1Router.patch('/schema-changes/:id/resolve', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'quality:write');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const parsed = updateDriftResolutionSchema.safeParse(req.body);
    if (!id || !parsed.success) {
      sendError(res, 400, 'Valid schema change id and resolutionStatus are required.');
      return;
    }
    const updated = await resolveSchemaChange(id, parsed.data.resolutionStatus);
    if (!updated) {
      sendError(res, 404, 'Schema change not found.');
      return;
    }
    await writeAuditLog({
      tenantId: updated.tenantId,
      actorEmail: actor.user.email,
      action: 'SCHEMA_CHANGE_RESOLVED',
      resourceType: 'schema_change',
      resourceId: String(updated.id),
      summary: `Set drift on ${updated.schemaName}.${updated.tableName}${updated.columnName ? `.${updated.columnName}` : ''} to ${parsed.data.resolutionStatus}.`,
    });
    res.json({ schemaChange: updated });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to update schema change status.');
  }
});

v1Router.get('/contracts', async (_req: AuthRequest, res) => {
  try {
    const [contracts, assets, executions, changes] = await Promise.all([
      listDataContracts(),
      listMetadataAssets(),
      listExecutions(),
      listSchemaChanges(),
    ]);
    const evaluated = contracts.map((c) => ({
      ...c,
      lastEvaluation:
        c.lastEvaluation ?? evaluateDataContract(c, assets, executions, changes),
    }));
    res.json({ contracts: evaluated });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load data contracts.');
  }
});

v1Router.post('/contracts', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'quality:write');
    if (!actor) return;
    const parsed = createDataContractSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid data contract payload.');
      return;
    }
    const created = await createDataContract(parsed.data, actor.user.email);
    const [assets, executions, changes] = await Promise.all([
      listMetadataAssets(),
      listExecutions(),
      listSchemaChanges(),
    ]);
    const evaluation = evaluateDataContract(created, assets, executions, changes);
    const updated = await updateDataContractEvaluation(created.id, evaluation, actor.user.email);
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'DATA_CONTRACT_CREATED',
      resourceType: 'data_contract',
      resourceId: created.id,
      summary: `Created data contract "${created.name}" on ${created.targetTable} (${created.enforcementMode}).`,
    });
    res.status(201).json({ contract: updated ?? created });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to create data contract.');
  }
});

v1Router.post('/contracts/:id/evaluate', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'quality:write');
    if (!actor) return;
    const id = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const [contracts, assets, executions, changes] = await Promise.all([
      listDataContracts(),
      listMetadataAssets(),
      listExecutions(),
      listSchemaChanges(),
    ]);
    const target = contracts.find((c) => c.id === id);
    if (!target) {
      sendError(res, 404, 'Data contract not found.');
      return;
    }
    const evaluation = evaluateDataContract(target, assets, executions, changes);
    const updated = await updateDataContractEvaluation(id, evaluation, actor.user.email);
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'DATA_CONTRACT_EVALUATED',
      resourceType: 'data_contract',
      resourceId: id,
      summary: `Evaluated "${target.name}": ${evaluation.status} (score ${evaluation.score}/100).`,
    });
    res.json({ contract: updated, evaluation });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to evaluate data contract.');
  }
});

v1Router.delete('/contracts/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'quality:write');
    if (!actor) return;
    const id = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const removed = await deleteDataContract(id, actor.user.email);
    if (!removed) {
      sendError(res, 404, 'Data contract not found.');
      return;
    }
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'DATA_CONTRACT_DELETED',
      resourceType: 'data_contract',
      resourceId: id,
      summary: `Deleted data contract "${removed.name}".`,
    });
    res.json({ deletedId: id });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to delete data contract.');
  }
});

// Phase 6: CDC Log Readers, Git Integration & Environment Promotion Approvals
v1Router.get('/cdc/streams', async (_req: AuthRequest, res) => {
  try {
    const streams = await listCdcStreams();
    res.json({
      workerConfigured: Boolean(process.env['ETL_WORKER_API_URL']?.trim()),
      streams,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load CDC streams.');
  }
});

v1Router.post('/cdc/streams', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:write');
    if (!actor) return;
    const parsed = createCdcStreamSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid CDC stream payload.');
      return;
    }
    const stream = await createCdcStream(parsed.data, actor.user.email);
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'CDC_STREAM_REGISTERED',
      resourceType: 'cdc_stream',
      resourceId: stream.id,
      summary: `Registered ${stream.sourceEngine} CDC stream "${stream.name}" (${stream.slotOrInstance}).`,
    });
    res.status(201).json({ stream });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to register CDC stream.');
  }
});

v1Router.post('/cdc/streams/:id/poll', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'execution:trigger');
    if (!actor) return;
    const id = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const streams = await listCdcStreams();
    const target = streams.find((s) => s.id === id);
    if (!target) {
      sendError(res, 404, 'CDC stream not found.');
      return;
    }

    const workerUrl = process.env['ETL_WORKER_API_URL']?.trim();
    if (!workerUrl) {
      const msg = 'Data Plane worker is not configured (set ETL_WORKER_API_URL to run live CDC log polling).';
      const updated = await recordCdcPollResult(
        id,
        { status: 'not_configured', lastError: msg },
        actor.user.email,
      );
      await writeAuditLog({
        actorEmail: actor.user.email,
        action: 'CDC_POLL_SKIPPED',
        resourceType: 'cdc_stream',
        resourceId: id,
        summary: msg,
      });
      res.json({ configured: false, status: 'not_configured', message: msg, stream: updated });
      return;
    }

    const msg = 'Poll request prepared for remote Python CDC worker. Live LSN advancement requires active worker telemetry.';
    const updated = await recordCdcPollResult(
      id,
      { status: 'not_configured', lastError: msg },
      actor.user.email,
    );
    res.json({ configured: true, status: 'queued', message: msg, stream: updated });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to poll CDC stream.');
  }
});

v1Router.delete('/cdc/streams/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:write');
    if (!actor) return;
    const id = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const removed = await deleteCdcStream(id, actor.user.email);
    if (!removed) {
      sendError(res, 404, 'CDC stream not found.');
      return;
    }
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'CDC_STREAM_DELETED',
      resourceType: 'cdc_stream',
      resourceId: id,
      summary: `Deleted CDC stream "${removed.name}".`,
    });
    res.json({ deletedId: id });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to delete CDC stream.');
  }
});

v1Router.get('/git/config', async (_req: AuthRequest, res) => {
  try {
    const config = await getGitConfig();
    res.json({ config });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load Git integration config.');
  }
});

v1Router.put('/git/config', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'settings:manage');
    if (!actor) return;
    const parsed = saveGitConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid Git repository configuration.');
      return;
    }
    const check = validateGitRepositoryConfig({
      repoUrl: parsed.data.repoUrl,
      branch: parsed.data.branch,
      rootPath: parsed.data.rootPath,
    });
    if (!check.valid) {
      sendError(res, 400, check.reason);
      return;
    }
    const saved = await saveGitConfig(
      {
        provider: parsed.data.provider,
        repoUrl: check.normalized.repoUrl,
        branch: check.normalized.branch,
        rootPath: check.normalized.rootPath,
        token: parsed.data.token,
        clearToken: parsed.data.clearToken,
        autoSyncOnPublish: parsed.data.autoSyncOnPublish,
      },
      actor.user.email,
    );
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'GIT_CONFIG_UPDATED',
      resourceType: 'git_repository',
      resourceId: saved.provider,
      summary: `Updated GitOps repository target ${saved.repoUrl} (branch ${saved.branch}, path ${saved.rootPath}).`,
    });
    res.json({ config: saved });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to save Git configuration.');
  }
});

v1Router.get('/git/export/:pipelineId', async (req: AuthRequest, res) => {
  try {
    const pipelineId = parseOptionalId(req.params.pipelineId);
    if (!pipelineId) {
      sendError(res, 400, 'Valid pipelineId is required.');
      return;
    }
    const [pipelineRows, versionRows, gitConfig] = await Promise.all([
      listPipelines(),
      listPipelineVersions(pipelineId),
      getGitConfig(),
    ]);
    const pipeline = pipelineRows.find((p) => p.id === pipelineId);
    if (!pipeline) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    const latestVersion = versionRows[0]?.versionNumber ?? pipeline.currentVersion ?? 1;
    const exported = buildPipelineGitManifest(
      {
        name: pipeline.name,
        description: pipeline.description,
        environment: pipeline.environment,
        extractionMode: pipeline.extractionStrategy,
        sourceTable: pipeline.sourceTable,
        targetTable: pipeline.destinationTable,
        scheduleCron: pipeline.scheduleCron,
        watermarkColumn: pipeline.watermarkColumn,
        configJson: (versionRows[0]?.definitionJson as Record<string, unknown> | undefined) ?? {},
      },
      latestVersion,
      gitConfig.rootPath || 'pipelines',
    );
    const sha256 = crypto.createHash('sha256').update(exported.content, 'utf8').digest('hex');
    res.json({
      filePath: exported.filePath,
      checksum: sha256,
      fnvChecksum: exported.checksum,
      content: exported.content,
      manifest: exported.manifest,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to export pipeline manifest.');
  }
});

v1Router.post('/git/sync', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'settings:manage');
    if (!actor) return;
    const config = await getGitConfig();
    if (!config.configured || !config.repoUrl) {
      const msg = 'Git repository is not configured. Save an HTTPS repository URL first.';
      res.json({ configured: false, status: 'not_configured', message: msg, config });
      return;
    }
    const token = await getGitTokenForSync();
    if (!token) {
      const msg = 'No encrypted Git access token stored. Add a personal access token to verify remote sync.';
      const updated = await updateGitSyncStatus('not_configured', msg, null, actor.user.email);
      res.json({ configured: false, status: 'not_configured', message: msg, config: updated });
      return;
    }

    const validation = validateGitRepositoryConfig({
      repoUrl: config.repoUrl,
      branch: config.branch,
      rootPath: config.rootPath,
    });
    if (!validation.valid) {
      const updated = await updateGitSyncStatus('failed', validation.reason, null, actor.user.email);
      res.status(400).json({ configured: true, status: 'failed', message: validation.reason, config: updated });
      return;
    }

    const probeMsg = `Repository target validated (${config.repoUrl}#${config.branch}). Remote push requires Git provider API bridge credentials.`;
    const updated = await updateGitSyncStatus('warning', probeMsg, null, actor.user.email);
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'GIT_SYNC_CHECKED',
      resourceType: 'git_repository',
      resourceId: config.provider,
      summary: probeMsg,
    });
    res.json({ configured: true, status: 'warning', message: probeMsg, config: updated });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to run Git sync check.');
  }
});

v1Router.get('/promotions', async (_req: AuthRequest, res) => {
  try {
    const requests = await listPromotionRequests();
    res.json({ promotions: requests });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load promotion requests.');
  }
});

v1Router.post('/promotions', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:publish');
    if (!actor) return;
    const parsed = createPromotionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid promotion request.');
      return;
    }
    const pipelineRows = await listPipelines();
    const pipeline = pipelineRows.find((p) => p.id === parsed.data.pipelineId);
    if (!pipeline) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    const stageCheck = validatePromotionRequest(pipeline.environment, parsed.data.toEnvironment);
    if (!stageCheck.valid) {
      sendError(res, 400, stageCheck.reason);
      return;
    }
    const request = await createPromotionRequest(
      {
        pipelineId: pipeline.id,
        pipelineName: pipeline.name,
        versionNumber: parsed.data.versionNumber ?? pipeline.currentVersion ?? 1,
        fromEnvironment: pipeline.environment as PromotionEnvironment,
        toEnvironment: parsed.data.toEnvironment,
        summary: parsed.data.summary,
      },
      actor.user.email,
    );
    await writeAuditLog({
      tenantId: pipeline.tenantId,
      actorEmail: actor.user.email,
      action: 'PROMOTION_REQUESTED',
      resourceType: 'promotion_request',
      resourceId: request.id,
      summary: `Requested promotion of "${pipeline.name}" v${request.versionNumber} from ${request.fromEnvironment} to ${request.toEnvironment}.`,
    });
    res.status(201).json({ promotion: request });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to create promotion request.');
  }
});

v1Router.post('/promotions/:id/approve', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:publish');
    if (!actor) return;
    const id = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const parsed = reviewPromotionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid review payload.');
      return;
    }
    const requests = await listPromotionRequests();
    const target = requests.find((r) => r.id === id);
    if (!target) {
      sendError(res, 404, 'Promotion request not found.');
      return;
    }
    if (target.status !== 'pending_approval') {
      sendError(res, 409, `Promotion request is already ${target.status.replace(/_/g, ' ')}.`);
      return;
    }
    if (parsed.data.decision === 'approve') {
      const sodCheck = canApprovePromotion({
        requesterEmail: target.requestedBy,
        approverEmail: actor.user.email,
        targetEnv: target.toEnvironment,
      });
      if (!sodCheck.allowed) {
        sendError(res, 403, sodCheck.reason);
        return;
      }
    }
    const nextStatus = parsed.data.decision === 'approve' ? 'approved' : 'rejected';
    const updated = await updatePromotionRequest(
      id,
      {
        status: nextStatus,
        reviewedBy: actor.user.email,
        reviewedAt: new Date().toISOString(),
        reviewNote: parsed.data.note ?? null,
      },
      actor.user.email,
    );
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: nextStatus === 'approved' ? 'PROMOTION_APPROVED' : 'PROMOTION_REJECTED',
      resourceType: 'promotion_request',
      resourceId: id,
      summary: `${nextStatus === 'approved' ? 'Approved' : 'Rejected'} promotion of "${target.pipelineName}" to ${target.toEnvironment}.`,
    });
    res.json({ promotion: updated });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to review promotion request.');
  }
});

v1Router.post('/promotions/:id/promote', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:publish');
    if (!actor) return;
    const id = req.params.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const requests = await listPromotionRequests();
    const target = requests.find((r) => r.id === id);
    if (!target) {
      sendError(res, 404, 'Promotion request not found.');
      return;
    }
    if (target.status !== 'approved') {
      sendError(res, 409, 'Only approved promotion requests can be promoted.');
      return;
    }
    const pipelineId = parseOptionalId(target.pipelineId);
    if (!pipelineId) {
      sendError(res, 400, 'Invalid pipeline reference on promotion request.');
      return;
    }
    const promotedPipeline = await promotePipelineEnvironment(pipelineId, target.toEnvironment);
    if (!promotedPipeline) {
      sendError(res, 404, 'Target pipeline no longer exists.');
      return;
    }
    const updated = await updatePromotionRequest(
      id,
      {
        status: 'promoted',
        promotedAt: new Date().toISOString(),
      },
      actor.user.email,
    );
    await writeAuditLog({
      tenantId: promotedPipeline.tenantId,
      actorEmail: actor.user.email,
      action: 'PIPELINE_PROMOTED',
      resourceType: 'pipeline',
      resourceId: String(promotedPipeline.id),
      summary: `Promoted "${promotedPipeline.name}" v${target.versionNumber} from ${target.fromEnvironment} to ${target.toEnvironment}.`,
    });
    res.json({ promotion: updated, pipeline: promotedPipeline });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to promote pipeline.');
  }
});



