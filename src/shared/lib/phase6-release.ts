/**
 * Pure, browser-safe helpers and DTO contracts for Phase 6:
 * - CDC Log Readers (lag classification, LSN ordering)
 * - Git Integration (URL/path/branch validation, secret masking, manifest builder)
 * - Environment Promotion Approvals (progression rules, separation of duties)
 *
 * IMPORTANT: No Node.js built-ins here — imported by both client and server.
 */

export type CdcEngine = 'postgresql_logical' | 'sql_server_cdc' | 'mysql_binlog';
export type CdcLagStatus = 'healthy' | 'warning' | 'critical' | 'not_configured';

export interface CdcStreamDTO {
  id: string;
  name: string;
  pipelineId: string;
  pipelineName: string;
  connectionId: string;
  sourceEngine: CdcEngine;
  sourceTable: string;
  slotOrInstance: string;
  primaryKeyColumn: string;
  lastCommittedLsn: string | null;
  lagSeconds: number | null;
  status: CdcLagStatus;
  eventsProcessed: number;
  lastPolledAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface GitConfigDTO {
  configured: boolean;
  provider: 'github' | 'gitlab' | 'azure_devops' | 'generic';
  repoUrl: string;
  branch: string;
  rootPath: string;
  hasToken: boolean;
  tokenPreview: string | null;
  autoSyncOnPublish: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: 'idle' | 'healthy' | 'warning' | 'not_configured' | 'failed';
  lastSyncMessage: string | null;
  lastCommitSha: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export type PromotionEnvironment = 'development' | 'test' | 'staging' | 'production';
export type PromotionStatus = 'pending_approval' | 'approved' | 'rejected' | 'promoted';

export interface PromotionRequestDTO {
  id: string;
  pipelineId: string;
  pipelineName: string;
  versionNumber: number;
  fromEnvironment: PromotionEnvironment;
  toEnvironment: PromotionEnvironment;
  status: PromotionStatus;
  summary: string;
  requestedBy: string;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  promotedAt: string | null;
}

export const ENV_ORDER: readonly PromotionEnvironment[] = [
  'development',
  'test',
  'staging',
  'production',
] as const;

const PG_LSN_RE = /^([0-9a-fA-F]+)\/([0-9a-fA-F]+)$/;
const HEX_LSN_RE = /^0x[0-9a-fA-F]+$/;
const BRANCH_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;

function parseLsn(value: string): { kind: 'pg' | 'hex'; value: bigint } | null {
  const trimmed = value.trim();
  const pgMatch = PG_LSN_RE.exec(trimmed);
  if (pgMatch) {
    const hi = BigInt(`0x${pgMatch[1]}`);
    const lo = BigInt(`0x${pgMatch[2]}`);
    return { kind: 'pg', value: (hi << 32n) | lo };
  }
  if (HEX_LSN_RE.test(trimmed)) {
    return { kind: 'hex', value: BigInt(trimmed) };
  }
  return null;
}

export function compareLsn(a: string, b: string): -1 | 0 | 1 {
  const parsedA = parseLsn(a);
  const parsedB = parseLsn(b);
  if (!parsedA || !parsedB) {
    throw new Error(`Invalid LSN format: "${a}" vs "${b}"`);
  }
  if (parsedA.kind !== parsedB.kind) {
    throw new Error(`Cannot compare mixed LSN formats: "${a}" vs "${b}"`);
  }
  if (parsedA.value < parsedB.value) return -1;
  if (parsedA.value > parsedB.value) return 1;
  return 0;
}

export function classifyCdcLag(lagSeconds: number | null | undefined, configured = true): CdcLagStatus {
  if (!configured) return 'not_configured';
  if (lagSeconds === null || lagSeconds === undefined || Number.isNaN(lagSeconds)) {
    return 'not_configured';
  }
  if (lagSeconds < 0) return 'warning';
  if (lagSeconds <= 60) return 'healthy';
  if (lagSeconds <= 300) return 'warning';
  return 'critical';
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [, aStr, bStr] = ipv4Match;
    const a = Number(aStr);
    const b = Number(bStr);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function validateGitRepositoryConfig(input: {
  repoUrl: string;
  branch: string;
  rootPath: string;
}): { valid: true; normalized: { repoUrl: string; branch: string; rootPath: string } } | { valid: false; reason: string } {
  const repoUrl = input.repoUrl.trim();
  const branch = input.branch.trim();
  const rootPath = input.rootPath.trim().replace(/^\/+|\/+$/g, '');

  let parsed: URL;
  try {
    parsed = new URL(repoUrl);
  } catch {
    return { valid: false, reason: 'Repository URL must be a valid HTTPS URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Only HTTPS Git repository URLs are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Do not embed credentials inside the repository URL; use the encrypted token field.' };
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return { valid: false, reason: 'Private, loopback, and metadata hostnames are blocked for Git repositories.' };
  }

  if (!BRANCH_NAME_RE.test(branch) || branch.includes('..') || branch.endsWith('.lock') || branch.endsWith('/')) {
    return { valid: false, reason: 'Branch name contains invalid characters.' };
  }

  if (rootPath) {
    const segments = rootPath.split('/');
    if (segments.some((seg) => seg === '..' || seg === '.' || seg.trim() === '' || /[^A-Za-z0-9._-]/.test(seg))) {
      return { valid: false, reason: 'Root path must be a safe relative folder path without traversal segments.' };
    }
  }

  return {
    valid: true,
    normalized: {
      repoUrl: repoUrl.replace(/\/+$/, ''),
      branch,
      rootPath: rootPath || 'pipelines',
    },
  };
}

export function maskGitToken(token: string | null | undefined): string | null {
  const trimmed = (token ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function sanitizeManifestSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'pipeline'
  );
}

const SECRET_KEY_RE = /(password|secret|token|api[_-]?key|credential|dsn|connection[_-]?string)/i;

function stripSensitiveKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripSensitiveKeys);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_RE.test(k)) {
        out[k] = '[REDACTED_SECRET_REF]';
      } else {
        out[k] = stripSensitiveKeys(v);
      }
    }
    return out;
  }
  return value;
}

