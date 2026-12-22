/**
 * @deprecated All Next.js API routes now use tenant-scoped repositories:
 * - `tenant-repo.ts` (alerts, contracts, CDC, GitOps, promotions)
 * - `tenant-ops-state.ts` (Airflow sync state, schema-drift poll state)
 * Retained solely for backwards reference during legacy retirement.
 */
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { getDb, platformSettings, schemaChanges } from '@/server/database';
import { decryptSecret, encryptSecret, type EncryptedEnvelope } from '@/server/security/crypto';
import type {
  AlertChannelDTO,
  AlertChannelType,
  AlertEventType,
} from '@legacy/shared/lib/phase4-ops';
import { maskAlertTarget } from '@legacy/shared/lib/phase4-ops';
import type {
  ContractEvaluationResult,
  DataContractDTO,
  DetectedSchemaDrift,
} from '@legacy/shared/lib/phase5-governance';
import type {
  CdcEngine,
  CdcStreamDTO,
  GitConfigDTO,
  PromotionEnvironment,
  PromotionRequestDTO,
  PromotionStatus,
} from '@legacy/shared/lib/phase6-release';
import { classifyCdcLag } from '@legacy/shared/lib/phase6-release';

const KEYS = {
  airflowSync: 'airflow_sync_state',
  alertChannels: 'alert_channels',
  alertSecrets: 'alert_channel_secrets',
  driftPoll: 'schema_drift_poll_state',
  contracts: 'data_contracts',
  cdcStreams: 'cdc_streams',
  gitConfig: 'git_repository_config',
  gitSecret: 'git_repository_secret',
  promotions: 'promotion_requests',
} as const;

async function readSettingJson<T>(key: string, fallback: T): Promise<T> {
  const db = getDb();
  const [row] = await db
    .select({ valueJson: platformSettings.valueJson })
    .from(platformSettings)
    .where(eq(platformSettings.settingKey, key))
    .limit(1);
  if (!row?.valueJson) {
    return fallback;
  }
  return row.valueJson as unknown as T;
}

async function writeSettingJson(
  key: string,
  category: string,
  valueJson: Record<string, unknown>,
  updatedBy: string,
): Promise<void> {
  const db = getDb();
  await db
    .insert(platformSettings)
    .values({
      settingKey: key,
      category,
      valueJson,
      updatedBy,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: platformSettings.settingKey,
      set: {
        category,
        valueJson,
        updatedBy,
        updatedAt: new Date(),
      },
    });
}

// ── Airflow Sync State ───────────────────────────────────────────
export interface AirflowSyncState {
  lastSyncedAt: string;
  status: 'not_configured' | 'synced' | 'error';
  message: string;
  remoteDagCount: number;
  syncedCount: number;
  missingCount: number;
  mismatchCount: number;
  pausedCount: number;
}

export async function getAirflowSyncState(): Promise<AirflowSyncState | null> {
  const raw = await readSettingJson<{ state?: AirflowSyncState }>(KEYS.airflowSync, {});
  return raw.state ?? null;
}

export async function saveAirflowSyncState(state: AirflowSyncState, actorEmail: string) {
  await writeSettingJson(KEYS.airflowSync, 'orchestration', { state }, actorEmail);
}

// ── Alert Channels (encrypted target storage, fail-closed) ──────
export async function listAlertChannels(): Promise<AlertChannelDTO[]> {
  const raw = await readSettingJson<{ channels?: AlertChannelDTO[] }>(KEYS.alertChannels, {});
  return Array.isArray(raw.channels) ? raw.channels : [];
}

