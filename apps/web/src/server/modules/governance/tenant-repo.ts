import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  alertChannels,
  cdcStreams,
  dataContracts,
  getDb,
  gitRepositories,
  pipelines,
  promotionRequests,
  secretReferences,
  tenants,
} from '@/server/database';
import type { TenantScopeFilter } from '@/server/modules/users/repository';
import { decryptSecret, encryptSecret, generateSecretReferenceKey } from '@/server/security/crypto';
import { BadRequestError, ForbiddenError, NotFoundError } from '@/server/security/rbac';

function emptyScope(scope: TenantScopeFilter): boolean {
  return scope.mode === 'ids' && scope.tenantIds.length === 0;
}

function whereTenant<T extends { tenantId: Parameters<typeof inArray>[0] }>(
  table: T,
  scope: TenantScopeFilter,
) {
  return scope.mode === 'all' ? undefined : inArray(table.tenantId, [...scope.tenantIds]);
}

function whereIdAndTenant<
  T extends { id: Parameters<typeof eq>[0]; tenantId: Parameters<typeof inArray>[0] },
>(table: T, id: number, scope: TenantScopeFilter) {
  return scope.mode === 'all'
    ? eq(table.id, id)
    : and(eq(table.id, id), inArray(table.tenantId, [...scope.tenantIds]));
}

export async function resolveGovernanceWriteTenantId(
  scope: TenantScopeFilter,
  requestedTenantId?: number | null,
): Promise<number> {
  if (scope.mode === 'ids') {
    if (scope.tenantIds.length === 0) {
      throw new ForbiddenError('No active tenant assigned to your account.');
    }
    if (requestedTenantId !== undefined && requestedTenantId !== null) {
      if (!scope.tenantIds.includes(requestedTenantId)) {
        throw new ForbiddenError('Cross-tenant access denied.');
      }
      return requestedTenantId;
    }
    return scope.tenantIds[0]!;
  }

  if (requestedTenantId !== undefined && requestedTenantId !== null && requestedTenantId > 0) {
    return requestedTenantId;
  }
  const db = getDb();
  const [first] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .orderBy(asc(tenants.id))
    .limit(1);
  if (!first) {
    throw new BadRequestError('No tenant exists yet. Create a tenant before configuring governance resources.');
  }
  return first.id;
}

export function maskSecretTarget(target: string): string {
  const trimmed = target.trim();
  if (trimmed.includes('@') && !trimmed.startsWith('http')) {
    const [local, domain] = trimmed.split('@');
    if (!domain) return '***';
    return `${(local ?? '').slice(0, 2)}***@${domain}`;
  }
  try {
    const parsed = new URL(trimmed);
    const tail = parsed.pathname.length > 8 ? `...${parsed.pathname.slice(-4)}` : '';
    return `${parsed.origin}${tail}`;
  } catch {
    return trimmed.length > 6 ? `${trimmed.slice(0, 3)}***${trimmed.slice(-2)}` : '***';
  }
}

async function storeTenantSecret(
  tenantId: number,
  resourceCode: string,
  plaintext: string,
): Promise<string> {
  const db = getDb();
  const [tenant] = await db
    .select({ code: tenants.code })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) {
    throw new NotFoundError(`Tenant #${tenantId} not found.`);
  }
  const envelope = encryptSecret(plaintext);
  const refKey = generateSecretReferenceKey(tenant.code, resourceCode);
  await db.insert(secretReferences).values({
    tenantId,
    referenceKey: refKey,
    cipherText: envelope.cipherText,
    iv: envelope.iv,
    authTag: envelope.authTag,
    keyVersion: envelope.keyVersion,
  });
  return refKey;
}

async function readDecryptedSecret(refKey: string | null): Promise<string | null> {
  if (!refKey) return null;
  const db = getDb();
  const [row] = await db
    .select()
    .from(secretReferences)
    .where(eq(secretReferences.referenceKey, refKey))
    .limit(1);
  if (!row) return null;
  return decryptSecret({
    cipherText: row.cipherText,
    iv: row.iv,
    authTag: row.authTag,
    keyVersion: row.keyVersion,
  });
}

// ── Alert Channels (tenant-scoped, secrets in secret_references) ─
function toPublicAlertChannel(
  row: typeof alertChannels.$inferSelect,
  delivery?: { status: string; message: string },
) {
  const { secretRefKey, ...rest } = row;
  return {
    ...rest,
    targetMasked: row.endpointUrl,
    events: Array.isArray(row.eventsJson) ? row.eventsJson : [],
    hasSecret: Boolean(secretRefKey),
    ...(delivery ? { lastDeliveryStatus: delivery.status, lastDeliveryMessage: delivery.message } : {}),
  };
}

