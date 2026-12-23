import crypto from 'node:crypto';

export type SessionAuthProvider = 'local' | 'ldap';

export interface SessionTokenPayload {
  jti: string;
  uid: string;
  username: string;
  email: string;
  name: string;
  authProvider: SessionAuthProvider;
  iat: number;
  exp: number;
}

const DEFAULT_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const EXTENDED_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

// Ephemeral fallback CSPRNG secret when SESSION_SECRET is unset (never hardcoded).
let fallbackSecret: Buffer | null = null;
const revokedTokens = new Map<string, number>(); // jti -> exp epoch seconds

function getSigningKey(): Buffer {
  const configured = process.env['SESSION_SECRET']?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  if (!fallbackSecret) {
    fallbackSecret = crypto.randomBytes(32);
  }
  return fallbackSecret;
}

function pruneRevoked(nowSec: number) {
  if (revokedTokens.size === 0) return;
  for (const [jti, exp] of revokedTokens.entries()) {
    if (exp <= nowSec) {
      revokedTokens.delete(jti);
    }
  }
}

function sign(data: string): string {
  return crypto.createHmac('sha256', getSigningKey()).update(data, 'utf8').digest('base64url');
}

export function issueSessionToken(
  user: {
    uid: string;
    username: string;
    email?: string | null;
    displayName?: string | null;
    authProvider?: SessionAuthProvider;
  },
  rememberMe = false,
): { token: string; expiresAt: string; payload: SessionTokenPayload } {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = rememberMe ? EXTENDED_TTL_SECONDS : DEFAULT_TTL_SECONDS;
  const payload: SessionTokenPayload = {
    jti: crypto.randomUUID(),
    uid: user.uid,
    username: user.username,
    email: user.email?.trim() || '',
    name: user.displayName?.trim() || user.username,
    authProvider: user.authProvider === 'ldap' ? 'ldap' : 'local',
    iat: nowSec,
    exp: nowSec + ttl,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signedPart = `v1.${payloadB64}`;
  const sig = sign(signedPart);
  return {
    token: `${signedPart}.${sig}`,
    expiresAt: new Date(payload.exp * 1000).toISOString(),
    payload,
  };
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const payloadB64 = parts[1] ?? '';
  const presentedSig = parts[2] ?? '';
  if (!payloadB64 || !presentedSig) return null;

  const expectedSig = sign(`v1.${payloadB64}`);
  const presentedBuf = Buffer.from(presentedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (presentedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(presentedBuf, expectedBuf)) return null;

  try {
    const raw = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Partial<SessionTokenPayload>;
    if (
      typeof raw.jti !== 'string' ||
      typeof raw.uid !== 'string' ||
      typeof raw.username !== 'string' ||
      typeof raw.iat !== 'number' ||
      typeof raw.exp !== 'number'
    ) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    pruneRevoked(nowSec);
    if (raw.exp <= nowSec) return null;
    if (revokedTokens.has(raw.jti)) return null;

    return {
      jti: raw.jti,
      uid: raw.uid,
      username: raw.username,
      email: typeof raw.email === 'string' ? raw.email : '',
      name: typeof raw.name === 'string' ? raw.name : raw.username,
      authProvider: raw.authProvider === 'ldap' ? 'ldap' : 'local',
      iat: raw.iat,
      exp: raw.exp,
    };
  } catch {
    return null;
  }
}

export function revokeSessionToken(jti: string | undefined, exp: number | undefined): void {
  if (!jti) return;
  const nowSec = Math.floor(Date.now() / 1000);
  pruneRevoked(nowSec);
  const expiry = typeof exp === 'number' && exp > nowSec ? exp : nowSec + EXTENDED_TTL_SECONDS;
  revokedTokens.set(jti, expiry);
}