export async function createAlertChannel(
  input: {
    name: string;
    channelType: AlertChannelType;
    target: string;
    events: AlertEventType[];
    enabled: boolean;
  },
  actorEmail: string,
): Promise<AlertChannelDTO> {
  // Encrypts fail-closed via SECRET_ENCRYPTION_KEY before persisting channel metadata.
  const envelope = encryptSecret(input.target.trim());
  const id = `ch_${crypto.randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();

  const channel: AlertChannelDTO = {
    id,
    name: input.name.trim(),
    channelType: input.channelType,
    targetMasked: maskAlertTarget(input.channelType, input.target.trim()),
    enabled: input.enabled,
    events: input.events,
    lastStatus: 'untested',
    lastMessage: null,
    lastSentAt: null,
    createdAt: now,
  };

  const [channels, secretMapRaw] = await Promise.all([
    listAlertChannels(),
    readSettingJson<{ secrets?: Record<string, EncryptedEnvelope> }>(KEYS.alertSecrets, {}),
  ]);
  const secrets = { ...(secretMapRaw.secrets ?? {}), [id]: envelope };

  await Promise.all([
    writeSettingJson(KEYS.alertChannels, 'alerting', { channels: [channel, ...channels] }, actorEmail),
    writeSettingJson(KEYS.alertSecrets, 'alerting_secrets', { secrets }, actorEmail),
  ]);
  return channel;
}

export async function getAlertChannelForDispatch(id: string): Promise<{
  channel: AlertChannelDTO;
  target: string;
} | null> {
  const [channels, secretMapRaw] = await Promise.all([
    listAlertChannels(),
    readSettingJson<{ secrets?: Record<string, EncryptedEnvelope> }>(KEYS.alertSecrets, {}),
  ]);
  const channel = channels.find((c) => c.id === id);
  const envelope = secretMapRaw.secrets?.[id];
  if (!channel || !envelope) {
    return null;
  }
  const target = decryptSecret(envelope);
  return { channel, target };
}

export async function updateAlertChannelDelivery(
  id: string,
  status: 'delivered' | 'failed' | 'not_configured',
  message: string,
  actorEmail: string,
): Promise<AlertChannelDTO | null> {
  const channels = await listAlertChannels();
  let updatedChannel: AlertChannelDTO | null = null;
  const next = channels.map((c) => {
    if (c.id !== id) return c;
    updatedChannel = {
      ...c,
      lastStatus: status,
      lastMessage: message,
      lastSentAt: new Date().toISOString(),
    };
    return updatedChannel;
  });
  await writeSettingJson(KEYS.alertChannels, 'alerting', { channels: next }, actorEmail);
  return updatedChannel;
}

export async function deleteAlertChannel(
  id: string,
  actorEmail: string,
): Promise<AlertChannelDTO | null> {
  const [channels, secretMapRaw] = await Promise.all([
    listAlertChannels(),
    readSettingJson<{ secrets?: Record<string, EncryptedEnvelope> }>(KEYS.alertSecrets, {}),
  ]);
  const removed = channels.find((c) => c.id === id) ?? null;
  if (!removed) return null;
  const nextChannels = channels.filter((c) => c.id !== id);
  const nextSecrets = { ...(secretMapRaw.secrets ?? {}) };
  delete nextSecrets[id];
  await Promise.all([
    writeSettingJson(KEYS.alertChannels, 'alerting', { channels: nextChannels }, actorEmail),
    writeSettingJson(KEYS.alertSecrets, 'alerting_secrets', { secrets: nextSecrets }, actorEmail),
  ]);
  return removed;
}

// ── Schema Drift Poll State & Events ────────────────────────────
export interface DriftPollState {
  lastPolledAt: string;
  status: 'ok' | 'drift_detected' | 'worker_not_configured';
  message: string;
  tablesScanned: number;
  newDriftsDetected: number;
}

export async function getDriftPollState(): Promise<DriftPollState | null> {
  const raw = await readSettingJson<{ state?: DriftPollState }>(KEYS.driftPoll, {});
  return raw.state ?? null;
}

export async function saveDriftPollState(state: DriftPollState, actorEmail: string) {
  await writeSettingJson(KEYS.driftPoll, 'governance', { state }, actorEmail);
}

export async function recordSchemaDriftEvents(params: {
  tenantId: number;
  connectionId: number;
  databaseName: string;
  schemaName: string;
  tableName: string;
  drifts: DetectedSchemaDrift[];
}) {
  if (params.drifts.length === 0) return [];
  const db = getDb();
  return db
    .insert(schemaChanges)
    .values(
      params.drifts.map((d) => ({
        tenantId: params.tenantId,
        connectionId: params.connectionId,
        databaseName: params.databaseName,
        schemaName: params.schemaName,
        tableName: params.tableName,
        changeType: d.changeType,
        columnName: d.columnName,
        previousType: d.previousDefinition,
        newType: d.newDefinition,
        severity: d.severity,
        resolutionStatus: 'open',
      })),
    )
    .returning();
}

// ── Data Contracts ──────────────────────────────────────────────
export async function listDataContracts(): Promise<DataContractDTO[]> {
  const raw = await readSettingJson<{ contracts?: DataContractDTO[] }>(KEYS.contracts, {});
  return Array.isArray(raw.contracts) ? raw.contracts : [];
}

export async function createDataContract(
  input: Omit<DataContractDTO, 'id' | 'createdAt' | 'lastEvaluation'>,
  actorEmail: string,
): Promise<DataContractDTO> {
  const now = new Date().toISOString();
  const contract: DataContractDTO = {
    ...input,
    id: `ctr_${crypto.randomBytes(6).toString('hex')}`,
    createdAt: now,
    lastEvaluation: null,
  };
  const existing = await listDataContracts();
  await writeSettingJson(KEYS.contracts, 'governance', { contracts: [contract, ...existing] }, actorEmail);
  return contract;
}

export async function updateDataContractEvaluation(
  id: string,
  evaluation: ContractEvaluationResult,
  actorEmail: string,
): Promise<DataContractDTO | null> {
  const existing = await listDataContracts();
  let updated: DataContractDTO | null = null;
  const next = existing.map((c) => {
    if (c.id !== id) return c;
    updated = { ...c, lastEvaluation: evaluation };
    return updated;
  });
  await writeSettingJson(KEYS.contracts, 'governance', { contracts: next }, actorEmail);
  return updated;
}

export async function deleteDataContract(
  id: string,
  actorEmail: string,
): Promise<DataContractDTO | null> {
  const existing = await listDataContracts();
  const removed = existing.find((c) => c.id === id) ?? null;
  if (!removed) return null;
  await writeSettingJson(
    KEYS.contracts,
    'governance',
    { contracts: existing.filter((c) => c.id !== id) },
    actorEmail,
  );
  return removed;
}

// ── CDC Streams ─────────────────────────────────────────────────
export async function listCdcStreams(): Promise<CdcStreamDTO[]> {
  const raw = await readSettingJson<{ streams?: CdcStreamDTO[] }>(KEYS.cdcStreams, {});
  return Array.isArray(raw.streams) ? raw.streams : [];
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
    initialLsn?: string | null;
  },
  actorEmail: string,
): Promise<CdcStreamDTO> {
  const workerConfigured = Boolean((process.env['ETL_WORKER_API_URL'] ?? process.env['ETL_WORKER_URL'])?.trim());
  const now = new Date().toISOString();
  const stream: CdcStreamDTO = {
    id: `cdc_${crypto.randomBytes(6).toString('hex')}`,
    name: input.name.trim(),
    pipelineId: input.pipelineId.trim(),
    pipelineName: input.pipelineName.trim(),
    connectionId: input.connectionId.trim(),
    sourceEngine: input.sourceEngine,
    sourceTable: input.sourceTable.trim(),
    slotOrInstance: input.slotOrInstance.trim(),
    primaryKeyColumn: input.primaryKeyColumn.trim(),
    lastCommittedLsn: input.initialLsn?.trim() || null,
    lagSeconds: null,
    status: workerConfigured ? 'healthy' : 'not_configured',
    eventsProcessed: 0,
    lastPolledAt: null,
    lastError: workerConfigured
      ? null
      : 'Data Plane worker not configured (set ETL_WORKER_URL to poll live CDC logs).',
    createdAt: now,
  };
  const existing = await listCdcStreams();
  await writeSettingJson(KEYS.cdcStreams, 'cdc', { streams: [stream, ...existing] }, actorEmail);
  return stream;
}

export async function recordCdcPollResult(
  id: string,
  result: { status: CdcStreamDTO['status']; lagSeconds?: number | null; lastError?: string | null },
  actorEmail: string,
): Promise<CdcStreamDTO | null> {
  const existing = await listCdcStreams();
  let updated: CdcStreamDTO | null = null;
  const next = existing.map((s) => {
    if (s.id !== id) return s;
    const lag = result.lagSeconds ?? s.lagSeconds;
    const lagStatus = classifyCdcLag(lag, result.status !== 'not_configured');
    updated = {
      ...s,
      status: lagStatus,
      lagSeconds: lag,
      lastPolledAt: new Date().toISOString(),
      lastError: result.lastError ?? null,
    };
    return updated;
  });
  await writeSettingJson(KEYS.cdcStreams, 'cdc', { streams: next }, actorEmail);
  return updated;
}

export async function deleteCdcStream(
  id: string,
  actorEmail: string,
): Promise<CdcStreamDTO | null> {
  const existing = await listCdcStreams();
  const removed = existing.find((s) => s.id === id) ?? null;
  if (!removed) return null;
  await writeSettingJson(
    KEYS.cdcStreams,
    'cdc',
    { streams: existing.filter((s) => s.id !== id) },
    actorEmail,
  );
  return removed;
}

// ── GitOps Integration Config (encrypted PAT, fail-closed) ──────
const DEFAULT_GIT_CONFIG: GitConfigDTO = {
  configured: false,
  provider: 'github',
  repoUrl: '',
  branch: 'main',
  rootPath: 'pipelines',
  hasToken: false,
  tokenPreview: null,
  autoSyncOnPublish: false,
  lastSyncAt: null,
  lastSyncStatus: 'not_configured',
  lastSyncMessage: 'No Git repository configured yet.',
  lastCommitSha: null,
  updatedAt: null,
  updatedBy: null,
};

export async function getGitConfig(): Promise<GitConfigDTO> {
  const raw = await readSettingJson<{ config?: Partial<GitConfigDTO> }>(KEYS.gitConfig, {});
  return { ...DEFAULT_GIT_CONFIG, ...(raw.config ?? {}) };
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
  const existing = await getGitConfig();
  let hasToken = existing.hasToken;
  let tokenPreview = existing.tokenPreview;

  if (input.clearToken) {
    await writeSettingJson(KEYS.gitSecret, 'git_secrets', { envelope: null }, actorEmail);
    hasToken = false;
    tokenPreview = null;
  } else if (input.token && input.token.trim().length > 0) {
    // Encrypts fail-closed via SECRET_ENCRYPTION_KEY before persisting token.
    const trimmed = input.token.trim();
    const envelope = encryptSecret(trimmed);
    await writeSettingJson(KEYS.gitSecret, 'git_secrets', { envelope }, actorEmail);
    hasToken = true;
    tokenPreview = trimmed.length > 6 ? `${trimmed.slice(0, 3)}••••${trimmed.slice(-2)}` : '••••';
  }

  const next: GitConfigDTO = {
    ...existing,
    configured: input.repoUrl.trim().length > 0,
    provider: input.provider,
    repoUrl: input.repoUrl.trim(),
    branch: input.branch.trim() || 'main',
    rootPath: input.rootPath.trim() || 'pipelines',
    hasToken,
    tokenPreview,
    autoSyncOnPublish: input.autoSyncOnPublish,
    lastSyncStatus: input.repoUrl.trim() ? existing.lastSyncStatus : 'not_configured',
    updatedAt: new Date().toISOString(),
    updatedBy: actorEmail,
  };
  await writeSettingJson(KEYS.gitConfig, 'git', { config: next }, actorEmail);
  return next;
}

export async function getGitTokenForSync(): Promise<string | null> {
  const raw = await readSettingJson<{ envelope?: EncryptedEnvelope | null }>(KEYS.gitSecret, {});
  if (!raw.envelope) {
    return null;
  }
  return decryptSecret(raw.envelope);
}

export async function updateGitSyncStatus(
  status: GitConfigDTO['lastSyncStatus'],
  message: string,
  commitSha: string | null,
  actorEmail: string,
): Promise<GitConfigDTO> {
  const existing = await getGitConfig();
  const next: GitConfigDTO = {
    ...existing,
    lastSyncAt: new Date().toISOString(),
    lastSyncStatus: status,
    lastSyncMessage: message,
    lastCommitSha: commitSha,
  };
  await writeSettingJson(KEYS.gitConfig, 'git', { config: next }, actorEmail);
  return next;
}

// ── Environment Promotion Requests ──────────────────────────────
export async function listPromotionRequests(): Promise<PromotionRequestDTO[]> {
  const raw = await readSettingJson<{ promotions?: PromotionRequestDTO[] }>(KEYS.promotions, {});
  return Array.isArray(raw.promotions) ? raw.promotions : [];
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
  requestedBy: string,
): Promise<PromotionRequestDTO> {
  const request: PromotionRequestDTO = {
    id: `prm_${crypto.randomBytes(6).toString('hex')}`,
    pipelineId: String(input.pipelineId),
    pipelineName: input.pipelineName,
    versionNumber: input.versionNumber,
    fromEnvironment: input.fromEnvironment,
    toEnvironment: input.toEnvironment,
    status: 'pending_approval',
    summary: input.summary.trim(),
    requestedBy,
    requestedAt: new Date().toISOString(),
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    promotedAt: null,
  };
  const existing = await listPromotionRequests();
  await writeSettingJson(KEYS.promotions, 'promotions', { promotions: [request, ...existing] }, requestedBy);
  return request;
}

export async function updatePromotionRequest(
  id: string,
  patch: Partial<{
    status: PromotionStatus;
    reviewedBy: string | null;
    reviewedAt: string | null;
    reviewNote: string | null;
    promotedAt: string | null;
  }>,
  actorEmail: string,
): Promise<PromotionRequestDTO | null> {
  const existing = await listPromotionRequests();
  let updated: PromotionRequestDTO | null = null;
  const next = existing.map((p) => {
    if (p.id !== id) return p;
    updated = { ...p, ...patch };
    return updated;
  });
  await writeSettingJson(KEYS.promotions, 'promotions', { promotions: next }, actorEmail);
  return updated;
}