export async function listAlertChannelsScoped(scope: TenantScopeFilter) {
  if (emptyScope(scope)) return [];
  const db = getDb();
  const rows = await db
    .select()
    .from(alertChannels)
    .where(whereTenant(alertChannels, scope))
    .orderBy(desc(alertChannels.createdAt));
  return rows.map((row) => toPublicAlertChannel(row));
}

export async function createAlertChannelScoped(params: {
  tenantId: number;
  name: string;
  channelType: string;
  endpointUrl: string;
  secretValue?: string;
  eventsJson: string[];
  enabled: boolean;
  createdBy: string;
}) {
  const db = getDb();
  const rawSecret = params.secretValue?.trim() || params.endpointUrl.trim();
  const maskedEndpoint =
    params.secretValue && params.secretValue.trim().length > 0
      ? params.endpointUrl.trim()
      : maskSecretTarget(params.endpointUrl);
  const secretRefKey = rawSecret
    ? await storeTenantSecret(
        params.tenantId,
        `alert_${params.name.replace(/\W+/g, '_').slice(0, 20)}`,
        rawSecret,
      )
    : null;

  const [created] = await db
    .insert(alertChannels)
    .values({
      tenantId: params.tenantId,
      name: params.name.trim(),
      channelType: params.channelType,
      endpointUrl: maskedEndpoint,
      secretRefKey,
      eventsJson: params.eventsJson,
      enabled: params.enabled,
      createdBy: params.createdBy,
    })
    .returning();
  if (!created) throw new Error('Failed to create alert channel.');
  return toPublicAlertChannel(created);
}

export async function getAlertChannelForDispatchScoped(id: number, scope: TenantScopeFilter) {
  if (emptyScope(scope)) return null;
  const db = getDb();
  const [row] = await db
    .select()
    .from(alertChannels)
    .where(whereIdAndTenant(alertChannels, id, scope))
    .limit(1);
  if (!row) return null;
  const target = (await readDecryptedSecret(row.secretRefKey)) ?? row.endpointUrl;
  return {
    channel: toPublicAlertChannel(row),
    target,
  };
}

export async function touchAlertChannelDeliveryScoped(
  id: number,
  scope: TenantScopeFilter,
  status: string,
  message: string,
) {
  if (emptyScope(scope)) return null;
  const db = getDb();
  const [updated] = await db
    .update(alertChannels)
    .set({ updatedAt: new Date() })
    .where(whereIdAndTenant(alertChannels, id, scope))
    .returning();
  return updated ? toPublicAlertChannel(updated, { status, message }) : null;
}

export async function deleteAlertChannelScoped(id: number, scope: TenantScopeFilter) {
  if (emptyScope(scope)) throw new NotFoundError(`Alert channel #${id} not found.`);
  const db = getDb();
  const cond = whereIdAndTenant(alertChannels, id, scope);
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(alertChannels).where(cond).limit(1);
    if (!existing) throw new NotFoundError(`Alert channel #${id} not found.`);
    await tx.delete(alertChannels).where(cond);
    if (existing.secretRefKey) {
      await tx.delete(secretReferences).where(eq(secretReferences.referenceKey, existing.secretRefKey));
    }
    return toPublicAlertChannel(existing);
  });
}

