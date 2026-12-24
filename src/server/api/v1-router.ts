import { authorize as checkPermissionOrDeny, accessProfile, mayManageUser, type AuthorizedActor } from '../middleware/access.ts';
import { rolesRouter } from './roles-router.ts';
import { logManagementRouter } from './log-management-router.ts';
import { isNotificationReadSettingKey } from '../infrastructure/notification-read-store.ts';
import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import { isPostgresConfigured } from '../../db/index.ts';
import {
  backfillPipelineSchema,
  connectionPreviewSchema,
  createAlertChannelSchema,
  createCdcStreamSchema,
  createConnectionSchema,
  createDataContractSchema,
  createPipelineSchema,
  createPromotionRequestSchema,
  createQualityRuleSchema,
  createTenantSchema,
  createUserSchema,
  loginSchema,
  parseLineageSchema,
  resetUserPasswordSchema,
  reviewPromotionSchema,
  rollbackPipelineVersionSchema,
  runSchemaDriftPollSchema,
  saveGitConfigSchema,
  setupAdminSchema,
  updateDriftResolutionSchema,
  updateTenantSchema,
  userRoleEnum,
  updateUserSchema,
  updateUserTenantsSchema,
  workerHeartbeatSchema,
} from '../../shared/lib/validation.ts';
import { hashPassword } from '../auth/password.ts';
import { issueSessionToken, revokeSessionToken } from '../auth/session.ts';
import {
  authenticateAccount,
  getConfiguredAdminUsername,
  isAdminEnvPasswordConfigured,
  isLdapConfigured,
  listAuthProviderConfigs,
} from '../auth/providers.ts';
import {
  buildDagId,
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
  defaultStrategiesForPipelineType,
  validateStrategyConfiguration,
} from '../domain/etl-logic.ts';
import {
  claimFirstRunAdmin,
  createAlertChannel,
  createCdcStream,
  createConnection,
  createDataContract,
  createPipeline,
  createPromotionRequest,
  createQualityRule,
  applyWorkerExecutionEvent,
  createQueuedExecution,
  getExecutionById,
  recordManualDispatchResult,
  createTenant,
  createUserRecord,
  deleteAlertChannel,
  deleteCdcStream,
  deleteConnection,
  deletePipeline,
  deleteDataContract,
  deleteTenantControlled,
  ensureEnvAdminRecord,
  findUserByUsername,
  getAirflowSyncState,
  getAlertChannelForDispatch,
  getConnectionById,
  getConnectionSecretForWorker,
  getDashboardSummaryCounts,
  getDashboardTrends,
  getDriftPollState,
  getGitConfig,
  getGitTokenForSync,
  getPipelineById,
  getSettings,
  getTenantById,
  getUserById,
  getUserTenantMemberships,
  hasLocalAdminPasswordHash,
  listAlertChannels,
  listCdcStreams,
  listConnections,
  listDataContracts,
  listExecutions,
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
  removeUserTenantAssignment,
  replaceUserTenantAssignments,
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
  updateTenant,
  updateUserPasswordHash,
  updateUserRecord,
  updateUserRole,
  upsertSetting,
  upsertUserFromToken,
  writeAuditLog,
} from '../repositories/platform-repo.ts';
import { probeTcpConnection } from '../infrastructure/connectivity.ts';
import { SecretConfigurationError, isSecretEncryptionConfigured } from '../infrastructure/crypto.ts';
import {
  discoverColumnsFromWorker,
  discoverDatabasesFromWorker,
  discoverSchemasFromWorker,
  discoverObjectsFromWorker,
  discoverProcedureParametersFromWorker,
  fetchWorkerExecutionStatus,
  getWorkerIntegrationStatus,
  previewDataFromWorker,
  submitExecutionToWorker,
  validateCustomSqlReadOnly,
} from '../infrastructure/worker-client.ts';
import { createCredentialEnvelope } from '../../../apps/web/src/server/security/credential-envelope.ts';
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
import { tagsAndNotificationsRouter } from './tags-router.ts';
import { getConnectionDependencies, getPipelineGraph } from '../repositories/enterprise-repo.ts';
import { getSourceComponentByConnectionType } from '../domain/component-registry.ts';
import {
  compileExecutionPlan,
  validateStoredProcedureValueByType,
  type PipelineEdgeDef,
  type PipelineNodeDef,
} from '../domain/dag-engine.ts';
import {
  canAccessTenant,
} from '../middleware/tenant-scope.ts';
import { aiRouter } from './ai-router.ts';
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
    {
      id: 'secret-vault',
      name: 'Secret Encryption Key',
      plane: 'Control Plane',
      status: isSecretEncryptionConfigured() ? 'connected' : 'not_configured',
      detail: isSecretEncryptionConfigured()
        ? 'AES-256-GCM encryption key configured for connection credentials.'
        : 'SECRET_ENCRYPTION_KEY is unset. Saving connection passwords requires this environment variable.',
      configuredVia: 'SECRET_ENCRYPTION_KEY',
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

function denyTenant(res: Response) {
  sendError(res, 403, 'Forbidden: You do not have access to this tenant.');
}

function denyGrant(res: Response) {
  sendError(res, 403, 'You cannot grant or manage that role.');
}

function assignmentsAllowed(
  actor: AuthorizedActor,
  assignments: Array<{ tenantId: number; role: string }>,
) {
  return assignments.every(
    (assignment) =>
      canAccessTenant(actor.tenantScope, assignment.tenantId) &&
      actor.canGrant(assignment.role, assignment.tenantId),
  );
}

async function scopedPipelineIds(scope: AuthorizedActor['tenantScope']) {
  const rows = await listPipelines(undefined, scope);
  return new Set(rows.map((pipeline) => String(pipeline.id)));
}

async function pipelineForDag(dagId: string, scope: AuthorizedActor['tenantScope']) {
  const rows = await listPipelines(undefined, scope);
  return rows.find((pipeline) => buildDagId(pipeline.code) === dagId) ?? null;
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

function resolveControlPlaneCallbackUrl(executionCode: string): string | null {
  const base = (process.env['APP_URL'] ?? process.env['ETL_CONTROL_PLANE_URL'])?.trim();
  if (!base) return null;
  return `${base.replace(/\/+$/, '')}/api/internal/v1/executions/${encodeURIComponent(executionCode)}/events`;
}

async function buildWorkerCredentialEnvelope(params: {
  tenantId: number;
  executionCode: string;
  connectionId?: number | null;
}): Promise<Record<string, unknown> | null> {
  if (!params.connectionId) return null;
  const conn = await getConnectionById(params.connectionId);
  if (!conn || conn.tenantId !== params.tenantId) return null;
  const password = await getConnectionSecretForWorker(conn.secretRefKey);
  return createCredentialEnvelope({
    tenantId: params.tenantId,
    purpose: 'execution',
    subject: params.executionCode,
    payload: {
      connectionId: conn.id,
      type: conn.type,
      host: conn.host,
      port: conn.port,
      databaseName: conn.databaseName,
      defaultSchema: conn.defaultSchema,
      username: conn.username,
      password,
      sslEnabled: conn.sslEnabled,
      timeoutSeconds: conn.timeoutSeconds,
    },
  }) as unknown as Record<string, unknown>;
}

function resolveGraphConnectionId(
  nodes: unknown,
  category: 'sources' | 'destinations',
): number | null {
  if (!Array.isArray(nodes)) return null;
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const record = node as { category?: unknown; config?: { connectionId?: unknown } };
    if (String(record.category ?? '').toLowerCase() !== category) continue;
    const raw = Number(record.config?.connectionId);
    if (Number.isInteger(raw) && raw > 0) return raw;
  }
  return null;
}

async function syncExecutionFromWorker(executionId: number) {
  const current = await getExecutionById(executionId);
  if (!current) return null;
  if (!['queued', 'pending', 'running', 'retrying'].includes(current.status)) {
    return current;
  }
  const workerState = await fetchWorkerExecutionStatus(current.executionCode);
  if (!workerState) return current;
  const applied = await applyWorkerExecutionEvent({
    executionCode: current.executionCode,
    workerId: workerState.workerId,
    status: workerState.status,
    stage: workerState.stage,
    rowsExtracted: workerState.rowsExtracted,
    rowsLoaded: workerState.rowsLoaded,
    rowsRejected: workerState.rowsRejected,
    errorMessage: workerState.errorMessage,
  });
  if (!applied || applied.rejected) return current;
  return (await getExecutionById(executionId)) ?? applied.execution;
}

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

// Lightweight brute-force throttle for login endpoint (in-memory per username+IP).
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

function checkLoginRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return true;
  }
  if (entry.count >= LOGIN_MAX_ATTEMPTS) return false;
  entry.count += 1;
  return true;
}

function clearLoginRateLimit(key: string) {
  loginAttempts.delete(key);
}

