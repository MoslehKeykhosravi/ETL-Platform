import { and, eq } from 'drizzle-orm';
import { connections, getDb, secretReferences } from '@/server/database';
import { decryptSecret } from '@/server/security/crypto';
import {
  createCredentialEnvelope,
  type CredentialEnvelopePurpose,
  type ScopedCredentialEnvelope,
} from '@/server/security/credential-envelope';

/**
 * Server-only helper that decrypts a stored connection secret and immediately re-wraps it
 * into a short-lived, tenant- and purpose-scoped envelope for worker transport.
 * Returns null if the connection has no secret or envelope signing key is unavailable.
 */
export async function buildConnectionCredentialEnvelope(params: {
  connectionId: number;
  tenantId: number;
  purpose: CredentialEnvelopePurpose;
  subject: string;
  ttlSeconds?: number;
}): Promise<{
  envelope: ScopedCredentialEnvelope | null;
  connectionMeta: {
    id: number;
    type: string;
    host: string;
    port: number;
    databaseName: string;
    defaultSchema: string;
    username: string;
    sslEnabled: boolean;
    timeoutSeconds: number;
  } | null;
}> {
  const db = getDb();
  const [conn] = await db
    .select()
    .from(connections)
    .where(and(eq(connections.id, params.connectionId), eq(connections.tenantId, params.tenantId)))
    .limit(1);
  if (!conn) {
    return { envelope: null, connectionMeta: null };
  }

  let password: string | null = null;
  if (conn.secretRefKey) {
    const [ref] = await db
      .select()
      .from(secretReferences)
      .where(
        and(
          eq(secretReferences.referenceKey, conn.secretRefKey),
          eq(secretReferences.tenantId, params.tenantId),
        ),
      )
      .limit(1);
    if (ref) {
      password = decryptSecret({
        cipherText: ref.cipherText,
        iv: ref.iv,
        authTag: ref.authTag,
        keyVersion: ref.keyVersion,
      });
    }
  }

  const envelope = createCredentialEnvelope({
    tenantId: params.tenantId,
    purpose: params.purpose,
    subject: params.subject,
    ttlSeconds: params.ttlSeconds ?? 300,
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
  });

  return {
    envelope,
    connectionMeta: {
      id: conn.id,
      type: conn.type,
      host: conn.host,
      port: conn.port,
      databaseName: conn.databaseName,
      defaultSchema: conn.defaultSchema,
      username: conn.username,
      sslEnabled: conn.sslEnabled,
      timeoutSeconds: conn.timeoutSeconds,
    },
  };
}