// ── Data Contracts (tenant-scoped) ───────────────────────────────
function toPublicDataContract(row: typeof dataContracts.$inferSelect) {
  const schemaMeta = (row.schemaJson ?? {}) as Record<string, unknown>;
  const requiredColumns = Array.isArray(schemaMeta['requiredColumns'])
    ? (schemaMeta['requiredColumns'] as Array<{
        name: string;
        dataType?: string;
        nullable?: boolean;
        primaryKey?: boolean;
      }>)
    : [];
  const rawMode = schemaMeta['enforcementMode'];
  const enforcementMode: 'block_pipeline' | 'quarantine' | 'warn_only' =
    rawMode === 'quarantine' || rawMode === 'warn_only' ? rawMode : 'block_pipeline';
  const maxFreshnessMinutes =
    typeof schemaMeta['maxFreshnessMinutes'] === 'number'
      ? schemaMeta['maxFreshnessMinutes']
      : 60;
  const minRowCount =
    typeof schemaMeta['minRowCount'] === 'number' ? schemaMeta['minRowCount'] : 0;
  const blockOnBreakingDrift =
    typeof schemaMeta['blockOnBreakingDrift'] === 'boolean'
      ? schemaMeta['blockOnBreakingDrift']
      : true;
  const producerTeam =
    typeof schemaMeta['producerTeam'] === 'string' ? schemaMeta['producerTeam'] : 'Data Platform';
  const consumerTeam =
    typeof schemaMeta['consumerTeam'] === 'string' ? schemaMeta['consumerTeam'] : 'Analytics';
  const lastEvaluation = (schemaMeta['lastEvaluation'] as Record<string, unknown> | undefined) ?? null;

  return {
    ...row,
    producerTeam,
    consumerTeam,
    targetTable: row.datasetName,
    enabled: row.status === 'active',
    enforcementMode,
    maxFreshnessMinutes,
    minRowCount,
    blockOnBreakingDrift,
    requiredColumns,
    lastEvaluation,
    createdAtIso: row.createdAt.toISOString(),
  };
}

export async function listDataContractsScoped(scope: TenantScopeFilter) {
  if (emptyScope(scope)) return [];
  const db = getDb();
  const rows = await db
    .select()
    .from(dataContracts)
    .where(whereTenant(dataContracts, scope))
    .orderBy(desc(dataContracts.updatedAt));
  return rows.map(toPublicDataContract);
}

export async function getDataContractByIdScoped(id: number, scope: TenantScopeFilter) {
  if (emptyScope(scope)) return null;
  const db = getDb();
  const [row] = await db
    .select()
    .from(dataContracts)
    .where(whereIdAndTenant(dataContracts, id, scope))
    .limit(1);
  return row ? toPublicDataContract(row) : null;
}

export async function createDataContractScoped(params: {
  tenantId: number;
  name: string;
  datasetName: string;
  version?: number;
  status?: string;
  schemaJson: Record<string, unknown>;
  rulesJson: Record<string, unknown>[];
  owner: string;
}) {
  const db = getDb();
  const [created] = await db
    .insert(dataContracts)
    .values({
      tenantId: params.tenantId,
      name: params.name.trim(),
      datasetName: params.datasetName.trim(),
      version: params.version ?? 1,
      status: params.status ?? 'active',
      schemaJson: params.schemaJson,
      rulesJson: params.rulesJson,
      owner: params.owner,
    })
    .returning();
  return created ? toPublicDataContract(created) : null;
}

export async function updateDataContractEvaluationScoped(
  id: number,
  scope: TenantScopeFilter,
  evaluation: Record<string, unknown>,
) {
  if (emptyScope(scope)) return null;
  const db = getDb();
  const cond = whereIdAndTenant(dataContracts, id, scope);
  const [existing] = await db.select().from(dataContracts).where(cond).limit(1);
  if (!existing) return null;
  const nextSchemaJson = {
    ...(existing.schemaJson ?? {}),
    lastEvaluation: evaluation,
  };
  const [updated] = await db
    .update(dataContracts)
    .set({
      schemaJson: nextSchemaJson,
      updatedAt: new Date(),
    })
    .where(cond)
    .returning();
  return updated ? toPublicDataContract(updated) : null;
}

export async function deleteDataContractScoped(id: number, scope: TenantScopeFilter) {
  if (emptyScope(scope)) return null;
  const db = getDb();
  const [deleted] = await db
    .delete(dataContracts)
    .where(whereIdAndTenant(dataContracts, id, scope))
    .returning();
  return deleted ? toPublicDataContract(deleted) : null;
}

// ── CDC Streams (tenant-scoped) ──────────────────────────────────
function toPublicCdcStream(row: typeof cdcStreams.$inferSelect) {
  const cfg = (row.configJson ?? {}) as Record<string, unknown>;
  return {
    ...row,
    slotOrInstance: row.slotOrCaptureName,
    lastError: typeof cfg['lastError'] === 'string' ? cfg['lastError'] : null,
    lastPolledAt: typeof cfg['lastPolledAt'] === 'string' ? cfg['lastPolledAt'] : null,
  };
}

export async function listCdcStreamsScoped(scope: TenantScopeFilter) {
  if (emptyScope(scope)) return [];
  const db = getDb();
  const rows = await db
    .select()
    .from(cdcStreams)
    .where(whereTenant(cdcStreams, scope))
    .orderBy(desc(cdcStreams.updatedAt));
  return rows.map(toPublicCdcStream);
}