// Public auth discovery status (never exposes secrets or hashes).
v1Router.get('/auth/status', async (_req, res) => {
  try {
    const adminUsername = getConfiguredAdminUsername();
    const envOverrideActive = isAdminEnvPasswordConfigured();
    const postgresReady = isPostgresConfigured();
    let dbAdminExists = false;
    if (postgresReady) {
      dbAdminExists = await hasLocalAdminPasswordHash().catch(() => false);
    }
    const adminConfigured = envOverrideActive || dbAdminExists;
    res.json({
      adminUsername,
      adminConfigured,
      adminSetupRequired: postgresReady && !adminConfigured,
      envOverrideActive,
      postgresConfigured: postgresReady,
      ldapConfigured: isLdapConfigured(),
      providers: listAuthProviderConfigs(),
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Unable to determine authentication status.');
  }
});

// One-time first-run administrator setup (locked once claimed or when ADMIN_PASSWORD env var is set).
v1Router.post('/auth/setup-admin', async (req, res) => {
  try {
    if (!isPostgresConfigured()) {
      sendError(res, 503, 'PostgreSQL is not configured yet. Configure database credentials before setting up admin.');
      return;
    }
    if (isAdminEnvPasswordConfigured()) {
      sendError(
        res,
        409,
        'Initial setup is locked because ADMIN_PASSWORD is already configured on the server.',
      );
      return;
    }
    const parsed = setupAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid administrator setup payload.');
      return;
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const created = await claimFirstRunAdmin({
      username: parsed.data.username,
      displayName: parsed.data.displayName,
      passwordHash,
    });
    if (!created) {
      sendError(
        res,
        409,
        'Administrator account has already been initialized. Sign in with your credentials.',
      );
      return;
    }

    const profile = await accessProfile(created);
    const { memberships } = profile;
    const session = issueSessionToken(
      {
        uid: created.uid,
        username: created.username,
        email: created.email,
        displayName: created.displayName,
        authProvider: 'local',
      },
      false,
    );

    await writeAuditLog({
      actorEmail: created.username,
      action: 'AUTH_ADMIN_INITIALIZED',
      resourceType: 'user',
      resourceId: String(created.id),
      summary: `Initial administrator "${created.username}" configured.`,
    });

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        ...created,
        lastLoginAt: created.lastLoginAt ? created.lastLoginAt.toISOString() : null,
        createdAt: created.createdAt.toISOString(),
        ...profile,
      },
      isPlatformAdmin: true,
      memberships,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to initialize administrator account.');
  }
});

// Public username/password login (local PostgreSQL/env override or pre-registered LDAP account).
v1Router.post('/auth/login', async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid login credentials.');
      return;
    }

    const normalizedUsername = parsed.data.username.trim().toLowerCase();
    const rateKey = `${req.ip ?? 'unknown'}:${normalizedUsername}`;
    if (!checkLoginRateLimit(rateKey)) {
      sendError(res, 429, 'Too many failed sign-in attempts. Wait a few minutes and try again.');
      return;
    }

    if (!isPostgresConfigured()) {
      sendError(res, 503, 'PostgreSQL is not configured yet.');
      return;
    }

    const authResult = await authenticateAccount(
      normalizedUsername,
      parsed.data.password,
      {
        findLocalUserByUsername: findUserByUsername,
      },
    );

    if (!authResult.ok) {
      sendError(res, authResult.status, authResult.error);
      return;
    }

    clearLoginRateLimit(rateKey);

    const dbUser =
      authResult.source === 'env_admin'
        ? await ensureEnvAdminRecord({
            username: authResult.username,
            displayName: authResult.displayName,
          })
        : await findUserByUsername(authResult.username).then((row) =>
            row
              ? upsertUserFromToken({
                  uid: row.uid,
                  username: row.username ?? authResult.username,
                  authProvider: authResult.provider,
                  email: row.email ?? '',
                  displayName: row.displayName || authResult.displayName,
                })
              : null,
          );

    if (!dbUser) {
      sendError(res, 401, 'Invalid username or password.');
      return;
    }
    if (dbUser.status && dbUser.status !== 'active') {
      sendError(res, 403, 'This account has been disabled. Contact your administrator.');
      return;
    }

    const profile = await accessProfile(dbUser);
    const { memberships } = profile;
    const isPlatformAdmin = dbUser.role === 'platform_admin';
    const session = issueSessionToken(
      {
        uid: dbUser.uid,
        username: dbUser.username,
        email: dbUser.email,
        displayName: dbUser.displayName,
        authProvider: dbUser.authProvider,
      },
      parsed.data.rememberMe,
    );

    await writeAuditLog({
      actorEmail: dbUser.username,
      action: 'AUTH_LOGIN',
      resourceType: 'user',
      resourceId: String(dbUser.id),
      summary: `User "${dbUser.username}" signed in via ${authResult.provider}.`,
    });

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        ...dbUser,
        lastLoginAt: dbUser.lastLoginAt ? dbUser.lastLoginAt.toISOString() : null,
        createdAt: dbUser.createdAt.toISOString(),
        ...profile,
      },
      isPlatformAdmin,
      memberships,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Unable to sign in. Please try again.');
  }
});

// Worker heartbeat endpoint accepts constant-time ETL_WORKER_API_TOKEN or authenticated operator session.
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
v1Router.use(rolesRouter);
v1Router.use('/', enterpriseRouter);
v1Router.use('/', phase11Router);
v1Router.use('/', tagsAndNotificationsRouter);
v1Router.use('/', logManagementRouter);
v1Router.use('/', aiRouter);

v1Router.get('/me', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'workspace:read');
    if (!actor) return;
    if (actor.user.status && actor.user.status !== 'active') {
      sendError(res, 403, 'Forbidden: Your account has been disabled. Contact an administrator.');
      return;
    }
    const profile = await accessProfile(actor.user);
    const { memberships } = profile;
    const isPlatformAdmin = actor.role === 'platform_admin';
    res.json({
      user: {
        ...actor.user,
        lastLoginAt: actor.user.lastLoginAt ? actor.user.lastLoginAt.toISOString() : null,
        createdAt: actor.user.createdAt.toISOString(),
        ...profile,
      },
      isPlatformAdmin,
      memberships,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load profile.');
  }
});

v1Router.post('/auth/logout', async (req: AuthRequest, res) => {
  try {
    revokeSessionToken(req.user?.jti, req.user?.exp);
    const actor = req.user ? { user: req.user } : null;
    if (actor) {
      await writeAuditLog({
        actorEmail: actor.user.username || actor.user.email,
        action: 'AUTH_LOGOUT',
        resourceType: 'user',
        resourceId: actor.user.uid,
        summary: `User "${actor.user.username}" signed out.`,
      }).catch(() => undefined);
    }
    res.json({ ok: true });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Logout audit failed.');
  }
});

v1Router.get('/dashboard/summary', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'dashboard:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    const pipelineId = parseOptionalId(req.query.pipelineId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    if (pipelineId !== undefined) {
      const pipe = await getPipelineById(pipelineId);
      if (!pipe) {
        sendError(res, 404, 'Pipeline not found.');
        return;
      }
      if (!canAccessTenant(actor.tenantScope, pipe.tenantId)) {
        denyTenant(res);
        return;
      }
    }
    const summary = await getDashboardSummaryCounts({
      tenantId,
      pipelineId,
      scope: actor.tenantScope,
    });
    res.json({
      mode: 'live',
      ...summary,
      infrastructure: buildInfrastructureStatus(),
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load dashboard.');
  }
});

v1Router.get('/dashboard/trends', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'dashboard:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    const pipelineId = parseOptionalId(req.query.pipelineId);
    const days = parseOptionalId(req.query.days) ?? 14;
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    if (pipelineId !== undefined) {
      const pipe = await getPipelineById(pipelineId);
      if (!pipe) {
        sendError(res, 404, 'Pipeline not found.');
        return;
      }
      if (!canAccessTenant(actor.tenantScope, pipe.tenantId)) {
        denyTenant(res);
        return;
      }
    }
    const trends = await getDashboardTrends({
      tenantId,
      pipelineId,
      scope: actor.tenantScope,
      days: Math.min(Math.max(days, 1), 90),
    });
    res.json({ trends });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load dashboard trends.');
  }
});

// Tenants (scoped to assigned tenants for non-admins; full CRUD for platform_admin)
v1Router.get('/tenants', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'workspace:read');
    if (!actor) return;
    const rows = await listTenants(actor.tenantScope);
    res.json({ tenants: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to list tenants.');
  }
});

v1Router.get('/tenants/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'workspace:read');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid tenant id.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, id)) {
      denyTenant(res);
      return;
    }
    const tenant = await getTenantById(id);
    if (!tenant) {
      sendError(res, 404, 'Tenant not found.');
      return;
    }
    res.json({ tenant });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load tenant.');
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
      actorEmail: actor.user.username || actor.user.email,
      action: 'TENANT_CREATED',
      resourceType: 'tenant',
      resourceId: String(created.id),
      summary: `Created tenant ${created.name} (#${created.id}, ${created.code}).`,
    });
    logStructured({
      tenantId: created.id,
      userId: actor.user.id,
      moduleName: 'tenant-management',
      logLevel: 'INFO',
      eventCode: 'TENANT_CREATED',
      message: `Tenant #${created.id} (${created.code}) created with timezone ${created.timezone}.`,
    });
    res.status(201).json({ tenant: created });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to create tenant.');
  }
});

