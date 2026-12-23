import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { getDb, workerIdentities } from '@/server/database';
import { ForbiddenError, UnauthorizedError } from './rbac';

export type WorkerScope =
  | 'jobs:claim'
  | 'jobs:heartbeat'
  | 'jobs:complete'
  | 'executions:events'
  | 'executions:credentials'
  | 'logs:purge';

export interface AuthenticatedWorker {
  workerId: string;
  authMode: 'db_identity' | 'env_registry' | 'legacy_shared';
  scopes: readonly string[];
}

export interface EnvWorkerEntry {
  token: string;
  scopes: readonly string[];
}

export interface DbWorkerIdentityRow {
  id: number;
  workerId: string;
  tokenHash: string;
  scopesJson: string[] | null;
  status: string;
  expiresAt?: Date | string | null;
}

export interface WorkerAuthDeps {
  lookupDbIdentity?: (workerId: string) => Promise<DbWorkerIdentityRow | null>;
  touchLastSeen?: (identityId: number) => void;
  warn?: (message: string) => void;
  envRegistryJson?: string;
  legacySharedToken?: string;
  allowLegacyShared?: boolean;
  nodeEnv?: string;
}

/**
 * Unambiguous worker authentication precedence policy:
 *
 * 1. PostgreSQL `worker_identities` (authoritative primary store):
 *    - Checked whenever a token uses the `mwrk_<workerId>_<secret>` format, OR when
 *      a claimed `workerId` is present (so a revoked DB identity cannot be bypassed via
 *      `ETL_WORKER_TOKENS_JSON` or `ETL_WORKER_API_TOKEN`).
 *    - If a DB row EXISTS and is revoked/inactive/expired -> ALWAYS deny (401). Never fall back.
 *    - If a DB row EXISTS and is active, but the token hash mismatches -> ALWAYS deny (401). Never fall back.
 *    - If a DB row EXISTS, matches, and is active -> enforce identity binding & scopes (403 on mismatch/scope).
 *
 * 2. Environment registry (`ETL_WORKER_TOKENS_JSON`):
 *    - Evaluated ONLY when the DB row does not exist or PostgreSQL is temporarily unavailable.
 *    - Rejects ambiguous duplicate tokens assigned to more than one worker ID.
 *    - Supports string values (`{ "w1": "tok" }`) or scoped objects (`{ "w1": { "token": "tok", "scopes": [...] } }`).
 *    - Enforces identity binding (403 on mismatch) and required scope (403 on missing scope).
 *
 * 3. Legacy shared token (`ETL_WORKER_API_TOKEN`):
 *    - Disabled by default when `NODE_ENV === 'production'` (requires `ETL_ALLOW_LEGACY_SHARED_WORKER_TOKEN=true`).
 *    - Disabled whenever `ETL_WORKER_TOKENS_JSON` has entries.
 *    - NEVER evaluated when a per-worker `mwrk_` credential was presented or when a DB identity is revoked.
 *    - Emits a clear security warning whenever enabled and used.
 */
export const WORKER_AUTH_PRECEDENCE_POLICY = [
  'db_identity',
  'env_registry',
  'legacy_shared',
] as const;

const DEFAULT_WORKER_SCOPES: readonly WorkerScope[] = [
  'jobs:claim',
  'jobs:heartbeat',
  'jobs:complete',
  'executions:events',
  'executions:credentials',
];

export const ALL_WORKER_SCOPES: readonly WorkerScope[] = [
  'jobs:claim',
  'jobs:heartbeat',
  'jobs:complete',
  'executions:events',
  'executions:credentials',
  'logs:purge',
];

let legacyWarningEmitted = false;

export function hashWorkerToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.trim(), 'utf8').digest('hex');
}

export function generateWorkerCredential(workerId: string): {
  workerId: string;
  token: string;
  tokenHash: string;
  tokenPrefix: string;
} {
  const safeId = workerId.trim().replace(/[^a-zA-Z0-9._-]/g, '-');
  if (!safeId) {
    throw new Error('workerId must contain at least one alphanumeric character.');
  }
  const secret = crypto.randomBytes(24).toString('hex');
  const token = `mwrk_${safeId}_${secret}`;
  return {
    workerId: safeId,
    token,
    tokenHash: hashWorkerToken(token),
    tokenPrefix: token.slice(0, Math.min(token.length, 16)),
  };
}

