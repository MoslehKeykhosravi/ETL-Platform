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
const MIN_PROD_KEY_LENGTH = 24;

function deriveEnvelopeKey(masterMaterial: string): Buffer {
  // Domain-separated HKDF-SHA256 derivation so the envelope key differs from the raw bearer token.
  // NOTE: HKDF salt is part of the cross-runtime wire format shared with etl_engine/app/security_envelopes.py.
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

function resolveMasterSecret(explicitSecret?: string, nodeEnv?: string): string {
  const isProd = (nodeEnv ?? process.env['NODE_ENV']) === 'production';
  const configuredEnvelopeKey = (explicitSecret ?? process.env['CREDENTIAL_ENVELOPE_KEY'] ?? '').trim();
  const legacyWorkerToken = (process.env['ETL_WORKER_API_TOKEN'] ?? '').trim();

  if (isProd) {
    if (!configuredEnvelopeKey) {
      throw new Error(
        'CREDENTIAL_ENVELOPE_KEY must be explicitly configured in production to mint scoped credential envelopes.',
      );
    }
    if (legacyWorkerToken && configuredEnvelopeKey === legacyWorkerToken) {
      throw new Error(
        'CREDENTIAL_ENVELOPE_KEY must be independent from ETL_WORKER_API_TOKEN in production.',
      );
    }
    if (!explicitSecret && configuredEnvelopeKey.length < MIN_PROD_KEY_LENGTH) {
      throw new Error(
        `CREDENTIAL_ENVELOPE_KEY must be at least ${MIN_PROD_KEY_LENGTH} characters in production.`,
      );
    }
    return configuredEnvelopeKey;
  }

  const secret = configuredEnvelopeKey || legacyWorkerToken;
  if (!secret) {
    throw new Error(
      'CREDENTIAL_ENVELOPE_KEY (or ETL_WORKER_API_TOKEN in non-production) must be configured to mint scoped credential envelopes.',
    );
  }
  return secret;
}

/**
 * Returns candidate decryption secrets in order: current primary key followed by any
 * comma-separated `CREDENTIAL_ENVELOPE_PREVIOUS_KEYS` configured for zero-downtime key rotation.
 */
function resolveVerificationSecrets(params: {
  explicitSecret?: string;
  previousSecrets?: readonly string[];
  nodeEnv?: string;
}): string[] {
  const primary = resolveMasterSecret(params.explicitSecret, params.nodeEnv);
  const candidates = [primary];

  const prevList = params.previousSecrets
    ? params.previousSecrets
    : (process.env['CREDENTIAL_ENVELOPE_PREVIOUS_KEYS'] ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  for (const prev of prevList) {
    const trimmed = prev.trim();
    if (trimmed && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  }
  return candidates;
}

/**
 * Validates encryption key separation and production readiness without exposing secret values.
 */
export function validateEncryptionKeyReadiness(env: Record<string, string | undefined> = process.env): {
  ok: boolean;
  secretEncryptionKeyConfigured: boolean;
  credentialEnvelopeKeyConfigured: boolean;
  credentialEnvelopeKeyIndependent: boolean;
  previousEnvelopeKeysCount: number;
  previousSecretKeysCount: number;
  issues: string[];
} {
  const isProd = env['NODE_ENV'] === 'production';
  const secretKey = (env['SECRET_ENCRYPTION_KEY'] ?? '').trim();
  const envelopeKey = (env['CREDENTIAL_ENVELOPE_KEY'] ?? '').trim();
  const workerToken = (env['ETL_WORKER_API_TOKEN'] ?? '').trim();
  const prevEnvelope = (env['CREDENTIAL_ENVELOPE_PREVIOUS_KEYS'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const prevSecret = (env['SECRET_ENCRYPTION_PREVIOUS_KEYS'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const issues: string[] = [];
  const independent = !envelopeKey || !workerToken || envelopeKey !== workerToken;

  if (isProd) {
    if (!secretKey) issues.push('SECRET_ENCRYPTION_KEY is missing in production.');
    if (!envelopeKey) issues.push('CREDENTIAL_ENVELOPE_KEY is missing in production.');
    if (envelopeKey && envelopeKey.length < MIN_PROD_KEY_LENGTH) {
      issues.push(`CREDENTIAL_ENVELOPE_KEY is shorter than ${MIN_PROD_KEY_LENGTH} characters.`);
    }
    if (!independent) {
      issues.push('CREDENTIAL_ENVELOPE_KEY must not reuse ETL_WORKER_API_TOKEN.');
    }
  }

  return {
    ok: issues.length === 0,
    secretEncryptionKeyConfigured: secretKey.length > 0,
    credentialEnvelopeKeyConfigured: envelopeKey.length > 0,
    credentialEnvelopeKeyIndependent: independent,
    previousEnvelopeKeysCount: prevEnvelope.length,
    previousSecretKeysCount: prevSecret.length,
    issues,
  };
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
  nodeEnv?: string;
}): ScopedCredentialEnvelope {
  const key = deriveEnvelopeKey(resolveMasterSecret(params.masterSecret, params.nodeEnv));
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
 * Supports controlled zero-downtime key rotation via `CREDENTIAL_ENVELOPE_PREVIOUS_KEYS`.
 */
export function verifyAndDecryptCredentialEnvelope(
  envelope: ScopedCredentialEnvelope,
  expected: {
    tenantId: number;
    purpose: CredentialEnvelopePurpose;
    subject: string;
    masterSecret?: string;
    previousSecrets?: readonly string[];
    nowEpochSeconds?: number;
    nodeEnv?: string;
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

  const candidateSecrets = resolveVerificationSecrets({
    explicitSecret: expected.masterSecret,
    previousSecrets: expected.previousSecrets,
    nodeEnv: expected.nodeEnv,
  });

  const aad = buildAad(envelope);
  const iv = Buffer.from(envelope.iv, 'base64');
  const authTag = Buffer.from(envelope.authTag, 'base64');
  const cipherText = Buffer.from(envelope.cipherText, 'base64');
  const actualSig = Buffer.from(envelope.signature, 'base64');

  let matchedKey: Buffer | null = null;
  for (const secret of candidateSecrets) {
    const key = deriveEnvelopeKey(secret);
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
    if (expectedSig.length === actualSig.length && crypto.timingSafeEqual(expectedSig, actualSig)) {
      matchedKey = key;
      break;
    }
  }

  if (!matchedKey) {
    throw new Error('Credential envelope signature verification failed.');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', matchedKey, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);
  const plain = Buffer.concat([decipher.update(cipherText), decipher.final()]).toString('utf8');
  return JSON.parse(plain) as Record<string, unknown>;
}