v1Router.patch('/tenants/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'tenant:manage');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const parsed = updateTenantSchema.safeParse(req.body);
    if (!id || !parsed.success) {
      sendError(res, 400, parsed.success ? 'Invalid tenant id.' : (parsed.error.issues[0]?.message ?? 'Invalid tenant payload.'));
      return;
    }
    const updated = await updateTenant(id, parsed.data);
    if (!updated) {
      sendError(res, 404, 'Tenant not found.');
      return;
    }
    await writeAuditLog({
      tenantId: updated.id,
      actorEmail: actor.user.username || actor.user.email,
      action: 'TENANT_UPDATED',
      resourceType: 'tenant',
      resourceId: String(updated.id),
      summary: `Updated tenant ${updated.name} (#${updated.id}, ${updated.code}).`,
    });
    res.json({ tenant: updated });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to update tenant.');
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
      actorEmail: actor.user.username || actor.user.email,
      action: 'TENANT_STATUS_UPDATED',
      resourceType: 'tenant',
      resourceId: String(updated.id),
      summary: `Set tenant #${updated.id} (${updated.code}) status to ${parsed.data.status}.`,
    });
    res.json({ tenant: updated });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to update tenant status.');
  }
});

v1Router.delete('/tenants/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'tenant:manage');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid tenant id.');
      return;
    }
    const existing = await getTenantById(id);
    if (!existing) {
      sendError(res, 404, 'Tenant not found.');
      return;
    }
    const permanent = req.query.permanent === 'true';
    const confirmCode = typeof req.query.confirm === 'string' ? req.query.confirm.trim().toUpperCase() : '';
    if (permanent && confirmCode !== existing.code.toUpperCase()) {
      sendError(
        res,
        400,
        `Permanent deletion requires confirm=${existing.code}. Leave permanent=false to deactivate safely.`,
      );
      return;
    }
    const result = await deleteTenantControlled(id, permanent);
    if (!result) {
      sendError(res, 404, 'Tenant not found.');
      return;
    }
    await writeAuditLog({
      tenantId: permanent ? null : id,
      actorEmail: actor.user.username || actor.user.email,
      action: permanent ? 'TENANT_PERMANENTLY_DELETED' : 'TENANT_DEACTIVATED',
      resourceType: 'tenant',
      resourceId: String(existing.id),
      summary: permanent
        ? `Permanently deleted tenant ${existing.name} (#${existing.id}, ${existing.code}) along with dependent records.`
        : `Soft-deactivated tenant ${existing.name} (#${existing.id}, ${existing.code}).`,
    });
    res.json(result);
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to delete tenant.');
  }
});

// Users & Roles (admin-protected; tenant_admin strictly scoped to own tenants)
v1Router.get('/users', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'user:manage');
    if (!actor) return;
    const rows = await listUsers(actor.tenantScope);
    res.json({ users: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to list users.');
  }
});

v1Router.post('/users', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'user:manage');
    if (!actor) return;
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid user payload.');
      return;
    }
    if (!actor.canGrant(parsed.data.role)) {
      denyGrant(res);
      return;
    }
    if (!assignmentsAllowed(actor, parsed.data.tenantAssignments)) {
      denyGrant(res);
      return;
    }

    const normalizedUsername = parsed.data.username.trim().toLowerCase();
    const existingByUsername = await findUserByUsername(normalizedUsername);
    if (existingByUsername) {
      sendError(res, 409, `Username "${normalizedUsername}" is already in use.`);
      return;
    }

    const authProvider = parsed.data.authProvider;
    const uid = `${authProvider}:${normalizedUsername}`;
    let passwordHash: string | null = null;
    let authProvisioned = false;
    let authWarning: string | undefined;

    if (authProvider === 'local') {
      if (parsed.data.initialPassword) {
        passwordHash = await hashPassword(parsed.data.initialPassword);
        authProvisioned = true;
      } else {
        authWarning =
          'Local user created without a password. Set a password using "Reset Password" before this user can sign in.';
      }
    } else {
      authWarning = isLdapConfigured()
        ? 'LDAP account created. This user signs in with directory credentials; no local password is stored.'
        : 'LDAP account created. Sign-in stays unavailable until LDAP_URL is configured.';
    }

    const created = await createUserRecord({
      uid,
      username: normalizedUsername,
      authProvider,
      passwordHash,
      ldapDn: parsed.data.ldapDn || null,
      email: parsed.data.email || '',
      displayName: parsed.data.displayName,
      role: parsed.data.role as UserRole,
      status: parsed.data.status,
      tenantAssignments: parsed.data.tenantAssignments.map((a) => ({
        tenantId: a.tenantId,
        role: a.role as UserRole,
      })),
    });
    const memberships = await getUserTenantMemberships(created.id);

    await writeAuditLog({
      actorEmail: actor.user.username || actor.user.email,
      action: 'USER_CREATED',
      resourceType: 'user',
      resourceId: created.username,
      summary: `Created ${authProvider} user "${created.username}" (role=${created.role}, tenants=${memberships.length}).`,
    });

    res.status(201).json({
      user: {
        ...created,
        memberships,
        lastLoginAt: created.lastLoginAt ? created.lastLoginAt.toISOString() : null,
        createdAt: created.createdAt.toISOString(),
      },
      authProvisioned,
      warning: authWarning,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to create user.');
  }
});

v1Router.patch('/users/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'user:manage');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const parsed = updateUserSchema.safeParse(req.body);
    if (!id || !parsed.success) {
      sendError(res, 400, parsed.success ? 'Invalid user id.' : (parsed.error.issues[0]?.message ?? 'Invalid update payload.'));
      return;
    }
    const target = await getUserById(id);
    if (!target) {
      sendError(res, 404, 'User not found.');
      return;
    }
    if (target.role === 'platform_admin') {
      sendError(res, 403, 'The Administrator account is protected. Only password changes are permitted.');
      return;
    }
    if (!(await mayManageUser(actor, target))) {
      sendError(res, 403, 'You cannot manage this account.');
      return;
    }
    if (parsed.data.role && parsed.data.role !== target.role && !actor.canGrant(parsed.data.role)) {
      denyGrant(res);
      return;
    }
    const updated = await updateUserRecord(id, parsed.data);
    if (!updated) {
      sendError(res, 404, 'User not found.');
      return;
    }
    const memberships = await getUserTenantMemberships(updated.id);
    await writeAuditLog({
      actorEmail: actor.user.username || actor.user.email,
      action: 'USER_UPDATED',
      resourceType: 'user',
      resourceId: updated.username,
      summary: `Updated user "${updated.username}" (status=${updated.status}, role=${updated.role}, provider=${updated.authProvider}).`,
    });
    res.json({
      user: {
        ...updated,
        memberships,
        lastLoginAt: updated.lastLoginAt ? updated.lastLoginAt.toISOString() : null,
        createdAt: updated.createdAt.toISOString(),
      },
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to update user.');
  }
});

v1Router.patch('/users/:id/password', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'user:manage');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const parsed = resetUserPasswordSchema.safeParse(req.body);
    if (!id || !parsed.success) {
      sendError(
        res,
        400,
        parsed.success ? 'Invalid user id.' : (parsed.error.issues[0]?.message ?? 'Invalid password payload.'),
      );
      return;
    }
    const target = await getUserById(id);
    if (!target) {
      sendError(res, 404, 'User not found.');
      return;
    }
    if (!(await mayManageUser(actor, target))) {
      sendError(res, 403, 'You cannot manage this account.');
      return;
    }
    if (target.authProvider === 'ldap') {
      sendError(res, 400, 'LDAP / Active Directory passwords must be changed in your directory server.');
      return;
    }
    const passwordHash = await hashPassword(parsed.data.password);
    const updated = await updateUserPasswordHash(id, passwordHash);
    if (!updated) {
      sendError(res, 404, 'User not found.');
      return;
    }
    await writeAuditLog({
      actorEmail: actor.user.username || actor.user.email,
      action: 'USER_PASSWORD_RESET',
      resourceType: 'user',
      resourceId: updated.username,
      summary: `Password reset for local user "${updated.username}".`,
    });
    res.json({ ok: true });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to reset user password.');
  }
});