function timingSafeEqualUtf8(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

export function parseEnvWorkerRegistryDetailed(
  rawJson: string | undefined = process.env['ETL_WORKER_TOKENS_JSON'],
): {
  entries: Map<string, EnvWorkerEntry>;
  duplicateTokenHashes: Set<string>;
} {
  const entries = new Map<string, EnvWorkerEntry>();
  const hashToWorkers = new Map<string, string[]>();

  if (!rawJson || !rawJson.trim()) {
    return { entries, duplicateTokenHashes: new Set() };
  }

  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [rawWorkerId, rawVal] of Object.entries(parsed as Record<string, unknown>)) {
        const workerId = rawWorkerId.trim();
        if (!workerId) continue;

        let token = '';
        let scopes: readonly string[] = DEFAULT_WORKER_SCOPES;

        if (typeof rawVal === 'string') {
          token = rawVal.trim();
        } else if (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
          const obj = rawVal as Record<string, unknown>;
          if (typeof obj['token'] === 'string') {
            token = obj['token'].trim();
          }
          if (Array.isArray(obj['scopes'])) {
            scopes = obj['scopes']
              .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
              .map((s) => s.trim());
          }
        }

        if (!token) continue;
        entries.set(workerId, { token, scopes });

        const hash = hashWorkerToken(token);
        const owners = hashToWorkers.get(hash) ?? [];
        owners.push(workerId);
        hashToWorkers.set(hash, owners);
      }
    }
  } catch {
    // Malformed registry fails closed by returning empty map.
    return { entries: new Map(), duplicateTokenHashes: new Set() };
  }

  const duplicateTokenHashes = new Set<string>();
  for (const [hash, owners] of hashToWorkers.entries()) {
    if (owners.length > 1) {
      duplicateTokenHashes.add(hash);
    }
  }

  return { entries, duplicateTokenHashes };
}

/**
 * Backward-compatible helper returning `Map<workerId, token>`.
 */
export function parseEnvWorkerRegistry(
  rawJson: string | undefined = process.env['ETL_WORKER_TOKENS_JSON'],
): Map<string, string> {
  const { entries } = parseEnvWorkerRegistryDetailed(rawJson);
  const simple = new Map<string, string>();
  for (const [workerId, entry] of entries.entries()) {
    simple.set(workerId, entry.token);
  }
  return simple;
}

export function parsePerWorkerIdFromToken(token: string): string | null {
  if (!token.startsWith('mwrk_')) return null;
  const lastUnderscore = token.lastIndexOf('_');
  if (lastUnderscore <= 5) return null;
  const workerId = token.slice(5, lastUnderscore).trim();
  return workerId.length > 0 ? workerId : null;
}

/**
 * Shared-token fallback (`ETL_WORKER_API_TOKEN`) is disabled by default in production.
 * Production deployments must use per-worker credentials (`worker_identities` or
 * `ETL_WORKER_TOKENS_JSON`) unless `ETL_ALLOW_LEGACY_SHARED_WORKER_TOKEN=true` is set explicitly.
 */
export function isLegacySharedTokenAllowed(params?: {
  nodeEnv?: string;
  registrySize?: number;
  allowEnv?: string;
}): boolean {
  const nodeEnv = (params?.nodeEnv ?? process.env['NODE_ENV'] ?? '').trim().toLowerCase();
  const registrySize = params?.registrySize ?? 0;
  const allowEnv = (params?.allowEnv ?? process.env['ETL_ALLOW_LEGACY_SHARED_WORKER_TOKEN'] ?? '')
    .trim()
    .toLowerCase();

  if (registrySize > 0) return false;
  if (allowEnv === 'false') return false;
  if (nodeEnv === 'production') {
    return allowEnv === 'true';
  }
  return true;
}

function assertScope(worker: AuthenticatedWorker, requiredScope: WorkerScope): void {
  if (!worker.scopes.includes(requiredScope) && !worker.scopes.includes('*')) {
    throw new ForbiddenError(
      `Forbidden: Worker '${worker.workerId}' lacks required scope '${requiredScope}'.`,
    );
  }
}

function isIdentityExpired(expiresAt: Date | string | null | undefined): boolean {
  if (!expiresAt) return false;
  const ts = expiresAt instanceof Date ? expiresAt.getTime() : Date.parse(String(expiresAt));
  return Number.isFinite(ts) && ts <= Date.now();
}

function emitLegacyWarning(warnFn: (msg: string) => void): void {
  if (legacyWarningEmitted && warnFn === console.warn) return;
  if (warnFn === console.warn) legacyWarningEmitted = true;
  warnFn(
    '[SECURITY WARNING] Legacy shared worker token authentication (ETL_WORKER_API_TOKEN) is active. ' +
      'Migrate to per-worker credentials in PostgreSQL worker_identities or ETL_WORKER_TOKENS_JSON.',
  );
}