export async function getCdcStreamByIdScoped(id: number, scope: TenantScopeFilter) {
  if (emptyScope(scope)) return null;
  const db = getDb();
  const [row] = await db
    .select()
    .from(cdcStreams)
    .where(whereIdAndTenant(cdcStreams, id, scope))
    .limit(1);
  return row ? toPublicCdcStream(row) : null;
}

export async function createCdcStreamScoped(params: {
  tenantId: number;
  name: string;
  sourceConnectionId?: number | null;
  sourceEngine: string;
  slotOrCaptureName: string;
  configJson?: Record<string, unknown>;
  createdBy: string;
}) {
  const db = getDb();
  const [created] = await db
    .insert(cdcStreams)
    .values({
      tenantId: params.tenantId,
      name: params.name.trim(),
      sourceConnectionId: params.sourceConnectionId ?? null,
      sourceEngine: params.sourceEngine,
      slotOrCaptureName: params.slotOrCaptureName.trim(),
      status: 'not_configured',
      configJson: params.configJson ?? {},
      createdBy: params.createdBy,
    })
    .returning();
  return created ? toPublicCdcStream(created) : null;
}

export async function recordCdcPollResultScoped(
  id: number,
  scope: TenantScopeFilter,
  result: { status: string; lastError: string | null; lastLsn?: string | null },
) {
  if (emptyScope(scope)) return null;
  const db = getDb();
  const cond = whereIdAndTenant(cdcStreams, id, scope);
  const [existing] = await db.select().from(cdcStreams).where(cond).limit(1);
  if (!existing) return null;
  const nextConfig = {
    ...(existing.configJson ?? {}),
    lastError: result.lastError,
    lastPolledAt: new Date().toISOString(),
  };
  const [updated] = await db
    .update(cdcStreams)
    .set({
      status: result.status,
      lastLsn: result.lastLsn ?? existing.lastLsn,
      configJson: nextConfig,
      updatedAt: new Date(),
    })
    .where(cond)
    .returning();
  return updated ? toPublicCdcStream(updated) : null;
}

export async function deleteCdcStreamScoped(id: number, scope: TenantScopeFilter) {
  if (emptyScope(scope)) return null;
  const db = getDb();
  const [deleted] = await db
    .delete(cdcStreams)
    .where(whereIdAndTenant(cdcStreams, id, scope))
    .returning();
  return deleted ? toPublicCdcStream(deleted) : null;
}

// ── Git Repositories (tenant-scoped, secrets in secret_references) ─
function toPublicGitConfig(row: typeof gitRepositories.$inferSelect | null) {
  if (!row) {
    return {
      configured: false,
      provider: 'github',
      repoUrl: '',
      branch: 'main',
      rootPath: 'pipelines/',
      hasToken: false,
      lastSyncedAt: null as string | null,
      updatedBy: null as string | null,
    };
  }
  const { secretRefKey, ...publicRow } = row;
  return {
    ...publicRow,
    configured: Boolean(publicRow.repositoryUrl),
    repoUrl: publicRow.repositoryUrl,
    branch: publicRow.defaultBranch,
    rootPath: publicRow.manifestPath,
    hasToken: Boolean(secretRefKey),
    lastSyncedAt: publicRow.lastSyncedAt ? publicRow.lastSyncedAt.toISOString() : null,
  };
}

export async function getGitRepositoryScoped(tenantId: number) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(gitRepositories)
    .where(eq(gitRepositories.tenantId, tenantId))
    .limit(1);
  return toPublicGitConfig(row ?? null);
}

export async function getGitRepositoryTokenForSync(tenantId: number): Promise<string | null> {
  const db = getDb();
  const [row] = await db
    .select({ secretRefKey: gitRepositories.secretRefKey })
    .from(gitRepositories)
    .where(eq(gitRepositories.tenantId, tenantId))
    .limit(1);
  return readDecryptedSecret(row?.secretRefKey ?? null);
}

export async function updateGitRepositorySyncScoped(tenantId: number, updatedBy: string) {
  const db = getDb();
  const [updated] = await db
    .update(gitRepositories)
    .set({
      lastSyncedAt: new Date(),
      updatedBy,
      updatedAt: new Date(),
    })
    .where(eq(gitRepositories.tenantId, tenantId))
    .returning();
  return toPublicGitConfig(updated ?? null);
}