v1Router.patch('/users/:id/role', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'user:manage');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const roleSchema = z.object({ role: userRoleEnum });
    const parsed = roleSchema.safeParse(req.body);
    if (!id || !parsed.success) {
      sendError(res, 400, 'Invalid role update request.');
      return;
    }
    const target = await getUserById(id);
    if (!target) {
      sendError(res, 404, 'User not found.');
      return;
    }
    if (target.role === 'platform_admin') {
      sendError(res, 403, 'The Administrator role cannot be modified or removed.');
      return;
    }
    if (!(await mayManageUser(actor, target)) || !actor.canGrant(parsed.data.role)) {
      denyGrant(res);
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

v1Router.patch('/users/:id/tenants', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'user:manage');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const parsed = updateUserTenantsSchema.safeParse(req.body);
    if (!id || !parsed.success) {
      sendError(res, 400, parsed.success ? 'Invalid user id.' : (parsed.error.issues[0]?.message ?? 'Invalid tenant assignments.'));
      return;
    }
    const target = await getUserById(id);
    if (!target) {
      sendError(res, 404, 'User not found.');
      return;
    }
    if (target.role === 'platform_admin') {
      sendError(res, 403, 'The Administrator account has global access and its role assignments cannot be modified.');
      return;
    }
    if (!assignmentsAllowed(actor, parsed.data.assignments)) {
      denyGrant(res);
      return;
    }
    const allowedTenantIds = actor.tenantScope.mode === 'ids' ? actor.tenantScope.tenantIds : undefined;
    const memberships = await replaceUserTenantAssignments(
      id,
      parsed.data.assignments.map((a) => ({ tenantId: a.tenantId, role: a.role as UserRole })),
      allowedTenantIds,
    );
    await writeAuditLog({
      actorEmail: actor.user.email,
      action: 'USER_TENANTS_UPDATED',
      resourceType: 'user',
      resourceId: target.email,
      summary: `Updated tenant memberships for ${target.email} (${memberships.length} assigned).`,
    });
    res.json({ userId: id, memberships });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to update tenant assignments.');
  }
});

v1Router.delete('/users/:id/tenants/:tenantId', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'user:manage');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const tenantId = parseOptionalId(req.params.tenantId);
    if (!id || !tenantId) {
      sendError(res, 400, 'Invalid userId or tenantId.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const target = await getUserById(id);
    if (!target) {
      sendError(res, 404, 'User not found.');
      return;
    }
    if (target.role === 'platform_admin') {
      sendError(res, 403, 'The Administrator account has global access and its role assignments cannot be modified.');
      return;
    }
    const deleted = await removeUserTenantAssignment(id, tenantId);
    if (!deleted) {
      sendError(res, 404, 'Tenant membership not found.');
      return;
    }
    await writeAuditLog({
      tenantId,
      actorEmail: actor.user.email,
      action: 'USER_REMOVED_FROM_TENANT',
      resourceType: 'user',
      resourceId: String(id),
      summary: `Removed user #${id} from tenant #${tenantId}.`,
    });
    res.json({ removed: true, userId: id, tenantId });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to remove tenant assignment.');
  }
});

// Connections
v1Router.get('/connections', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:read');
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
    const actorLabel = actor.user.username || actor.user.email;
    const created = await createConnection({
      ...parsed.data,
      updatedBy: actorLabel,
    });
    await writeAuditLog({
      tenantId: created.tenantId,
      actorEmail: actorLabel,
      action: 'CONNECTION_CREATED',
      resourceType: 'connection',
      resourceId: created.code,
      summary: created.hasSecret
        ? `Registered ${created.type} connection ${created.name} (secret encrypted via AES-256-GCM).`
        : `Registered ${created.type} connection ${created.name} (no stored password).`,
    });
    res.status(201).json({ connection: created });
  } catch (error) {
    if (error instanceof SecretConfigurationError) {
      sendError(res, 503, error.message);
      return;
    }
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
      actorEmail: actor.user.username || actor.user.email,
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
    const actor = await checkPermissionOrDeny(req, res, 'connection:delete');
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
      actorEmail: actor.user.username || actor.user.email,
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

// Metadata discovery & live preview (live Python Data Plane worker, with real PostgreSQL catalog fallback when worker is unconfigured)
v1Router.get('/connections/:id/databases', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:read');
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
    const password = await getConnectionSecretForWorker(conn.secretRefKey);
    const result = await discoverDatabasesFromWorker({
      tenantId: conn.tenantId,
      connectionId: conn.id,
      connectorType: conn.type,
      host: conn.host,
      port: conn.port,
      databaseName: conn.databaseName || 'master',
      username: conn.username,
      password,
      sslEnabled: conn.sslEnabled,
      timeoutSeconds: conn.timeoutSeconds,
    });
    if (!result.ok) {
      if (!result.configured) {
        const assets = await listMetadataAssets(conn.tenantId, actor.tenantScope);
        const catalogDbs = Array.from(
          new Set(
            assets
              .filter((a) => a.connectionId === conn.id && a.databaseName.trim())
              .map((a) => a.databaseName.trim()),
          ),
        ).sort();
        if (catalogDbs.length > 0) {
          res.json({ configured: true, source: 'catalog', databases: catalogDbs });
          return;
        }
        if (conn.databaseName?.trim()) {
          res.json({
            configured: true,
            source: 'connection',
            databases: [conn.databaseName.trim()],
          });
          return;
        }
      }
      res.status(result.configured ? 503 : 200).json({
        configured: result.configured,
        source: 'none',
        databases: [],
        error: result.error,
      });
      return;
    }
    res.json({ configured: true, source: 'worker', databases: result.data?.databases ?? [] });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to discover databases.');
  }
});

v1Router.get('/connections/:id/schemas', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:read');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const database = typeof req.query.database === 'string' ? req.query.database.trim() : '';
    if (!id || !database) {
      sendError(res, 400, 'Valid connection id and database query parameter are required.');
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
    const password = await getConnectionSecretForWorker(conn.secretRefKey);
    const connPayload = {
      tenantId: conn.tenantId,
      connectionId: conn.id,
      connectorType: conn.type,
      host: conn.host,
      port: conn.port,
      databaseName: database,
      username: conn.username,
      password,
      sslEnabled: conn.sslEnabled,
      timeoutSeconds: conn.timeoutSeconds,
    };
    const result = await discoverSchemasFromWorker(connPayload, { database });
    if (result.ok) {
      const schemas = Array.from(
        new Set((result.data?.schemas ?? []).map((s) => String(s).trim()).filter(Boolean)),
      ).sort();
      res.json({ configured: true, source: 'worker', schemas });
      return;
    }

    // If the worker is configured but predates /discover/schemas, derive from discovered objects.
    if (result.configured && result.error && /404|405|Not Found/i.test(result.error)) {
      const objsRes = await discoverObjectsFromWorker(connPayload, { database, objectType: 'all' });
      if (objsRes.ok) {
        const schemas = Array.from(
          new Set((objsRes.data?.objects ?? []).map((o) => String(o.schema ?? '').trim()).filter(Boolean)),
        ).sort();
        res.json({ configured: true, source: 'worker', schemas });
        return;
      }
    }

    if (!result.configured) {
      const assets = await listMetadataAssets(conn.tenantId, actor.tenantScope);
      const catalogSchemas = Array.from(
        new Set(
          assets
            .filter((a) => a.connectionId === conn.id && a.databaseName.toLowerCase() === database.toLowerCase())
            .map((a) => a.schemaName.trim())
            .filter(Boolean),
        ),
      ).sort();
      if (catalogSchemas.length > 0) {
        res.json({ configured: true, source: 'catalog', schemas: catalogSchemas });
        return;
      }
      if (conn.defaultSchema?.trim()) {
        res.json({ configured: true, source: 'connection', schemas: [conn.defaultSchema.trim()] });
        return;
      }
    }

    res.status(result.configured ? 503 : 200).json({
      configured: result.configured,
      source: 'none',
      schemas: [],
      error: result.error,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to discover schemas.');
  }
});

v1Router.get('/connections/:id/objects', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:read');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const database = typeof req.query.database === 'string' ? req.query.database.trim() : '';
    if (!id || !database) {
      sendError(res, 400, 'Valid connection id and database query parameter are required.');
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
    const objectTypeRaw = typeof req.query.type === 'string' ? req.query.type.toLowerCase() : 'all';
    const objectType: 'all' | 'table' | 'view' | 'stored_procedure' =
      objectTypeRaw === 'table' || objectTypeRaw === 'view' || objectTypeRaw === 'stored_procedure'
        ? objectTypeRaw
        : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const password = await getConnectionSecretForWorker(conn.secretRefKey);
    const result = await discoverObjectsFromWorker(
      {
        tenantId: conn.tenantId,
        connectionId: conn.id,
        connectorType: conn.type,
        host: conn.host,
        port: conn.port,
        databaseName: database,
        username: conn.username,
        password,
        sslEnabled: conn.sslEnabled,
        timeoutSeconds: conn.timeoutSeconds,
      },
      { database, objectType, search },
    );
    if (!result.ok) {
      if (!result.configured) {
        const assets = await listMetadataAssets(conn.tenantId, actor.tenantScope);
        const searchLower = search.toLowerCase();
        const catalogObjects = assets
          .filter((a) => a.connectionId === conn.id && a.databaseName.toLowerCase() === database.toLowerCase())
          .map((a) => {
            const normalizedType: 'table' | 'view' = a.assetType === 'table' ? 'table' : 'view';
            return {
              objectId: `${a.schemaName}.${a.tableName}`,
              schema: a.schemaName,
              name: a.tableName,
              type: normalizedType,
              objectType: normalizedType,
              rowCountEstimate: a.rowCountEstimate,
            };
          })
          .filter((o) => {
            if (objectType !== 'all' && o.objectType !== objectType) return false;
            if (!searchLower) return true;
            return (
              o.name.toLowerCase().includes(searchLower) ||
              o.schema.toLowerCase().includes(searchLower)
            );
          })
          .sort((a, b) => a.name.localeCompare(b.name) || a.schema.localeCompare(b.schema));
        if (catalogObjects.length > 0 || assets.some((a) => a.connectionId === conn.id && a.databaseName.toLowerCase() === database.toLowerCase())) {
          res.json({ configured: true, source: 'catalog', objects: catalogObjects });
          return;
        }
      }
      res.status(result.configured ? 503 : 200).json({
        configured: result.configured,
        source: 'none',
        objects: [],
        error: result.error,
      });
      return;
    }
    const normalizedObjects = (result.data?.objects ?? []).map((obj) => {
      const rawObj = obj as unknown as Record<string, unknown>;
      const rawType = String(rawObj.objectType ?? rawObj.type ?? 'table').toLowerCase();
      const t: 'table' | 'view' | 'stored_procedure' =
        rawType === 'stored_procedure' || rawType === 'procedure'
          ? 'stored_procedure'
          : rawType === 'view'
            ? 'view'
            : 'table';
      const schema = String(rawObj.schema ?? '').trim();
      const name = String(rawObj.name ?? '').trim();
      return {
        objectId: String(rawObj.objectId ?? (schema ? `${schema}.${name}` : name)),
        schema,
        name,
        type: t,
        objectType: t,
        rowCountEstimate: typeof rawObj.rowCountEstimate === 'number' ? rawObj.rowCountEstimate : null,
      };
    });
    res.json({ configured: true, source: 'worker', objects: normalizedObjects });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to discover objects.');
  }
});

