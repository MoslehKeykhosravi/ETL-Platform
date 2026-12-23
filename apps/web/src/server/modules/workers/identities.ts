import { desc, eq } from 'drizzle-orm';
import { getDb, workerIdentities } from '@/server/database';
import { NotFoundError } from '@/server/security/rbac';
import {
  ALL_WORKER_SCOPES,
  generateWorkerCredential,
  type WorkerScope,
} from '@/server/security/worker-auth';

export interface WorkerIdentityPublicView {
  id: number;
  workerId: string;
  displayName: string;
  tokenPrefix: string;
  scopes: string[];
  status: string;
  createdBy: string | null;
  rotatedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_PROVISION_SCOPES: readonly WorkerScope[] = [
  'jobs:claim',
  'jobs:heartbeat',
  'jobs:complete',
  'executions:events',
  'executions:credentials',
];

function sanitizeWorkerScopes(scopes?: string[]): string[] {
  if (!scopes || scopes.length === 0) {
    return [...DEFAULT_PROVISION_SCOPES];
  }
  const allowed = new Set<string>(ALL_WORKER_SCOPES);
  const filtered = [...new Set(scopes.map((s) => s.trim()).filter(Boolean))];
  for (const scope of filtered) {
    if (!allowed.has(scope)) {
      throw new Error(`Invalid worker scope '${scope}'. Allowed: ${ALL_WORKER_SCOPES.join(', ')}`);
    }
  }
  return filtered;
}

function toPublicView(row: typeof workerIdentities.$inferSelect): WorkerIdentityPublicView {
  return {
    id: row.id,
    workerId: row.workerId,
    displayName: row.displayName,
    tokenPrefix: row.tokenPrefix,
    scopes: Array.isArray(row.scopesJson) ? row.scopesJson : [],
    status: row.status,
    createdBy: row.createdBy,
    rotatedAt: row.rotatedAt ? row.rotatedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listWorkerIdentities(): Promise<WorkerIdentityPublicView[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(workerIdentities)
    .orderBy(desc(workerIdentities.createdAt));
  return rows.map(toPublicView);
}

/**
 * Provisions a new cryptographic worker identity in PostgreSQL.
 * Returns the raw bearer token (`mwrk_<workerId>_<secret>`) exactly ONCE; only its SHA-256 hash is stored.
 */
export async function provisionWorkerIdentity(params: {
  workerId: string;
  displayName?: string;
  scopes?: string[];
  expiresAt?: Date | null;
  createdBy: string;
}): Promise<{ identity: WorkerIdentityPublicView; token: string }> {
  const cred = generateWorkerCredential(params.workerId);
  const scopes = sanitizeWorkerScopes(params.scopes);
  const db = getDb();
  const now = new Date();

  const [created] = await db
    .insert(workerIdentities)
    .values({
      workerId: cred.workerId,
      displayName: (params.displayName ?? cred.workerId).trim().slice(0, 128),
      tokenHash: cred.tokenHash,
      tokenPrefix: cred.tokenPrefix,
      scopesJson: scopes,
      status: 'active',
      expiresAt: params.expiresAt ?? null,
      createdBy: params.createdBy,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  if (!created) {
    throw new Error(`Failed to provision worker identity '${cred.workerId}'.`);
  }

  return { identity: toPublicView(created), token: cred.token };
}

/**
 * Rotates a worker identity credential immediately, invalidating the previous token hash.
 * Returns the new raw bearer token exactly ONCE.
 */
export async function rotateWorkerIdentityToken(params: {
  workerId: string;
}): Promise<{ identity: WorkerIdentityPublicView; token: string }> {
  const cred = generateWorkerCredential(params.workerId);
  const db = getDb();
  const now = new Date();

  const [updated] = await db
    .update(workerIdentities)
    .set({
      tokenHash: cred.tokenHash,
      tokenPrefix: cred.tokenPrefix,
      status: 'active',
      rotatedAt: now,
      revokedAt: null,
      updatedAt: now,
    })
    .where(eq(workerIdentities.workerId, cred.workerId))
    .returning();

  if (!updated) {
    throw new NotFoundError(`Worker identity '${cred.workerId}' not found.`);
  }

  return { identity: toPublicView(updated), token: cred.token };
}

/**
 * Revokes a worker identity immediately so any request bearing its credential returns 401.
 */
export async function revokeWorkerIdentity(params: {
  workerId: string;
}): Promise<{ identity: WorkerIdentityPublicView }> {
  const safeId = params.workerId.trim();
  const db = getDb();
  const now = new Date();

  const [updated] = await db
    .update(workerIdentities)
    .set({
      status: 'revoked',
      revokedAt: now,
      updatedAt: now,
    })
    .where(eq(workerIdentities.workerId, safeId))
    .returning();

  if (!updated) {
    throw new NotFoundError(`Worker identity '${safeId}' not found.`);
  }

  return { identity: toPublicView(updated) };
}
