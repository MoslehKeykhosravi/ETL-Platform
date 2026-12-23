/**
 * Pure Web/Edge-safe sliding-window in-memory rate limiter for Next.js API routes.
 * Keeps bounded bucket cardinality so hostile client-IP churn cannot exhaust memory.
 */
export type RateLimitBucket = 'health' | 'read' | 'mutation' | 'probe' | 'worker' | 'metrics';

export interface RateLimitPolicy {
  limit: number;
  windowMs: number;
}

export const RATE_LIMIT_POLICIES: Readonly<Record<RateLimitBucket, RateLimitPolicy>> = {
  health: { limit: 120, windowMs: 60_000 },
  read: { limit: 120, windowMs: 60_000 },
  mutation: { limit: 40, windowMs: 60_000 },
  probe: { limit: 15, windowMs: 60_000 },
  worker: { limit: 300, windowMs: 60_000 },
  metrics: { limit: 60, windowMs: 60_000 },
};

const MAX_BUCKETS = 5_000;

interface CounterEntry {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, CounterEntry>();

export function resolveEffectiveLimit(
  bucket: RateLimitBucket,
  multiplierRaw: string | undefined = process.env.RATE_LIMIT_MULTIPLIER,
): number {
  const base = RATE_LIMIT_POLICIES[bucket].limit;
  if (!multiplierRaw) return base;
  const parsed = Number(multiplierRaw);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 20) return base;
  return Math.max(1, Math.floor(base * parsed));
}

export function resolveRateLimitBucket(pathname: string, method: string): RateLimitBucket {
  const upperMethod = method.toUpperCase();
  if (pathname === '/api/v1/health') {
    return 'health';
  }
  if (pathname === '/api/v1/metrics') {
    return 'metrics';
  }
  if (pathname === '/api/v1/workers/heartbeat') {
    return 'worker';
  }
  if (
    pathname.endsWith('/test') ||
    pathname.endsWith('/sync') ||
    pathname.endsWith('/poll') ||
    pathname.endsWith('/trigger') ||
    pathname.endsWith('/backfill') ||
    pathname === '/api/v1/airflow/sync' ||
    pathname === '/api/v1/git/sync'
  ) {
    return 'probe';
  }
  if (upperMethod === 'GET' || upperMethod === 'HEAD' || upperMethod === 'OPTIONS') {
    return 'read';
  }
  return 'mutation';
}

export function extractClientKey(
  request: Request,
  trustProxyHeaders: boolean = process.env['TRUST_PROXY_HEADERS'] === 'true',
): string {
  if (trustProxyHeaders) {
    const forwarded = request.headers.get('x-forwarded-for');
    if (forwarded) {
      const first = forwarded.split(',')[0]?.trim();
      if (first && /^[a-zA-Z0-9.:-]+$/.test(first)) {
        return first.slice(0, 64);
      }
    }
    const realIp = request.headers.get('x-real-ip')?.trim();
    if (realIp && /^[a-zA-Z0-9.:-]+$/.test(realIp)) {
      return realIp.slice(0, 64);
    }
  }
  return 'local';
}

function pruneExpired(now: number): void {
  if (buckets.size < MAX_BUCKETS) {
    return;
  }
  for (const [key, entry] of buckets) {
    if (entry.resetAt <= now) {
      buckets.delete(key);
    }
  }
  // If still oversized under active flood, drop oldest inserted entries.
  while (buckets.size >= MAX_BUCKETS) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) break;
    buckets.delete(oldestKey);
  }
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

export function checkRateLimit(
  clientKey: string,
  bucket: RateLimitBucket,
  now: number = Date.now(),
  limitOverride?: number,
): RateLimitResult {
  const policy = RATE_LIMIT_POLICIES[bucket];
  const effectiveLimit = limitOverride ?? resolveEffectiveLimit(bucket);
  const mapKey = `${bucket}:${clientKey}`;
  const existing = buckets.get(mapKey);

  if (!existing || existing.resetAt <= now) {
    pruneExpired(now);
    const resetAt = now + policy.windowMs;
    buckets.set(mapKey, { count: 1, resetAt });
    return {
      allowed: true,
      limit: effectiveLimit,
      remaining: Math.max(0, effectiveLimit - 1),
      resetAt,
      retryAfterSeconds: 0,
    };
  }

  existing.count += 1;
  const remaining = Math.max(0, effectiveLimit - existing.count);
  const allowed = existing.count <= effectiveLimit;
  return {
    allowed,
    limit: effectiveLimit,
    remaining,
    resetAt: existing.resetAt,
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

export function resetRateLimitStoreForTests(): void {
  buckets.clear();
}