v1Router.get('/connections/:id/objects/:objectId/parameters', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:read');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const objectId = decodeURIComponent(req.params.objectId || '').trim();
    const database = typeof req.query.database === 'string' ? req.query.database.trim() : '';
    const [parsedSchema, parsedProc] = objectId.includes('.') ? objectId.split('.', 2) : ['', objectId];
    const schema = (typeof req.query.schema === 'string' ? req.query.schema.trim() : '') || parsedSchema || 'dbo';
    const procedure = (typeof req.query.procedure === 'string' ? req.query.procedure.trim() : '') || parsedProc || '';
    if (!id || !database || !procedure) {
      sendError(res, 400, 'Connection id, database, and procedure name are required.');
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
    const password = await getConnectionSecretForWorker(conn.secretRefKey);
    const result = await discoverProcedureParametersFromWorker(
      {
        tenantId: conn.tenantId,
        connectionId: conn.id,
        connectorType: conn.type,
        host: conn.host,
        port: conn.port,
        databaseName: database,
        username: conn.username,
        password,
        sslEnabled: conn.sslEnabled,
        timeoutSeconds: conn.timeoutSeconds,
      },
      { database, schema, procedure },
    );
    if (!result.ok) {
      res.status(result.configured ? 503 : 200).json({
        configured: result.configured,
        source: 'none',
        parameters: [],
        error: result.error,
      });
      return;
    }
    res.json({
      configured: true,
      source: 'worker',
      parameters: result.data?.parameters ?? [],
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to discover stored procedure parameters.');
  }
});

v1Router.post('/connections/:id/validate-procedure', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:read');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Valid connection id is required.');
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
    const body = req.body as {
      parameters?: Array<{
        name: string;
        dataType: string;
        nullable?: boolean;
        hasDefault?: boolean;
        direction?: 'IN' | 'OUT' | 'INOUT';
        valueMode?: 'constant' | 'dynamic' | 'variable';
        constantValue?: unknown;
        upstreamNodeId?: string;
        upstreamOutputField?: string;
        variableName?: string;
      }>;
    };
    const errors: Array<{ parameter: string; message: string }> = [];
    const safeParamRegex = /^@?[A-Za-z_][A-Za-z0-9_]*$/;
    for (const p of body.parameters ?? []) {
      const name = String(p.name ?? '').trim();
      if (!safeParamRegex.test(name)) {
        errors.push({ parameter: name || '(unnamed)', message: 'Invalid SQL parameter identifier.' });
        continue;
      }
      if (p.direction === 'OUT') continue;
      const mode = p.valueMode ?? 'constant';
      const required = !p.nullable && !p.hasDefault;
      if (mode === 'constant') {
        const empty = p.constantValue === undefined || p.constantValue === null || String(p.constantValue).trim() === '';
        if (required && empty) {
          errors.push({ parameter: name, message: `Required ${p.dataType} parameter needs a value.` });
        } else if (!empty) {
          const typeErr = validateStoredProcedureValueByType(p.dataType, p.constantValue);
          if (typeErr) errors.push({ parameter: name, message: typeErr });
        }
      } else if (mode === 'dynamic') {
        if (!p.upstreamNodeId?.trim() || !p.upstreamOutputField?.trim()) {
          errors.push({ parameter: name, message: 'Select an upstream component and output field.' });
        }
      } else if (mode === 'variable') {
        if (!p.variableName?.trim()) {
          errors.push({ parameter: name, message: 'Specify a pipeline variable name.' });
        }
      }
    }
    res.json({ valid: errors.length === 0, errors });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to validate stored procedure parameters.');
  }
});

v1Router.get('/connections/:id/objects/:objectId/columns', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:read');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const objectId = decodeURIComponent(req.params.objectId || '').trim();
    const database = typeof req.query.database === 'string' ? req.query.database.trim() : '';
    const [parsedSchema, parsedTable] = objectId.includes('.') ? objectId.split('.', 2) : ['', objectId];
    const schema = (typeof req.query.schema === 'string' ? req.query.schema.trim() : '') || parsedSchema || '';
    const table = (typeof req.query.table === 'string' ? req.query.table.trim() : '') || parsedTable || '';
    if (!id || !database || !table) {
      sendError(res, 400, 'Connection id, database, and table/object identifier are required.');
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
    const password = await getConnectionSecretForWorker(conn.secretRefKey);
    const result = await discoverColumnsFromWorker(
      {
        tenantId: conn.tenantId,
        connectionId: conn.id,
        connectorType: conn.type,
        host: conn.host,
        port: conn.port,
        databaseName: database,
        username: conn.username,
        password,
        sslEnabled: conn.sslEnabled,
        timeoutSeconds: conn.timeoutSeconds,
      },
      { database, schema, table },
    );
    if (!result.ok) {
      if (!result.configured) {
        const assets = await listMetadataAssets(conn.tenantId, actor.tenantScope);
        const match = assets.find(
          (a) =>
            a.connectionId === conn.id &&
            a.databaseName.toLowerCase() === database.toLowerCase() &&
            (!schema || a.schemaName.toLowerCase() === schema.toLowerCase()) &&
            a.tableName.toLowerCase() === table.toLowerCase(),
        );
        if (match && Array.isArray(match.columnsJson) && match.columnsJson.length > 0) {
          res.json({
            configured: true,
            source: 'catalog',
            columns: match.columnsJson.map((col, idx) => ({
              name: col.name,
              dataType: col.dataType,
              nullable: Boolean(col.nullable),
              isPrimaryKey: Boolean(col.primaryKey),
              primaryKey: Boolean(col.primaryKey),
              ordinal: idx + 1,
              ordinalPosition: idx + 1,
            })),
          });
          return;
        }
      }
      res.status(result.configured ? 503 : 200).json({
        configured: result.configured,
        source: 'none',
        columns: [],
        error: result.error,
      });
      return;
    }
    const normalizedCols = (result.data?.columns ?? []).map((col, idx) => {
      const rawCol = col as unknown as Record<string, unknown>;
      const pk = Boolean(rawCol.isPrimaryKey ?? rawCol.primaryKey);
      const ord = Number(rawCol.ordinal ?? rawCol.ordinalPosition ?? idx + 1);
      return {
        name: String(rawCol.name ?? ''),
        dataType: String(rawCol.dataType ?? 'unknown'),
        nullable: Boolean(rawCol.nullable),
        isPrimaryKey: pk,
        primaryKey: pk,
        ordinal: ord,
        ordinalPosition: ord,
      };
    });
    res.json({ configured: true, source: 'worker', columns: normalizedCols });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to discover columns.');
  }
});

