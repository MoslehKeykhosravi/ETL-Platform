import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
let volatileKey: Buffer | null = null;

function resolveEncryptionKey(): Buffer {
  const configured = process.env['SECRET_ENCRYPTION_KEY'];
  if (configured && configured.trim().length > 0) {
    if (/^[0-9a-fA-F]{64}$/.test(configured.trim())) {
      return Buffer.from(configured.trim(), 'hex');
    }
    return crypto.createHash('sha256').update(configured.trim(), 'utf8').digest();
  }
  if (!volatileKey) {
    volatileKey = crypto.randomBytes(32);
    console.warn(
      '[security] SECRET_ENCRYPTION_KEY is not configured; using an ephemeral in-memory key for this process.',
    );
  }
  return volatileKey;
}

export interface EncryptedEnvelope {
  cipherText: string;
  iv: string;
  authTag: string;
  keyVersion: number;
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
