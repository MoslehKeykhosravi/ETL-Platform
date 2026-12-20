import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  connectionHealthHistory,
  connections,
  getDb,
  secretReferences,
  tenants,
} from '@/server/database';
import type { TenantScopeFilter } from '@/server/modules/users/repository';
import { encryptSecret, generateSecretReferenceKey } from '@/server/security/crypto';
import { NotFoundError } from '@/server/security/rbac';

const PUBLIC_CONNECTION_COLUMNS = {
  id: connections.id,
  tenantId: connections.tenantId,
  code: connections.code,
  name: connections.name,
  type: connections.type,
  role: connections.role,
  host: connections.host,
  port: connections.port,
  databaseName: connections.databaseName,
  defaultSchema: connections.defaultSchema,
  authType: connections.authType,
  username: connections.username,
  secretRefKey: connections.secretRefKey,
  sslEnabled: connections.sslEnabled,
  timeoutSeconds: connections.timeoutSeconds,
  poolSize: connections.poolSize,
  environment: connections.environment,
  owner: connections.owner,
  status: connections.status,
  lastTestedAt: connections.lastTestedAt,
  lastTestMessage: connections.lastTestMessage,
  latencyMs: connections.latencyMs,
  createdAt: connections.createdAt,
  updatedAt: connections.updatedAt,
};

export async function listConnectionsScoped(scope: TenantScopeFilter) {
  const db = getDb();
  if (scope.mode === 'all') {
    return db.select(PUBLIC_CONNECTION_COLUMNS).from(connections).orderBy(desc(connections.createdAt));
  }
  if (scope.tenantIds.length === 0) {
    return [];
  }
  return db
    .select(PUBLIC_CONNECTION_COLUMNS)
    .from(connections)
    .where(inArray(connections.tenantId, [...scope.tenantIds]))
    .orderBy(desc(connections.createdAt));
}

export async function createConnectionRecord(input: {
  tenantId: number;
  code: string;
  name: string;
  type: string;
  role: 'source' | 'destination' | 'both';
  host: string;
  port: number;
  databaseName: string;
  defaultSchema: string;
  authType: string;
  username: string;
  password?: string;
  sslEnabled: boolean;
  timeoutSeconds: number;
  poolSize: number;
  environment: string;
  owner: string;
}) {
  const db = getDb();
  const [tenant] = await db.select({ id: tenants.id, code: tenants.code }).from(tenants).where(eq(tenants.id, input.tenantId)).limit(1);
  if (!tenant) {
    throw new NotFoundError(`Tenant #${input.tenantId} not found.`);
  }

  let secretRefKey: string | null = null;
  if (input.password && input.password.length > 0) {
    // Encrypts fail-closed via SECRET_ENCRYPTION_KEY before writing any row.
    const envelope = encryptSecret(input.password);
    secretRefKey = generateSecretReferenceKey(tenant.code, input.code);
    await db.insert(secretReferences).values({
      tenantId: input.tenantId,
      referenceKey: secretRefKey,
      cipherText: envelope.cipherText,
      iv: envelope.iv,
      authTag: envelope.authTag,
      keyVersion: envelope.keyVersion,
    });
  }

  const [created] = await db
    .insert(connections)
    .values({
      tenantId: input.tenantId,
      code: input.code.toUpperCase(),
      name: input.name,
      type: input.type,
      role: input.role,
      host: input.host,
      port: input.port,
      databaseName: input.databaseName,
      defaultSchema: input.defaultSchema,
      authType: input.authType,
      username: input.username,
      secretRefKey,
      sslEnabled: input.sslEnabled,
      timeoutSeconds: input.timeoutSeconds,
      poolSize: input.poolSize,
      environment: input.environment,
      owner: input.owner,
      status: 'untested',
    })
    .returning(PUBLIC_CONNECTION_COLUMNS);

  if (!created) {
    throw new Error('Failed to create connection.');
  }
  return created;
}

export async function deleteConnectionScoped(id: number, scope: TenantScopeFilter) {
  const db = getDb();
  if (scope.mode === 'ids' && scope.tenantIds.length === 0) {
    throw new NotFoundError(`Connection #${id} not found.`);
  }

  const whereClause =
    scope.mode === 'all'
      ? eq(connections.id, id)
      : and(eq(connections.id, id), inArray(connections.tenantId, [...scope.tenantIds]));

  const [deleted] = await db.delete(connections).where(whereClause).returning(PUBLIC_CONNECTION_COLUMNS);
  if (!deleted) {
    throw new NotFoundError(`Connection #${id} not found.`);
  }

  if (deleted.secretRefKey) {
    await db.delete(secretReferences).where(eq(secretReferences.referenceKey, deleted.secretRefKey));
  }

  return deleted;
}

export async function getConnectionByIdScoped(id: number, scope: TenantScopeFilter) {
  const db = getDb();
  if (scope.mode === 'ids' && scope.tenantIds.length === 0) {
    return null;
  }
  const whereClause =
    scope.mode === 'all'
      ? eq(connections.id, id)
      : and(eq(connections.id, id), inArray(connections.tenantId, [...scope.tenantIds]));
  const [row] = await db.select(PUBLIC_CONNECTION_COLUMNS).from(connections).where(whereClause).limit(1);
  return row ?? null;
}

export async function recordConnectionTestResult(params: {
  connectionId: number;
  tenantId: number;
  status: 'healthy' | 'warning' | 'error';
  latencyMs: number | null;
  message: string;
}) {
  const db = getDb();
  const now = new Date();
  await Promise.all([
    db
      .update(connections)
      .set({
        status: params.status,
        latencyMs: params.latencyMs,
        lastTestedAt: now,
        lastTestMessage: params.message,
        updatedAt: now,
      })
      .where(eq(connections.id, params.connectionId)),
    db.insert(connectionHealthHistory).values({
      connectionId: params.connectionId,
      tenantId: params.tenantId,
      status: params.status,
      latencyMs: params.latencyMs,
      message: params.message,
      checkedAt: now,
    }),
  ]);
}

