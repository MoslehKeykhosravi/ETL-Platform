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
 */
function resolveEncryptionKey(): Buffer {
  const configured = process.env['SECRET_ENCRYPTION_KEY']?.trim();
  if (!configured) {
    throw new ConfigurationError(
      'SECRET_ENCRYPTION_KEY is not configured. Refusing to encrypt or decrypt secrets with an ephemeral key.',
    );
  }

  if (/^[0-9a-fA-F]{64}$/.test(configured)) {
    return Buffer.from(configured, 'hex');
  }
  return crypto.createHash('sha256').update(configured, 'utf8').digest();
}

export function isEncryptionKeyConfigured(): boolean {
  const configured = process.env['SECRET_ENCRYPTION_KEY']?.trim();
  return Boolean(configured && configured.length > 0);
}

export function encryptSecret(plaintext: string): EncryptedEnvelope {
  const key = resolveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    cipherText: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion: 1,
  };
}

export function decryptSecret(envelope: EncryptedEnvelope): string {
  const key = resolveEncryptionKey();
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
