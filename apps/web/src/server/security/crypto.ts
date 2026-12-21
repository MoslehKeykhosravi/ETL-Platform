import crypto from 'node:crypto';
import { ConfigurationError } from './rbac';

const ALGORITHM = 'aes-256-gcm';

export interface EncryptedEnvelope {
  cipherText: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

/**
 * Resolves the 32-byte AES-256-GCM encryption key strictly from `SECRET_ENCRYPTION_KEY`.
 * Fails closed whenever the key is missing — no silent ephemeral fallback that would
 * permanently strand persisted connection or webhook secrets across restarts.
 * Supports optional `SECRET_ENCRYPTION_KEY_VERSION` + `SECRET_ENCRYPTION_PREVIOUS_KEYS`
 * (comma-separated `version:key` pairs) for zero-downtime key rotation.
 */
function deriveKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  return crypto.createHash('sha256').update(trimmed, 'utf8').digest();
}

function resolveCurrentKeyVersion(): number {
  const raw = process.env['SECRET_ENCRYPTION_KEY_VERSION']?.trim();
  const parsed = raw ? Number.parseInt(raw, 10) : 1;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

function resolveEncryptionKey(version?: number): { key: Buffer; version: number } {
  const configured = process.env['SECRET_ENCRYPTION_KEY']?.trim();
  if (!configured) {
    throw new ConfigurationError(
      'SECRET_ENCRYPTION_KEY is not configured. Refusing to encrypt or decrypt secrets with an ephemeral key.',
    );
  }
  const currentVersion = resolveCurrentKeyVersion();
  if (version === undefined || version === currentVersion) {
    return { key: deriveKey(configured), version: currentVersion };
  }
  const previousRaw = process.env['SECRET_ENCRYPTION_PREVIOUS_KEYS']?.trim();
  if (previousRaw) {
    for (const entry of previousRaw.split(',')) {
      const idx = entry.indexOf(':');
      if (idx > 0) {
        const entryVer = Number.parseInt(entry.slice(0, idx).trim(), 10);
        const entryKey = entry.slice(idx + 1).trim();
        if (entryVer === version && entryKey) {
          return { key: deriveKey(entryKey), version: entryVer };
        }
      }
    }
  }
  throw new ConfigurationError(`Encryption key for keyVersion=${version} is not configured.`);
}

export function isEncryptionKeyConfigured(): boolean {
  const configured = process.env['SECRET_ENCRYPTION_KEY']?.trim();
  return Boolean(configured && configured.length > 0);
}

export function encryptSecret(plaintext: string): EncryptedEnvelope {
  const { key, version } = resolveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    cipherText: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion: version,
  };
}

export function decryptSecret(envelope: EncryptedEnvelope): string {
  const { key } = resolveEncryptionKey(envelope.keyVersion);
  const iv = Buffer.from(envelope.iv, 'base64');
  const authTag = Buffer.from(envelope.authTag, 'base64');
  const cipherText = Buffer.from(envelope.cipherText, 'base64');
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(cipherText), decipher.final()]);
  return decrypted.toString('utf8');
}

export function generateSecretReferenceKey(tenantCode: string, connectionCode: string): string {
  const suffix = crypto.randomBytes(4).toString('hex');
  return `vault://${tenantCode.toLowerCase()}/${connectionCode.toLowerCase()}/${suffix}`;
}