export function buildPipelineGitManifest(
  pipeline: {
    name: string;
    description?: string | null;
    environment: string;
    extractionMode: string;
    targetTable: string;
    sourceTable?: string | null;
    scheduleCron?: string | null;
    watermarkColumn?: string | null;
    configJson?: Record<string, unknown> | null;
  },
  versionNumber: number,
  rootPath = 'pipelines',
): {
  filePath: string;
  content: string;
  checksum: string;
  manifest: Record<string, unknown>;
} {
  const safeRoot = rootPath.replace(/^\/+|\/+$/g, '') || 'pipelines';
  const slug = sanitizeManifestSlug(pipeline.name);
  const manifest: Record<string, unknown> = {
    apiVersion: 'meridian.dataops/v1',
    kind: 'Pipeline',
    metadata: {
      name: pipeline.name,
      slug,
      version: versionNumber,
      environment: pipeline.environment,
      description: pipeline.description ?? '',
    },
    spec: {
      extractionMode: pipeline.extractionMode,
      sourceTable: pipeline.sourceTable ?? null,
      targetTable: pipeline.targetTable,
      scheduleCron: pipeline.scheduleCron ?? null,
      watermarkColumn: pipeline.watermarkColumn ?? null,
      config: stripSensitiveKeys(pipeline.configJson ?? {}),
    },
  };
  const content = JSON.stringify(manifest, null, 2);
  // Pure JS deterministic FNV-1a 64-bit checksum for browser + server parity.
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let i = 0; i < content.length; i += 1) {
    hash ^= BigInt(content.charCodeAt(i));
    hash = (hash * prime) & 0xffffffffffffffffn;
  }
  const checksum = hash.toString(16).padStart(16, '0');
  return {
    filePath: `${safeRoot}/${slug}.v${versionNumber}.json`,
    content,
    checksum,
    manifest,
  };
}

export function validatePromotionRequest(
  currentEnv: string,
  targetEnv: string,
): { valid: true } | { valid: false; reason: string } {
  const fromIdx = ENV_ORDER.indexOf(currentEnv as PromotionEnvironment);
  const toIdx = ENV_ORDER.indexOf(targetEnv as PromotionEnvironment);
  if (fromIdx === -1) {
    return { valid: false, reason: `Unknown source environment "${currentEnv}".` };
  }
  if (toIdx === -1) {
    return { valid: false, reason: `Unknown target environment "${targetEnv}".` };
  }
  if (fromIdx === toIdx) {
    return { valid: false, reason: `Pipeline is already in ${targetEnv}.` };
  }
  if (toIdx < fromIdx) {
    return {
      valid: false,
      reason: `Downgrading from ${currentEnv} to ${targetEnv} is blocked; use Version Control rollback instead.`,
    };
  }
  if (toIdx - fromIdx > 1) {
    return {
      valid: false,
      reason: `Environments cannot be skipped. Promote from ${currentEnv} to ${ENV_ORDER[fromIdx + 1]} first.`,
    };
  }
  return { valid: true };
}

export function canApprovePromotion(input: {
  requesterEmail: string;
  approverEmail: string;
  targetEnv: string;
}): { allowed: true } | { allowed: false; reason: string } {
  const requester = input.requesterEmail.trim().toLowerCase();
  const approver = input.approverEmail.trim().toLowerCase();
  if (!approver) {
    return { allowed: false, reason: 'Approver identity is required.' };
  }
  if (input.targetEnv === 'production' && requester === approver) {
    return {
      allowed: false,
      reason: 'Separation of duties violation: production promotions must be approved by a different user.',
    };
  }
  return { allowed: true };
}