/**
 * Pure verifier for env-configured per-worker credentials and gated legacy shared token fallback.
 * Strictly binds worker identity, rejects ambiguous duplicate tokens, and refuses to silently fall
 * back to legacy shared tokens when an individual `mwrk_` credential fails.
 */
export function verifyWorkerCredentialSync(params: {
  authHeader: string | null;
  claimedWorkerId?: string | null;
  requiredScope: WorkerScope;
  envRegistryJson?: string;
  legacySharedToken?: string;
  allowLegacyShared?: boolean;
  nodeEnv?: string;
  forbidLegacyFallback?: boolean;
  expectedWorkerId?: string | null;
  warn?: (message: string) => void;
}): AuthenticatedWorker | null {
  const presented = extractBearerToken(params.authHeader);
  if (!presented) return null;

  const warnFn = params.warn ?? console.warn;
  const { entries, duplicateTokenHashes } = parseEnvWorkerRegistryDetailed(params.envRegistryJson);
  const presentedHash = hashWorkerToken(presented);

  // Check if the presented token is ambiguously assigned to multiple worker identities.
  if (duplicateTokenHashes.has(presentedHash)) {
    throw new UnauthorizedError(
      'Unauthorized: Ambiguous worker credential is configured for multiple worker identities.',
    );
  }

  for (const [workerId, entry] of entries.entries()) {
    if (timingSafeEqualUtf8(presented, entry.token)) {
      if (params.expectedWorkerId && params.expectedWorkerId !== workerId) {
        throw new ForbiddenError(
          `Worker identity mismatch: credential belongs to '${workerId}', not '${params.expectedWorkerId}'.`,
        );
      }
      if (params.claimedWorkerId && params.claimedWorkerId !== workerId) {
        throw new ForbiddenError(
          `Worker identity mismatch: credential belongs to '${workerId}', not '${params.claimedWorkerId}'.`,
        );
      }
      const worker: AuthenticatedWorker = {
        workerId,
        authMode: 'env_registry',
        scopes: entry.scopes,
      };
      assertScope(worker, params.requiredScope);
      return worker;
    }
  }

  // Never silently fall back to legacy shared token when a per-worker token was presented.
  if (params.forbidLegacyFallback || presented.startsWith('mwrk_')) {
    return null;
  }

  const allowLegacy =
    params.allowLegacyShared ??
    isLegacySharedTokenAllowed({
      nodeEnv: params.nodeEnv,
      registrySize: entries.size,
    });

  const configuredShared = (params.legacySharedToken ?? process.env['ETL_WORKER_API_TOKEN'])?.trim();
  if (allowLegacy && configuredShared && timingSafeEqualUtf8(presented, configuredShared)) {
    emitLegacyWarning(warnFn);
    const boundWorkerId = params.claimedWorkerId?.trim() || 'legacy-shared-worker';
    const worker: AuthenticatedWorker = {
      workerId: boundWorkerId,
      authMode: 'legacy_shared',
      scopes: DEFAULT_WORKER_SCOPES,
    };
    assertScope(worker, params.requiredScope);
    return worker;
  }

  return null;
}

async function defaultLookupDbIdentity(workerId: string): Promise<DbWorkerIdentityRow | null> {
  const db = getDb();
  const [identity] = await db
    .select()
    .from(workerIdentities)
    .where(eq(workerIdentities.workerId, workerId))
    .limit(1);
  if (!identity) return null;
  return {
    id: identity.id,
    workerId: identity.workerId,
    tokenHash: identity.tokenHash,
    scopesJson: Array.isArray(identity.scopesJson) ? identity.scopesJson : [],
    status: identity.status,
    expiresAt: identity.expiresAt ?? null,
  };
}

function defaultTouchLastSeen(identityId: number): void {
  const db = getDb();
  void db
    .update(workerIdentities)
    .set({ lastSeenAt: new Date(), updatedAt: new Date() })
    .where(eq(workerIdentities.id, identityId))
    .catch(() => {});
}

/**
 * Authenticates an internal worker API call following `WORKER_AUTH_PRECEDENCE_POLICY`:
 * 1. PostgreSQL `worker_identities` (authoritative; revoked/mismatched DB rows NEVER fall back).
 * 2. `ETL_WORKER_TOKENS_JSON` (only when DB row is missing or DB is unavailable).
 * 3. Legacy shared `ETL_WORKER_API_TOKEN` (disabled by default in production, never overrides
 *    a revoked DB identity or failed per-worker `mwrk_` credential).
 *
 * Throws `UnauthorizedError` (401) for missing/invalid/revoked/expired/ambiguous credentials,
 * or `ForbiddenError` (403) for scope denial or workerId identity mismatch.
 */