export async function upsertGitRepositoryScoped(params: {
  tenantId: number;
  provider: string;
  repositoryUrl: string;
  defaultBranch: string;
  manifestPath: string;
  token?: string;
  clearToken?: boolean;
  updatedBy: string;
}) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(gitRepositories)
    .where(eq(gitRepositories.tenantId, params.tenantId))
    .limit(1);

  let nextSecretRefKey = existing?.secretRefKey ?? null;
  if (params.clearToken && existing?.secretRefKey) {
    await db.delete(secretReferences).where(eq(secretReferences.referenceKey, existing.secretRefKey));
    nextSecretRefKey = null;
  } else if (params.token && params.token.trim().length > 0) {
    if (existing?.secretRefKey) {
      await db.delete(secretReferences).where(eq(secretReferences.referenceKey, existing.secretRefKey));
    }
    nextSecretRefKey = await storeTenantSecret(params.tenantId, 'git_pat', params.token.trim());
  }

  const now = new Date();
  const [saved] = await db
    .insert(gitRepositories)
    .values({
      tenantId: params.tenantId,
      provider: params.provider,
      repositoryUrl: params.repositoryUrl.trim(),
      defaultBranch: params.defaultBranch.trim() || 'main',
      manifestPath: params.manifestPath.trim() || 'pipelines/',
      secretRefKey: nextSecretRefKey,
      updatedBy: params.updatedBy,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: gitRepositories.tenantId,
      set: {
        provider: params.provider,
        repositoryUrl: params.repositoryUrl.trim(),
        defaultBranch: params.defaultBranch.trim() || 'main',
        manifestPath: params.manifestPath.trim() || 'pipelines/',
        secretRefKey: nextSecretRefKey,
        updatedBy: params.updatedBy,
        updatedAt: now,
      },
    })
    .returning();
  if (!saved) throw new Error('Failed to save Git repository configuration.');
  return toPublicGitConfig(saved);
}

// ── Promotion Requests (tenant-scoped) ───────────────────────────
export async function listPromotionRequestsScoped(scope: TenantScopeFilter) {
  if (emptyScope(scope)) return [];
  const db = getDb();
  const rows = await db
    .select({
      promotion: promotionRequests,
      pipelineName: pipelines.name,
    })
    .from(promotionRequests)
    .leftJoin(pipelines, eq(promotionRequests.pipelineId, pipelines.id))
    .where(whereTenant(promotionRequests, scope))
    .orderBy(desc(promotionRequests.createdAt));

  return rows.map(({ promotion, pipelineName }) => ({
    ...promotion,
    pipelineName: pipelineName ?? `Pipeline #${promotion.pipelineId}`,
  }));
}

export async function getPromotionRequestByIdScoped(id: number, scope: TenantScopeFilter) {
  if (emptyScope(scope)) return null;
  const db = getDb();
  const [row] = await db
    .select({
      promotion: promotionRequests,
      pipelineName: pipelines.name,
    })
    .from(promotionRequests)
    .leftJoin(pipelines, eq(promotionRequests.pipelineId, pipelines.id))
    .where(whereIdAndTenant(promotionRequests, id, scope))
    .limit(1);
  if (!row) return null;
  return {
    ...row.promotion,
    pipelineName: row.pipelineName ?? `Pipeline #${row.promotion.pipelineId}`,
  };
}

export async function createPromotionRequestScoped(params: {
  tenantId: number;
  pipelineId: number;
  versionNumber: number;
  fromEnvironment: string;
  toEnvironment: string;
  requestedBy: string;
  notes?: string;
}) {
  const db = getDb();
  const [created] = await db
    .insert(promotionRequests)
    .values({
      tenantId: params.tenantId,
      pipelineId: params.pipelineId,
      versionNumber: params.versionNumber,
      fromEnvironment: params.fromEnvironment,
      toEnvironment: params.toEnvironment,
      status: 'pending_approval',
      requestedBy: params.requestedBy,
      notes: params.notes ?? '',
    })
    .returning();
  return created;
}

export async function updatePromotionRequestScoped(
  id: number,
  scope: TenantScopeFilter,
  patch: {
    status: string;
    approvedBy?: string | null;
    notes?: string;
  },
) {
  if (emptyScope(scope)) return null;
  const db = getDb();
  const [updated] = await db
    .update(promotionRequests)
    .set({
      status: patch.status,
      ...(patch.approvedBy !== undefined ? { approvedBy: patch.approvedBy } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      updatedAt: new Date(),
    })
    .where(whereIdAndTenant(promotionRequests, id, scope))
    .returning();
  return updated ?? null;
}