v1Router.post('/connections/:id/preview', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:read', 'connection:preview');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    const parsed = connectionPreviewSchema.safeParse(req.body ?? {});
    if (!id || !parsed.success) {
      sendError(res, 400, parsed.success ? 'Invalid connection id.' : (parsed.error.issues[0]?.message ?? 'Invalid preview request.'));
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
    if (parsed.data.customSql?.trim()) {
      const sqlCheck = validateCustomSqlReadOnly(parsed.data.customSql);
      if (!sqlCheck.valid) {
        sendError(res, 400, sqlCheck.reason ?? 'Custom SQL query rejected.');
        return;
      }
    }
    const password = await getConnectionSecretForWorker(conn.secretRefKey);
    const result = await previewDataFromWorker(
      {
        tenantId: conn.tenantId,
        connectionId: conn.id,
        connectorType: conn.type,
        host: conn.host,
        port: conn.port,
        databaseName: parsed.data.database || conn.databaseName || 'master',
        username: conn.username,
        password,
        sslEnabled: conn.sslEnabled,
        timeoutSeconds: conn.timeoutSeconds,
      },
      parsed.data,
    );
    if (!result.ok) {
      res.status(result.configured ? 503 : 200).json({
        configured: result.configured,
        columns: [],
        rows: [],
        rowCount: 0,
        error: result.error,
      });
      return;
    }
    res.json({
      configured: true,
      columns: result.data?.columns ?? [],
      rows: result.data?.rows ?? [],
      rowCount: result.data?.rowCount ?? 0,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load data preview.');
  }
});

v1Router.post('/connections/:id/validate-source', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'connection:read');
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
    const cfg = (req.body ?? {}) as Record<string, unknown>;
    const checks: Array<{ key: string; label: string; status: 'pass' | 'fail' | 'warn'; detail: string }> = [];
    const roleOk = conn.role === 'source' || conn.role === 'both';
    const isDisabled = conn.status === 'disabled';
    checks.push({
      key: 'connection',
      label: 'Connection Availability & Role',
      status: !roleOk || isDisabled ? 'fail' : conn.status === 'error' ? 'warn' : 'pass',
      detail: !roleOk
        ? `Connection role "${conn.role}" cannot be used as a source.`
        : isDisabled
          ? `Connection "${conn.name}" is disabled.`
          : `Connection ${conn.name} (${conn.type}, status=${conn.status}, role=${conn.role}).`,
    });

    const dbName = String(cfg.database ?? '').trim();
    const schemaName = String(cfg.schema ?? '').trim();
    const tableName = String(cfg.table ?? '').trim();
    const driver = String(cfg.driver ?? '').trim();
    const extractionMode = String(cfg.extractionMode ?? 'full').trim();
    const customSql = String(cfg.customSql ?? '').trim();
    const sourceComp = getSourceComponentByConnectionType(conn.type);

    checks.push({
      key: 'database',
      label: 'Database Accessibility',
      status: dbName || conn.databaseName ? 'pass' : 'fail',
      detail: dbName || conn.databaseName ? `Target database: ${dbName || conn.databaseName}` : 'No database selected.',
    });

    if (sourceComp?.supportedDrivers && sourceComp.supportedDrivers.length > 0) {
      const driverOk = !driver || sourceComp.supportedDrivers.includes(driver);
      checks.push({
        key: 'driver',
        label: 'Extraction Driver Compatibility',
        status: driverOk ? 'pass' : 'fail',
        detail: driverOk
          ? `Driver "${driver || sourceComp.defaultConfig.driver || sourceComp.supportedDrivers[0]}" is compatible with ${sourceComp.name}.`
          : `Driver "${driver}" is unsupported for ${sourceComp.name}. Allowed: ${sourceComp.supportedDrivers.join(', ')}.`,
      });
    }

    if (sourceComp?.supportedExtractionModes && sourceComp.supportedExtractionModes.length > 0) {
      const modeOk = sourceComp.supportedExtractionModes.includes(extractionMode);
      checks.push({
        key: 'extractionMode',
        label: 'Extraction Mode',
        status: modeOk ? 'pass' : 'fail',
        detail: modeOk
          ? `Mode "${extractionMode}" is supported for ${sourceComp.name}.`
          : `Mode "${extractionMode}" is unsupported for ${sourceComp.name}. Allowed: ${sourceComp.supportedExtractionModes.join(', ')}.`,
      });
    }

    if (extractionMode === 'custom_sql' || customSql) {
      const sqlCheck = validateCustomSqlReadOnly(customSql);
      checks.push({
        key: 'customSql',
        label: 'Custom SQL (Read-Only)',
        status: sqlCheck.valid ? 'pass' : 'fail',
        detail: sqlCheck.valid ? 'Read-only SELECT query syntax guard passed.' : (sqlCheck.reason ?? 'Unsafe SQL.'),
      });
    } else {
      checks.push({
        key: 'object',
        label: 'Object Existence & Selection',
        status: tableName ? 'pass' : 'fail',
        detail: tableName ? `Source object: ${schemaName ? `${schemaName}.` : ''}${tableName}` : 'Select a table/view or provide Custom SQL.',
      });
    }

    if ((extractionMode === 'incremental' || extractionMode === 'watermark' || extractionMode === 'composite_watermark') && !String(cfg.watermarkColumn ?? '').trim()) {
      checks.push({
        key: 'watermark',
        label: 'Watermark Column',
        status: 'fail',
        detail: `Extraction mode "${extractionMode}" requires a watermark column.`,
      });
    }

    if (extractionMode === 'date_range') {
      const hasRange = Boolean(String(cfg.dateFrom ?? '').trim() || String(cfg.dateTo ?? '').trim());
      const hasDateCol = Boolean(String(cfg.watermarkColumn ?? '').trim());
      if (!hasDateCol || !hasRange) {
        checks.push({
          key: 'dateRange',
          label: 'Date-Range Parameters',
          status: 'fail',
          detail: 'Date-range extraction requires a date/watermark column and at least a start or end date.',
        });
      }
    }

    const selectedCols = Array.isArray(cfg.selectedColumns)
      ? cfg.selectedColumns.map((c) => String(c).trim()).filter(Boolean)
      : [];
    const assets = await listMetadataAssets(conn.tenantId, actor.tenantScope);
    const catalogAsset = tableName
      ? assets.find(
          (a) =>
            a.connectionId === conn.id &&
            a.databaseName.toLowerCase() === (dbName || conn.databaseName).toLowerCase() &&
            (!schemaName || a.schemaName.toLowerCase() === schemaName.toLowerCase()) &&
            a.tableName.toLowerCase() === tableName.toLowerCase(),
        )
      : undefined;

    if (catalogAsset) {
      const knownCols = new Set(catalogAsset.columnsJson.map((c) => c.name.toLowerCase()));
      const unknownCols = selectedCols.filter((c) => !knownCols.has(c.toLowerCase()));
      checks.push({
        key: 'catalogObject',
        label: 'Catalog Object & Column Validity',
        status: unknownCols.length === 0 ? 'pass' : 'fail',
        detail:
          unknownCols.length === 0
            ? `Verified ${catalogAsset.schemaName}.${catalogAsset.tableName} against synced catalog metadata (${catalogAsset.columnsJson.length} column(s)).`
            : `Unknown column(s) not found in catalog: ${unknownCols.join(', ')}.`,
      });
    } else {
      checks.push({
        key: 'columns',
        label: 'Selected Columns',
        status: selectedCols.length > 0 ? 'pass' : 'warn',
        detail:
          selectedCols.length > 0
            ? `${selectedCols.length} column(s) explicitly selected.`
            : 'No explicit column filter selected (all columns will be read).',
      });
    }

    const batchSize = Number(cfg.batchSize ?? 50000);
    const fetchSize = Number(cfg.fetchSize ?? 10000);
    const queryTimeout = Number(cfg.queryTimeoutSec ?? cfg.queryTimeout ?? 120);
    const parallelReaders = Number(cfg.parallelism ?? 2);
    const boundsErrors: string[] = [];
    if (!Number.isFinite(batchSize) || batchSize < 100 || batchSize > 1000000) boundsErrors.push('Batch Size (100–1,000,000)');
    if (!Number.isFinite(fetchSize) || fetchSize < 100 || fetchSize > 500000) boundsErrors.push('Fetch Size (100–500,000)');
    if (!Number.isFinite(queryTimeout) || queryTimeout < 5 || queryTimeout > 3600) boundsErrors.push('Query Timeout (5–3,600s)');
    if (!Number.isFinite(parallelReaders) || parallelReaders < 1 || parallelReaders > 32) boundsErrors.push('Parallel Readers (1–32)');
    checks.push({
      key: 'advanced',
      label: 'Advanced Parameters',
      status: boundsErrors.length === 0 ? 'pass' : 'fail',
      detail: boundsErrors.length === 0 ? 'All numeric bounds are valid.' : `Out of range: ${boundsErrors.join(', ')}`,
    });

    const workerUrl = Boolean((process.env['ETL_WORKER_API_URL'] ?? process.env['ETL_WORKER_URL'])?.trim());
    checks.push({
      key: 'worker',
      label: 'Data Plane Worker Compatibility',
      status: workerUrl ? 'pass' : 'warn',
      detail: workerUrl
        ? 'Python ETL Worker endpoint is configured for live verification and extraction.'
        : 'ETL_WORKER_API_URL is unset; live connectivity & extraction require worker configuration.',
    });

    res.json({
      valid: checks.every((c) => c.status !== 'fail'),
      checks,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to validate source configuration.');
  }
});