export async function requireAuthenticatedWorker(
  request: Request,
  requiredScope: WorkerScope,
  claimedWorkerId?: string | null,
  deps?: WorkerAuthDeps,
): Promise<AuthenticatedWorker> {
  if (!deps) {
    const { enforceNodeRedisRateLimit } = await import('./rate-limit-node');
    await enforceNodeRedisRateLimit(request, 'worker');
  }
  const authHeader = request.headers.get('authorization');
  const headerWorkerId = request.headers.get('x-worker-id')?.trim() || null;
  const effectiveClaimedId = claimedWorkerId?.trim() || headerWorkerId || null;
  const presented = extractBearerToken(authHeader);
  const warnFn = deps?.warn ?? console.warn;

  if (!presented) {
    throw new UnauthorizedError('Unauthorized: Missing worker bearer token.');
  }

  const tokenWorkerId = parsePerWorkerIdFromToken(presented);
  const lookupIds = new Set<string>();
  if (tokenWorkerId) lookupIds.add(tokenWorkerId);
  if (effectiveClaimedId) lookupIds.add(effectiveClaimedId);

  const lookupFn = deps?.lookupDbIdentity ?? defaultLookupDbIdentity;
  let dbUnavailable = false;
  let matchedIdentity: DbWorkerIdentityRow | null = null;

  for (const candidateId of lookupIds) {
    let row: DbWorkerIdentityRow | null = null;
    try {
      row = await lookupFn(candidateId);
    } catch (err) {
      dbUnavailable = true;
      warnFn(
        `[worker-auth] PostgreSQL worker_identities lookup unavailable (${err instanceof Error ? err.message : 'db_error'}); ` +
          'evaluating environment registry fallback only.',
      );
      break;
    }

    if (row) {
      // A revoked or inactive registered identity MUST NEVER fall through to env or legacy auth.
      if (row.status !== 'active') {
        throw new UnauthorizedError('Unauthorized: Worker identity is revoked or inactive.');
      }
      if (isIdentityExpired(row.expiresAt)) {
        throw new UnauthorizedError('Unauthorized: Worker credential has expired.');
      }
      // If the candidate matches the token's own worker ID (or claimed ID), bind strictly.
      if (candidateId === tokenWorkerId || !tokenWorkerId) {
        matchedIdentity = row;
      }
    }
  }

  if (matchedIdentity) {
    const presentedHash = hashWorkerToken(presented);
    if (!timingSafeEqualUtf8(presentedHash, matchedIdentity.tokenHash)) {
      throw new UnauthorizedError('Unauthorized: Invalid worker credential.');
    }

    if (effectiveClaimedId && effectiveClaimedId !== matchedIdentity.workerId) {
      throw new ForbiddenError(
        `Worker identity mismatch: credential belongs to '${matchedIdentity.workerId}', not '${effectiveClaimedId}'.`,
      );
    }

    const scopes = Array.isArray(matchedIdentity.scopesJson) ? matchedIdentity.scopesJson : [];
    const worker: AuthenticatedWorker = {
      workerId: matchedIdentity.workerId,
      authMode: 'db_identity',
      scopes,
    };
    assertScope(worker, requiredScope);

    const touchFn = deps?.touchLastSeen ?? defaultTouchLastSeen;
    touchFn(matchedIdentity.id);

    return worker;
  }

  // Only reached when no DB row matched (identity missing from DB) or DB is unavailable.
  // Never allow legacy shared token fallback when a per-worker token failed or when DB is unavailable
  // in production unless explicitly opted in.
  const forbidLegacy =
    Boolean(tokenWorkerId) ||
    (dbUnavailable && (deps?.nodeEnv ?? process.env['NODE_ENV']) === 'production' && !deps?.allowLegacyShared);

  const envWorker = verifyWorkerCredentialSync({
    authHeader,
    claimedWorkerId: effectiveClaimedId,
    requiredScope,
    envRegistryJson: deps?.envRegistryJson,
    legacySharedToken: deps?.legacySharedToken,
    allowLegacyShared: deps?.allowLegacyShared,
    nodeEnv: deps?.nodeEnv,
    forbidLegacyFallback: forbidLegacy,
    expectedWorkerId: tokenWorkerId,
    warn: warnFn,
  });

  if (envWorker) {
    return envWorker;
  }

  throw new UnauthorizedError('Unauthorized: Invalid or missing worker credential.');
}

export function resetLegacyWarningFlagForTests(): void {
  legacyWarningEmitted = false;
}
