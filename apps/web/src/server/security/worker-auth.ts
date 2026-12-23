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

const DEFAULT_WORKER_SCOPES: readonly WorkerScope[] = [
  'jobs:claim',
  'jobs:heartbeat',
  'jobs:complete',
  'executions:events',
  'executions:credentials',
];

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

export function parseEnvWorkerRegistry(
  rawJson: string | undefined = process.env['ETL_WORKER_TOKENS_JSON'],
): Map<string, string> {
  const registry = new Map<string, string>();
  if (!rawJson || !rawJson.trim()) return registry;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [workerId, token] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof token === 'string' && token.trim() && workerId.trim()) {
          registry.set(workerId.trim(), token.trim());
        }
      }
    }
  } catch {
    // Malformed registry fails closed by returning empty map.
  }
  return registry;
}

function parsePerWorkerIdFromToken(token: string): string | null {
  if (!token.startsWith('mwrk_')) return null;
  const lastUnderscore = token.lastIndexOf('_');
  if (lastUnderscore <= 5) return null;
  const workerId = token.slice(5, lastUnderscore).trim();
  return workerId.length > 0 ? workerId : null;
}

export const ALL_WORKER_SCOPES: readonly WorkerScope[] = [
  'jobs:claim',
  'jobs:heartbeat',
  'jobs:complete',
  'executions:events',
  'executions:credentials',
  'logs:purge',
];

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

/**
 * Pure verifier for env-configured per-worker credentials and gated legacy shared token fallback.
 * Strictly binds worker identity when authenticated via a per-worker token.
 */
export function verifyWorkerCredentialSync(params: {
  authHeader: string | null;
  claimedWorkerId?: string | null;
  requiredScope: WorkerScope;
  envRegistryJson?: string;
  legacySharedToken?: string;
  allowLegacyShared?: boolean;
  nodeEnv?: string;
}): AuthenticatedWorker | null {
  const presented = extractBearerToken(params.authHeader);
  if (!presented) return null;

  const registry = parseEnvWorkerRegistry(params.envRegistryJson);
  for (const [workerId, expectedToken] of registry.entries()) {
    if (timingSafeEqualUtf8(presented, expectedToken)) {
      if (params.claimedWorkerId && params.claimedWorkerId !== workerId) {
        throw new ForbiddenError(
          `Worker identity mismatch: credential belongs to '${workerId}', not '${params.claimedWorkerId}'.`,
        );
      }
      return {
        workerId,
        authMode: 'env_registry',
        scopes: DEFAULT_WORKER_SCOPES,
      };
    }
  }

  const allowLegacy =
    params.allowLegacyShared ??
    isLegacySharedTokenAllowed({
      nodeEnv: params.nodeEnv,
      registrySize: registry.size,
    });

  const configuredShared = (params.legacySharedToken ?? process.env['ETL_WORKER_API_TOKEN'])?.trim();
  if (allowLegacy && configuredShared && timingSafeEqualUtf8(presented, configuredShared)) {
    const boundWorkerId = params.claimedWorkerId?.trim() || 'legacy-shared-worker';
    return {
      workerId: boundWorkerId,
      authMode: 'legacy_shared',
      scopes: DEFAULT_WORKER_SCOPES,
    };
  }

  return null;
}

/**
 * Authenticates an internal worker API call with cryptographic identity binding:
 * 1. Per-worker token in PostgreSQL `worker_identities` (`mwrk_<workerId>_<secret>`)
 * 2. Per-worker token registry in `ETL_WORKER_TOKENS_JSON`
 * 3. Gated backward-compatible `ETL_WORKER_API_TOKEN` when legacy mode is allowed
 *
 * Throws `UnauthorizedError` (401) if missing/invalid/revoked, or `ForbiddenError` (403)
 * on scope denial or caller-supplied workerId mismatch.
 */
export async function requireAuthenticatedWorker(
  request: Request,
  requiredScope: WorkerScope,
  claimedWorkerId?: string | null,
): Promise<AuthenticatedWorker> {
  const authHeader = request.headers.get('authorization');
  const headerWorkerId = request.headers.get('x-worker-id')?.trim() || null;
  const effectiveClaimedId = claimedWorkerId?.trim() || headerWorkerId || null;
  const presented = extractBearerToken(authHeader);

  if (!presented) {
    throw new UnauthorizedError('Unauthorized: Missing worker bearer token.');
  }

  // 1. Check PostgreSQL registered worker identities for cryptographic per-worker binding.
  const tokenWorkerId = parsePerWorkerIdFromToken(presented);
  if (tokenWorkerId) {
    const db = getDb();
    const [identity] = await db
      .select()
      .from(workerIdentities)
      .where(eq(workerIdentities.workerId, tokenWorkerId))
      .limit(1);

    if (!identity || identity.status !== 'active') {
      throw new UnauthorizedError('Unauthorized: Worker identity is invalid or revoked.');
    }

    const presentedHash = hashWorkerToken(presented);
    if (!timingSafeEqualUtf8(presentedHash, identity.tokenHash)) {
      throw new UnauthorizedError('Unauthorized: Invalid worker credential.');
    }

    if (effectiveClaimedId && effectiveClaimedId !== identity.workerId) {
      throw new ForbiddenError(
        `Worker identity mismatch: credential belongs to '${identity.workerId}', not '${effectiveClaimedId}'.`,
      );
    }

    const scopes = Array.isArray(identity.scopesJson) ? identity.scopesJson : [];
    if (!scopes.includes(requiredScope) && !scopes.includes('*')) {
      throw new ForbiddenError(
        `Forbidden: Worker '${identity.workerId}' lacks required scope '${requiredScope}'.`,
      );
    }

    // Best-effort heartbeat timestamp update without blocking auth path.
    void db
      .update(workerIdentities)
      .set({ lastSeenAt: new Date(), updatedAt: new Date() })
      .where(eq(workerIdentities.id, identity.id))
      .catch(() => {});

    return {
      workerId: identity.workerId,
      authMode: 'db_identity',
      scopes,
    };
  }

  // 2. Fall back to env-configured per-worker registry or gated legacy shared token.
  const envWorker = verifyWorkerCredentialSync({
    authHeader,
    claimedWorkerId: effectiveClaimedId,
    requiredScope,
  });

  if (envWorker) {
    if (!envWorker.scopes.includes(requiredScope) && !envWorker.scopes.includes('*')) {
      throw new ForbiddenError(
        `Forbidden: Worker '${envWorker.workerId}' lacks required scope '${requiredScope}'.`,
      );
    }
    return envWorker;
  }

  throw new UnauthorizedError('Unauthorized: Invalid or missing worker credential.');
}
