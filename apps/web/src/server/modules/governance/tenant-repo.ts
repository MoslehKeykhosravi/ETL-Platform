import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  alertChannels,
  cdcStreams,
  dataContracts,
  getDb,
  gitRepositories,
  promotionRequests,
  secretReferences,
  tenants,
} from '@/server/database';
import type { TenantScopeFilter } from '@/server/modules/users/repository';
import { encryptSecret, generateSecretReferenceKey } from '@/server/security/crypto';
import { NotFoundError } from '@/server/security/rbac';

function emptyScope(scope: TenantScopeFilter): boolean {
  return scope.mode === 'ids' && scope.tenantIds.length === 0;
}

function whereTenant<T extends { tenantId: Parameters<typeof inArray>[0] }>(
  table: T,
  scope: TenantScopeFilter,
) {
  return scope.mode === 'all' ? undefined : inArray(table.tenantId, [...scope.tenantIds]);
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

// ── Alert Channels (tenant-scoped, secrets in secret_references) ─
export async function listAlertChannelsScoped(scope: TenantScopeFilter) {
  if (emptyScope(scope)) return [];
  const db = getDb();
  const rows = await db
    .select()
    .from(alertChannels)
    .where(whereTenant(alertChannels, scope))
    .orderBy(desc(alertChannels.createdAt));
  return rows.map(({ secretRefKey, ...rest }) => ({
    ...rest,
    hasSecret: Boolean(secretRefKey),
  }));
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
  const secretRefKey =
    params.secretValue && params.secretValue.trim().length > 0
      ? await storeTenantSecret(params.tenantId, `alert_${params.name.replace(/\W+/g, '_').slice(0, 20)}`, params.secretValue.trim())
      : null;

  const [created] = await db
    .insert(alertChannels)
    .values({
      tenantId: params.tenantId,
      name: params.name.trim(),
      channelType: params.channelType,
      endpointUrl: params.endpointUrl.trim(),
      secretRefKey,
      eventsJson: params.eventsJson,
      enabled: params.enabled,
      createdBy: params.createdBy,
    })
    .returning();
  if (!created) throw new Error('Failed to create alert channel.');
  const { secretRefKey: _redacted, ...publicRow } = created;
  return { ...publicRow, hasSecret: Boolean(_redacted) };
}

export async function deleteAlertChannelScoped(id: number, scope: TenantScopeFilter) {
  if (emptyScope(scope)) throw new NotFoundError(`Alert channel #${id} not found.`);
  const db = getDb();
  const cond =
    scope.mode === 'all'
      ? eq(alertChannels.id, id)
      : and(eq(alertChannels.id, id), inArray(alertChannels.tenantId, [...scope.tenantIds]));
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(alertChannels).where(cond).limit(1);
    if (!existing) throw new NotFoundError(`Alert channel #${id} not found.`);
    await tx.delete(alertChannels).where(cond);
    if (existing.secretRefKey) {
      await tx.delete(secretReferences).where(eq(secretReferences.referenceKey, existing.secretRefKey));
    }
    const { secretRefKey: _redacted, ...publicRow } = existing;
    return { ...publicRow, hasSecret: Boolean(_redacted) };
  });
}

// ── Data Contracts (tenant-scoped) ───────────────────────────────
export async function listDataContractsScoped(scope: TenantScopeFilter) {
  if (emptyScope(scope)) return [];
  const db = getDb();
  return db
    .select()
    .from(dataContracts)
    .where(whereTenant(dataContracts, scope))
    .orderBy(desc(dataContracts.updatedAt));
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
  return created;
}

// ── CDC Streams (tenant-scoped) ──────────────────────────────────
export async function listCdcStreamsScoped(scope: TenantScopeFilter) {
  if (emptyScope(scope)) return [];
  const db = getDb();
  return db
    .select()
    .from(cdcStreams)
    .where(whereTenant(cdcStreams, scope))
    .orderBy(desc(cdcStreams.updatedAt));
}

export async function createCdcStreamScoped(params: {
  tenantId: number;
  name: string;
  sourceConnectionId?: number | null;
  sourceEngine: 'sqlserver_cdc' | 'postgres_wal2json';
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
  return created;
}

// ── Git Repositories (tenant-scoped, secrets in secret_references) ─
export async function getGitRepositoryScoped(tenantId: number) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(gitRepositories)
    .where(eq(gitRepositories.tenantId, tenantId))
    .limit(1);
  if (!row) return null;
  const { secretRefKey, ...publicRow } = row;
  return { ...publicRow, hasToken: Boolean(secretRefKey) };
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
  const { secretRefKey: _redacted, ...publicRow } = saved;
  return { ...publicRow, hasToken: Boolean(_redacted) };
}

// ── Promotion Requests (tenant-scoped) ───────────────────────────
export async function listPromotionRequestsScoped(scope: TenantScopeFilter) {
  if (emptyScope(scope)) return [];
  const db = getDb();
  return db
    .select()
    .from(promotionRequests)
    .where(whereTenant(promotionRequests, scope))
    .orderBy(desc(promotionRequests.createdAt));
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
      status: 'pending',
      requestedBy: params.requestedBy,
      notes: params.notes ?? '',
    })
    .returning();
  return created;
}
