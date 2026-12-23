import crypto from 'node:crypto';
import type { ActorContext, PermissionAction, UserRole } from './auth-boundary';
import { getFirebaseAdminAuth } from './firebase-admin';
import {
  ForbiddenError,
  UnauthorizedError,
  assertUserAccountActive,
  hasPermission,
  resolveScopedTenantFilter,
} from './rbac';
import { listTenantIdsForUser, upsertUserFromVerifiedToken } from '@/server/modules/users/repository';
import { enforceNodeRedisRateLimit } from './rate-limit-node';

/**
 * Constant-time verification of `ETL_WORKER_API_TOKEN`.
 * Strictly fails closed when `ETL_WORKER_API_TOKEN` is missing or empty.
 */
export function matchesWorkerBearerToken(
  authHeader: string | null,
  configuredToken: string | undefined = process.env['ETL_WORKER_API_TOKEN'],
): boolean {
  const configured = configuredToken?.trim();
  if (!configured || !authHeader) {
    return false;
  }

  const prefix = 'Bearer ';
  if (!authHeader.startsWith(prefix)) {
    return false;
  }

  const presentedRaw = authHeader.slice(prefix.length).trim();
  if (!presentedRaw) {
    return false;
  }

  const presented = Buffer.from(presentedRaw, 'utf8');
  const expected = Buffer.from(configured, 'utf8');
  if (presented.length !== expected.length) {
    return false;
  }

  return crypto.timingSafeEqual(presented, expected);
}

/**
 * Verifies the Firebase ID token from `Authorization: Bearer <token>`,
 * synchronizes the user row in PostgreSQL, verifies the account is active,
 * and loads verified `tenant_users` memberships.
 */
export async function requireActor(request: Request): Promise<ActorContext> {
  await enforceNodeRedisRateLimit(request);
  const authHeader = request.headers.get('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new UnauthorizedError('Unauthorized: Missing bearer token');
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new UnauthorizedError('Unauthorized: Empty bearer token');
  }

  let decoded: { uid: string; email?: string; name?: unknown };
  try {
    decoded = await getFirebaseAdminAuth().verifyIdToken(token);
  } catch (err) {
    console.error('[auth] Firebase ID token verification failed:', err instanceof Error ? err.message : 'unknown');
    throw new UnauthorizedError('Unauthorized: Invalid or expired token');
  }

  const email = decoded.email ?? 'unknown@user';
  const displayName = typeof decoded.name === 'string' ? decoded.name : undefined;
  const userRow = await upsertUserFromVerifiedToken({
    uid: decoded.uid,
    email,
    displayName,
  });

  // Disabled, inactive, or suspended accounts must be rejected even with a valid provider token.
  assertUserAccountActive(userRow.status);

  const memberTenantIds = await listTenantIdsForUser(userRow.id);

  return {
    userId: userRow.id,
    uid: userRow.uid,
    email: userRow.email,
    globalRole: userRow.role as UserRole,
    memberTenantIds,
  };
}

export function assertPermission(actor: ActorContext, action: PermissionAction): void {
  if (!hasPermission(actor.globalRole, action)) {
    throw new ForbiddenError(`Forbidden: Role "${actor.globalRole}" lacks "${action}" permission.`);
  }
}

export function assertTenantScope(actor: ActorContext, requestedTenantId?: number) {
  return resolveScopedTenantFilter({
    role: actor.globalRole,
    memberTenantIds: actor.memberTenantIds,
    requestedTenantId,
  });
}

/**
 * Allows either an authenticated per-worker credential (DB `worker_identities`,
 * `ETL_WORKER_TOKENS_JSON`, or explicitly opted-in legacy `ETL_WORKER_API_TOKEN` outside prod defaults)
 * OR an authenticated active Firebase user actor.
 */
export async function requireWorkerOrActor(request: Request): Promise<{
  mode: 'worker' | 'user';
  workerId: string | null;
  actor: ActorContext | null;
}> {
  const authHeader = request.headers.get('authorization');
  if (authHeader?.startsWith('Bearer mwrk_')) {
    const { requireAuthenticatedWorker } = await import('./worker-auth');
    const worker = await requireAuthenticatedWorker(request, 'jobs:heartbeat');
    return { mode: 'worker', workerId: worker.workerId, actor: null };
  }
  const { requireAuthenticatedWorker, verifyWorkerCredentialSync } = await import('./worker-auth');
  const envWorker = verifyWorkerCredentialSync({
    authHeader,
    claimedWorkerId: request.headers.get('x-worker-id'),
    requiredScope: 'jobs:heartbeat',
  });
  if (envWorker) {
    // Re-check DB revocation status whenever a claimed worker ID or worker token matched env registry.
    const verified = await requireAuthenticatedWorker(
      request,
      'jobs:heartbeat',
      request.headers.get('x-worker-id'),
    );
    return { mode: 'worker', workerId: verified.workerId, actor: null };
  }
  const actor = await requireActor(request);
  return { mode: 'user', workerId: null, actor };
}