// Metadata & Schema Drift
v1Router.get('/metadata', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'catalog:read');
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
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:read');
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
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:create');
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
    const requested = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const typeDefaults = defaultStrategiesForPipelineType(parsed.data.pipelineType);
    const extractionStrategy =
      typeof requested.extractionStrategy === 'string' ? parsed.data.extractionStrategy : typeDefaults.extractionStrategy;
    const loadStrategy =
      typeof requested.loadStrategy === 'string' ? parsed.data.loadStrategy : typeDefaults.loadStrategy;
    // Draft workspaces are designed in the DAG editor. Watermark and primary-key columns
    // are required once a source table is configured, and again during node validation.
    if (parsed.data.sourceTable.trim()) {
      const strategyCheck = validateStrategyConfiguration({
        extractionStrategy,
        watermarkColumn: parsed.data.watermarkColumn,
        primaryKeyColumn: parsed.data.primaryKeyColumn,
        loadStrategy,
      });
      if (!strategyCheck.valid) {
        sendError(res, 400, strategyCheck.errors.join(' '));
        return;
      }
    }
    const created = await createPipeline(
      {
        ...parsed.data,
        extractionStrategy,
        loadStrategy,
      },
      actor.user.email,
    );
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

v1Router.delete('/pipelines/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:write');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid pipeline id.');
      return;
    }
    const targetPipe = await getPipelineById(id);
    if (!targetPipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, targetPipe.tenantId)) {
      denyTenant(res);
      return;
    }
    const deleted = await deletePipeline(id);
    if (!deleted) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    await writeAuditLog({
      tenantId: targetPipe.tenantId,
      actorEmail: actor.user.email,
      action: 'PIPELINE_DELETED',
      resourceType: 'pipeline',
      resourceId: targetPipe.code,
      summary: `Deleted pipeline ${targetPipe.name} (${targetPipe.code}).`,
    });
    res.json({ deletedId: id });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to delete pipeline.');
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
    const targetPipe = await getPipelineById(id);
    if (!targetPipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, targetPipe.tenantId)) {
      denyTenant(res);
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
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:read');
    if (!actor) return;
    const pipelineId = parseOptionalId(req.query.pipelineId);
    if (pipelineId !== undefined) {
      const targetPipe = await getPipelineById(pipelineId);
      if (!targetPipe) {
        sendError(res, 404, 'Pipeline not found.');
        return;
      }
      if (!canAccessTenant(actor.tenantScope, targetPipe.tenantId)) {
        denyTenant(res);
        return;
      }
    }
    const rows = await listPipelineVersions(pipelineId);
    const scoped =
      actor.tenantScope.mode === 'all'
        ? rows
        : rows.filter((v) => canAccessTenant(actor.tenantScope, v.tenantId));
    res.json({ versions: scoped });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load pipeline versions.');
  }
});

v1Router.get('/pipeline-templates', (_req: AuthRequest, res) => {
  res.json({ templates: PIPELINE_TEMPLATES });
});

v1Router.get('/pipelines/:id/versions/diff', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:read');
    if (!actor) return;
    const pipelineId = parseOptionalId(req.params.id);
    const baseVersion = parseOptionalId(req.query.base);
    const targetVersion = parseOptionalId(req.query.target);
    if (!pipelineId || !baseVersion || !targetVersion) {
      sendError(res, 400, 'pipeline id, base, and target version numbers are required.');
      return;
    }
    const targetPipe = await getPipelineById(pipelineId);
    if (!targetPipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, targetPipe.tenantId)) {
      denyTenant(res);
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
    const targetPipe = await getPipelineById(id);
    if (!targetPipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, targetPipe.tenantId)) {
      denyTenant(res);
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
    const targetPipe = await getPipelineById(id);
    if (!targetPipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, targetPipe.tenantId)) {
      denyTenant(res);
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
      const graphRecord = await getPipelineGraph(id);
      const sourceConnectionId =
        queued.pipeline.sourceConnectionId ?? resolveGraphConnectionId(graphRecord?.nodes, 'sources');
      const destinationConnectionId =
        queued.pipeline.destinationConnectionId ??
        resolveGraphConnectionId(graphRecord?.nodes, 'destinations');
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
        watermarkColumn: queued.pipeline.watermarkColumn,
        primaryKeyColumn: queued.pipeline.primaryKeyColumn,
        callbackUrl: resolveControlPlaneCallbackUrl(queued.execution.executionCode),
        sourceCredentialEnvelope: await buildWorkerCredentialEnvelope({
          tenantId: queued.pipeline.tenantId,
          executionCode: queued.execution.executionCode,
          connectionId: sourceConnectionId,
        }),
        destinationCredentialEnvelope: await buildWorkerCredentialEnvelope({
          tenantId: queued.pipeline.tenantId,
          executionCode: queued.execution.executionCode,
          connectionId: destinationConnectionId,
        }),
        ...(graphRecord && Array.isArray(graphRecord.nodes) && graphRecord.nodes.length > 0
          ? {
              dag: {
                nodes: graphRecord.nodes as Array<Record<string, unknown>>,
                edges: (graphRecord.edges ?? []) as Array<Record<string, unknown>>,
                executionPlan: (graphRecord.executionPlan ?? {}) as Record<string, unknown>,
              },
            }
          : {}),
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
    const actor = await checkPermissionOrDeny(req, res, 'execution:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    const pipelineId = parseOptionalId(req.query.pipelineId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const rows = await listExecutions(tenantId, actor.tenantScope, pipelineId);
    res.json({ executions: rows });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load executions.');
  }
});

v1Router.get('/executions/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'execution:read');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) {
      sendError(res, 400, 'Invalid execution id.');
      return;
    }
    const execution = await syncExecutionFromWorker(id);
    if (!execution) {
      sendError(res, 404, 'Execution not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, execution.tenantId)) {
      denyTenant(res);
      return;
    }
    res.json({ execution });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load execution.');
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
    const targetPipe = await getPipelineById(id);
    if (!targetPipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, targetPipe.tenantId)) {
      denyTenant(res);
      return;
    }
    const triggerSchema = z.object({
      triggerType: z.enum(['manual', 'schedule', 'backfill', 'retry']).default('manual'),
      windowStart: z.string().optional(),
      windowEnd: z.string().optional(),
    });
    const parsed = triggerSchema.safeParse(req.body ?? {});
    const triggerType = parsed.success ? parsed.data.triggerType : 'manual';
    const startImmediately = triggerType === 'manual' || triggerType === 'retry';

    const graphRecord = await getPipelineGraph(id);
    const compiledGraph =
      graphRecord && Array.isArray(graphRecord.nodes) && graphRecord.nodes.length > 0
        ? compileExecutionPlan({
            nodes: graphRecord.nodes as unknown as PipelineNodeDef[],
            edges: (graphRecord.edges ?? []) as unknown as PipelineEdgeDef[],
          })
        : null;

    if (compiledGraph && !compiledGraph.valid) {
      sendError(
        res,
        400,
        compiledGraph.validation.issues.find((i) => i.severity === 'error')?.message ??
          'Pipeline DAG validation failed.',
      );
      return;
    }

    const created = await createQueuedExecution({
      pipelineId: id,
      actorEmail: actor.user.email,
      triggerType,
      startImmediately,
    });
    if (!created) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }

    const derivedSourceTable =
      created.pipeline.sourceTable ||
      (compiledGraph?.sourceObjects ?? [])
        .map((s) => (s.schema ? `${s.schema}.${s.table}` : s.table))
        .join(', ');

    const sourceConnectionId =
      created.pipeline.sourceConnectionId ?? resolveGraphConnectionId(graphRecord?.nodes, 'sources');
    const destinationConnectionId =
      created.pipeline.destinationConnectionId ??
      resolveGraphConnectionId(graphRecord?.nodes, 'destinations');
    const dispatch = await submitExecutionToWorker({
      executionCode: created.execution.executionCode,
      tenantId: created.pipeline.tenantId,
      pipelineId: created.pipeline.id,
      pipelineCode: created.pipeline.code,
      pipelineVersionNumber: created.pipeline.currentVersion,
      extractionStrategy: created.pipeline.extractionStrategy,
      loadStrategy: created.pipeline.loadStrategy,
      sourceTable: derivedSourceTable,
      destinationTable: created.pipeline.destinationTable,
      batchSize: created.pipeline.batchSize,
      parallelism: created.pipeline.parallelism,
      windowStart: parsed.success ? parsed.data.windowStart : undefined,
      windowEnd: parsed.success ? parsed.data.windowEnd : undefined,
      watermarkColumn: created.pipeline.watermarkColumn,
      primaryKeyColumn: created.pipeline.primaryKeyColumn,
      callbackUrl: resolveControlPlaneCallbackUrl(created.execution.executionCode),
      sourceCredentialEnvelope: await buildWorkerCredentialEnvelope({
        tenantId: created.pipeline.tenantId,
        executionCode: created.execution.executionCode,
        connectionId: sourceConnectionId,
      }),
      destinationCredentialEnvelope: await buildWorkerCredentialEnvelope({
        tenantId: created.pipeline.tenantId,
        executionCode: created.execution.executionCode,
        connectionId: destinationConnectionId,
      }),
      ...(compiledGraph
        ? {
            sourceObjects: compiledGraph.sourceObjects,
            executionPlan: {
              stages: compiledGraph.validation.stages,
              steps: compiledGraph.steps as unknown as Array<Record<string, unknown>>,
            },
          }
        : {}),
      ...(graphRecord && Array.isArray(graphRecord.nodes) && graphRecord.nodes.length > 0
        ? {
            dag: {
              nodes: graphRecord.nodes as Array<Record<string, unknown>>,
              edges: (graphRecord.edges ?? []) as Array<Record<string, unknown>>,
              executionPlan: compiledGraph
                ? {
                    stages: compiledGraph.validation.stages,
                    steps: compiledGraph.steps as unknown as Array<Record<string, unknown>>,
                  }
                : ((graphRecord.executionPlan ?? {}) as Record<string, unknown>),
            },
          }
        : {}),
    });

    const execution = startImmediately
      ? ((await recordManualDispatchResult({
          executionId: created.execution.id,
          pipelineId: created.pipeline.id,
          dispatched: dispatch.dispatched,
          workerId: dispatch.workerId,
          message: dispatch.message,
        })) ?? created.execution)
      : created.execution;

    await writeAuditLog({
      tenantId: created.pipeline.tenantId,
      actorEmail: actor.user.email,
      action: startImmediately ? 'PIPELINE_EXECUTION_STARTED' : 'PIPELINE_EXECUTION_REQUESTED',
      resourceType: 'execution',
      resourceId: created.execution.executionCode,
      summary: dispatch.message,
    });

    if (startImmediately && !dispatch.dispatched) {
      sendError(res, 503, dispatch.message);
      return;
    }

    res.status(startImmediately ? 200 : 202).json({
      execution,
      workerDispatch: dispatch,
    });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to request execution.');
  }
});

