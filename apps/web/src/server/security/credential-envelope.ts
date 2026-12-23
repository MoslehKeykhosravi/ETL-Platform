import crypto from 'node:crypto';

export type CredentialEnvelopePurpose =
  | 'execution'
  | 'connection_test'
  | 'quarantine_reprocess';

export interface ScopedCredentialEnvelope {
  format: 'aes-256-gcm-v1';
  jti: string;
  tenantId: number;
  purpose: CredentialEnvelopePurpose;
  subject: string;
  iat: number;
  exp: number;
  iv: string;
  authTag: string;
  cipherText: string;
  signature: string;
}

const MAX_TTL_SECONDS = 900;
const MIN_TTL_SECONDS = 15;

function deriveEnvelopeKey(masterMaterial: string): Buffer {
  // Domain-separated HKDF-SHA256 derivation so the envelope key differs from the raw bearer token.
  const raw = crypto.hkdfSync(
    'sha256',
    Buffer.from(masterMaterial, 'utf8'),
    Buffer.from('meridian-dataops-credential-envelope-salt', 'utf8'),
    Buffer.from('aes-256-gcm-v1', 'utf8'),
    32,
  );
  return Buffer.from(raw);
}

function buildAad(header: {
  format: string;
  jti: string;
  tenantId: number;
  purpose: string;
  subject: string;
  iat: number;
  exp: number;
}): Buffer {
  return Buffer.from(
    `${header.format}|${header.tenantId}|${header.purpose}|${header.subject}|${header.iat}|${header.exp}|${header.jti}`,
    'utf8',
  );
}

function resolveMasterSecret(explicitSecret?: string): string {
  const isProd = process.env['NODE_ENV'] === 'production';
  const secret = (
    explicitSecret ??
    process.env['CREDENTIAL_ENVELOPE_KEY'] ??
    (isProd ? '' : process.env['ETL_WORKER_API_TOKEN']) ??
    ''
  ).trim();
  if (!secret) {
    throw new Error(
      isProd
        ? 'CREDENTIAL_ENVELOPE_KEY must be explicitly configured in production to mint scoped credential envelopes.'
        : 'CREDENTIAL_ENVELOPE_KEY (or ETL_WORKER_API_TOKEN in non-production) must be configured to mint scoped credential envelopes.',
    );
  }
  return secret;
}

/**
 * Encrypts a short-lived, scope-bound credential payload for control-plane -> worker transport.
 * The envelope binds tenantId, purpose, subject, issuance time, expiry, and unique jti into AES-256-GCM AAD
 * plus an outer HMAC-SHA256 integrity signature. Never log or persist envelopes in PostgreSQL job queues.
 */
export function createCredentialEnvelope(params: {
  tenantId: number;
  purpose: CredentialEnvelopePurpose;
  subject: string;
  payload: Record<string, unknown>;
  ttlSeconds?: number;
  masterSecret?: string;
  nowEpochSeconds?: number;
}): ScopedCredentialEnvelope {
  const key = deriveEnvelopeKey(resolveMasterSecret(params.masterSecret));
  const iat = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = Math.min(Math.max(Math.floor(params.ttlSeconds ?? 300), MIN_TTL_SECONDS), MAX_TTL_SECONDS);
  const exp = iat + ttl;
  const jti = crypto.randomBytes(12).toString('hex');
  const format = 'aes-256-gcm-v1' as const;

  const aad = buildAad({
    format,
    jti,
    tenantId: params.tenantId,
    purpose: params.purpose,
    subject: params.subject,
    iat,
    exp,
  });

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(params.payload), 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  const signature = crypto
    .createHmac('sha256', key)
    .update(aad)
    .update('.')
    .update(iv)
    .update('.')
    .update(authTag)
    .update('.')
    .update(encrypted)
    .digest('base64');

  return {
    format,
    jti,
    tenantId: params.tenantId,
    purpose: params.purpose,
    subject: params.subject,
    iat,
    exp,
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    cipherText: encrypted.toString('base64'),
    signature,
  };
}

/**
 * Verifies integrity, scope, and expiration before decrypting a credential envelope.
 */
export function verifyAndDecryptCredentialEnvelope(
  envelope: ScopedCredentialEnvelope,
  expected: {
    tenantId: number;
    purpose: CredentialEnvelopePurpose;
    subject: string;
    masterSecret?: string;
    nowEpochSeconds?: number;
  },
): Record<string, unknown> {
  if (envelope.format !== 'aes-256-gcm-v1') {
    throw new Error('Unsupported credential envelope format.');
  }
  const now = expected.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  if (envelope.exp <= now) {
    throw new Error('Credential envelope has expired.');
  }
  if (
    envelope.tenantId !== expected.tenantId ||
    envelope.purpose !== expected.purpose ||
    envelope.subject !== expected.subject
  ) {
    throw new Error('Credential envelope scope mismatch.');
  }

  const key = deriveEnvelopeKey(resolveMasterSecret(expected.masterSecret));
  const aad = buildAad(envelope);
  const iv = Buffer.from(envelope.iv, 'base64');
  const authTag = Buffer.from(envelope.authTag, 'base64');
  const cipherText = Buffer.from(envelope.cipherText, 'base64');

  const expectedSig = crypto
    .createHmac('sha256', key)
    .update(aad)
    .update('.')
    .update(iv)
    .update('.')
    .update(authTag)
    .update('.')
    .update(cipherText)
    .digest();
  const actualSig = Buffer.from(envelope.signature, 'base64');
  if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
    throw new Error('Credential envelope signature verification failed.');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);
  const plain = Buffer.concat([decipher.update(cipherText), decipher.final()]).toString('utf8');
  return JSON.parse(plain) as Record<string, unknown>;
}