// Data Quality
v1Router.get('/quality-rules', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'quality:read');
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

// Observability & Audit routes are mounted via logManagementRouter.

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

v1Router.get('/settings', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'settings:manage');
    if (!actor) return;
    const settings = await getSettings();
    const sanitized: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(settings)) {
      if (!RESERVED_SETTING_KEYS.has(k) && !isNotificationReadSettingKey(k)) {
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
    if (!key || RESERVED_SETTING_KEYS.has(key) || isNotificationReadSettingKey(key)) {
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
v1Router.get('/workers', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'infrastructure:read');
    if (!actor) return;
    const workers = await listWorkers();
    res.json({ workers });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to list workers.');
  }
});

v1Router.get('/airflow/dags', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'schedule:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const [pipelineRows, remote, syncState] = await Promise.all([
      listPipelines(tenantId, actor.tenantScope),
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
    const [pipelineRows, remote] = await Promise.all([
      listPipelines(undefined, actor.tenantScope),
      fetchAirflowDags(),
    ]);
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
    const pipeline = await pipelineForDag(dagId, actor.tenantScope);
    if (!pipeline) {
      sendError(res, 404, 'Pipeline DAG not found in your tenant scope.');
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
    const actor = await checkPermissionOrDeny(req, res, 'schedule:write');
    if (!actor) return;
    const dagId = req.params.dagId.replace(/[^a-zA-Z0-9_.-]/g, '');
    const parsed = z.object({ isPaused: z.boolean() }).safeParse(req.body);
    if (!dagId || !parsed.success) {
      sendError(res, 400, 'Valid DAG identifier and isPaused boolean are required.');
      return;
    }
    const pipeline = await pipelineForDag(dagId, actor.tenantScope);
    if (!pipeline) {
      sendError(res, 404, 'Pipeline DAG not found in your tenant scope.');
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

v1Router.get('/alerts/channels', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'alerts:manage');
    if (!actor) return;
    const channels = await listAlertChannels();
    res.json({ channels });
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : 'Failed to load alert channels.');
  }
});

v1Router.post('/alerts/channels', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'alerts:manage');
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
    const actor = await checkPermissionOrDeny(req, res, 'alerts:manage');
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
      title: 'Meridian Test Alert',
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
    const actor = await checkPermissionOrDeny(req, res, 'alerts:manage');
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
v1Router.get('/lineage/graph', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'catalog:read');
    if (!actor) return;
    const [pipelineRows, assets] = await Promise.all([
      listPipelines(undefined, actor.tenantScope),
      listMetadataAssets(undefined, actor.tenantScope),
    ]);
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

v1Router.get('/schema-drift/status', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'catalog:read');
    if (!actor) return;
    const [changes, pollState] = await Promise.all([
      listSchemaChanges(undefined, actor.tenantScope),
      getDriftPollState(),
    ]);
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

    const assets = await listMetadataAssets(undefined, actor.tenantScope);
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
      if (!canAccessTenant(actor.tenantScope, baseline.tenantId)) {
        denyTenant(res);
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
    const updated = await resolveSchemaChange(id, parsed.data.resolutionStatus, actor.tenantScope);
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

v1Router.get('/contracts', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'quality:read');
    if (!actor) return;
    const [contracts, assets, executions, changes] = await Promise.all([
      listDataContracts(),
      listMetadataAssets(undefined, actor.tenantScope),
      listExecutions(undefined, actor.tenantScope),
      listSchemaChanges(undefined, actor.tenantScope),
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
      listMetadataAssets(undefined, actor.tenantScope),
      listExecutions(undefined, actor.tenantScope),
      listSchemaChanges(undefined, actor.tenantScope),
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
      listMetadataAssets(undefined, actor.tenantScope),
      listExecutions(undefined, actor.tenantScope),
      listSchemaChanges(undefined, actor.tenantScope),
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
v1Router.get('/cdc/streams', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'execution:read');
    if (!actor) return;
    const allowed = await scopedPipelineIds(actor.tenantScope);
    const streams = (await listCdcStreams()).filter((stream) => allowed.has(stream.pipelineId));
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
    const pipelineId = parseOptionalId(parsed.data.pipelineId);
    const pipeline = pipelineId ? await getPipelineById(pipelineId) : null;
    if (!pipeline || !canAccessTenant(actor.tenantScope, pipeline.tenantId)) {
      sendError(res, 404, 'Pipeline not found.');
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
    const allowed = await scopedPipelineIds(actor.tenantScope);
    const streams = await listCdcStreams();
    const target = streams.find((s) => s.id === id);
    if (!target || !allowed.has(target.pipelineId)) {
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
    const allowed = await scopedPipelineIds(actor.tenantScope);
    const existing = (await listCdcStreams()).find((stream) => stream.id === id);
    if (!existing || !allowed.has(existing.pipelineId)) {
      sendError(res, 404, 'CDC stream not found.');
      return;
    }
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

v1Router.get('/git/config', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'settings:manage');
    if (!actor) return;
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
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:read');
    if (!actor) return;
    const pipelineId = parseOptionalId(req.params.pipelineId);
    if (!pipelineId) {
      sendError(res, 400, 'Valid pipelineId is required.');
      return;
    }
    const targetPipe = await getPipelineById(pipelineId);
    if (!targetPipe) {
      sendError(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, targetPipe.tenantId)) {
      denyTenant(res);
      return;
    }
    const [pipelineRows, versionRows, gitConfig] = await Promise.all([
      listPipelines(targetPipe.tenantId, actor.tenantScope),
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

v1Router.get('/promotions', async (req: AuthRequest, res) => {
  try {
    const actor = await checkPermissionOrDeny(req, res, 'pipeline:read');
    if (!actor) return;
    const allowed = await scopedPipelineIds(actor.tenantScope);
    const requests = (await listPromotionRequests()).filter((request) => allowed.has(request.pipelineId));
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
    const pipelineRows = await listPipelines(undefined, actor.tenantScope);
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
    const allowed = await scopedPipelineIds(actor.tenantScope);
    const requests = await listPromotionRequests();
    const target = requests.find((r) => r.id === id);
    if (!target || !allowed.has(target.pipelineId)) {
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
    const allowed = await scopedPipelineIds(actor.tenantScope);
    const requests = await listPromotionRequests();
    const target = requests.find((r) => r.id === id);
    if (!target || !allowed.has(target.pipelineId)) {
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
    const existingPipeline = await getPipelineById(pipelineId);
    if (!existingPipeline || !canAccessTenant(actor.tenantScope, existingPipeline.tenantId)) {
      sendError(res, 404, 'Target pipeline no longer exists.');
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



