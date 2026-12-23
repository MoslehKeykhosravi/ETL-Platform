/**
 * Edge-safe distributed-capable sliding-window rate limiter for Meridian API routes.
 *
 * Supports:
 * - Local bounded in-memory sliding-window store for single-instance dev (`RATE_LIMIT_BACKEND=memory`).
 * - Shared distributed store via `DistributedRateLimitStore` interface (`RATE_LIMIT_BACKEND=redis`):
 *   - Edge-compatible Redis REST adapter (`HttpRedisRateLimitStore`, e.g., Upstash/Webdis).
 *   - Node.js native RESP2 atomic Lua sliding-window adapter in `./rate-limit-redis-node.ts`.
 *
 * Never silently claims distributed protection when falling back to process-local memory.
 * Active backend & degraded status are surfaced through `getRateLimitDiagnostics()` (no secrets).
 */
export type RateLimitBucket = 'health' | 'read' | 'mutation' | 'probe' | 'worker' | 'metrics';
export type RateLimitBackend = 'memory' | 'redis';
export type RateLimitFailureMode = 'fail_open_local' | 'fail_closed';
export type RateLimitActiveMode =
  | 'memory_local'
  | 'redis_distributed'
  | 'redis_node_handler'
  | 'redis_configured_unattached'
  | 'redis_degraded_local_fallback'
  | 'redis_degraded_fail_closed';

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

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
  backend?: RateLimitActiveMode;
}

export interface DistributedRateLimitStore {
  readonly name: string;
  /**
   * Atomically increments the sliding-window counter for `key` and returns the current decision.
   */
  consume(
    key: string,
    limit: number,
    windowMs: number,
    nowMs: number,
  ): Promise<RateLimitResult>;
}

export interface RateLimitConfig {
  backend: RateLimitBackend;
  redisUrlConfigured: boolean;
  redisRestConfigured: boolean;
  trustProxyHeaders: boolean;
  trustedProxyHops: number;
  failureMode: RateLimitFailureMode;
  multiplier: number;
  isProduction: boolean;
  issues: string[];
}

interface CounterEntry {
  timestamps: number[];
  resetAt: number;
}

const localBuckets = new Map<string, CounterEntry>();
let activeDistributedStore: DistributedRateLimitStore | null = null;
let lastDegradedReason: string | null = null;
let lastDegradedAtMs: number | null = null;

export function resolveEffectiveLimit(
  bucket: RateLimitBucket,
  multiplierRaw: string | undefined = process.env['RATE_LIMIT_MULTIPLIER'],
): number {
  const base = RATE_LIMIT_POLICIES[bucket].limit;
  if (!multiplierRaw) return base;
  const parsed = Number(multiplierRaw);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 20) return base;
  return Math.max(1, Math.floor(base * parsed));
}

export function resolveRateLimitConfig(
  env: Record<string, string | undefined> = process.env,
): RateLimitConfig {
  const isProduction = (env['NODE_ENV'] ?? '').trim().toLowerCase() === 'production';
  const rawBackend = (env['RATE_LIMIT_BACKEND'] ?? '').trim().toLowerCase();
  const redisUrlConfigured = Boolean(
    (env['REDIS_URL'] ?? '').trim() || (env['REDIS_HOST'] ?? '').trim(),
  );
  const redisRestConfigured = Boolean(
    (env['REDIS_REST_URL'] ?? '').trim() && (env['REDIS_REST_TOKEN'] ?? '').trim(),
  );

  let backend: RateLimitBackend;
  if (rawBackend === 'redis') {
    backend = 'redis';
  } else if (rawBackend === 'memory') {
    backend = 'memory';
  } else {
    backend = redisUrlConfigured || redisRestConfigured ? 'redis' : 'memory';
  }

  const trustProxyHeaders = (env['TRUST_PROXY_HEADERS'] ?? '').trim().toLowerCase() === 'true';
  const rawHops = Number.parseInt((env['TRUSTED_PROXY_HOPS'] ?? '0').trim(), 10);
  const trustedProxyHops = Number.isInteger(rawHops) && rawHops > 0 && rawHops <= 10 ? rawHops : 0;

  const rawFailMode = (env['RATE_LIMIT_FAILURE_MODE'] ?? '').trim().toLowerCase();
  const failureMode: RateLimitFailureMode =
    rawFailMode === 'fail_closed'
      ? 'fail_closed'
      : rawFailMode === 'fail_open_local'
        ? 'fail_open_local'
        : isProduction
          ? 'fail_open_local'
          : 'fail_open_local';

  const multParsed = Number(env['RATE_LIMIT_MULTIPLIER'] ?? '1');
  const multiplier =
    Number.isFinite(multParsed) && multParsed > 0 && multParsed <= 20 ? multParsed : 1;

  const issues: string[] = [];
  if (isProduction && backend === 'redis' && !redisUrlConfigured && !redisRestConfigured) {
    issues.push(
      'RATE_LIMIT_BACKEND=redis is set in production, but neither REDIS_URL/REDIS_HOST nor REDIS_REST_URL/REDIS_REST_TOKEN is configured.',
    );
  }
  if (isProduction && backend === 'memory') {
    issues.push(
      'RATE_LIMIT_BACKEND=memory provides single-instance protection only; configure Redis for multi-replica deployments.',
    );
  }
  if (isProduction && !trustProxyHeaders) {
    issues.push(
      'TRUST_PROXY_HEADERS is false in production; clients behind a reverse proxy may share a single rate-limit bucket.',
    );
  }

  return {
    backend,
    redisUrlConfigured,
    redisRestConfigured,
    trustProxyHeaders,
    trustedProxyHops,
    failureMode,
    multiplier,
    isProduction,
    issues,
  };
}

export function resolveRateLimitBucket(pathname: string, method: string): RateLimitBucket {
  const upperMethod = method.toUpperCase();
  if (pathname === '/api/v1/health') {
    return 'health';
  }
  if (pathname === '/api/v1/metrics') {
    return 'metrics';
  }
  if (
    pathname === '/api/v1/workers/heartbeat' ||
    pathname.startsWith('/api/internal/v1/')
  ) {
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

const VALID_CLIENT_IP_RE = /^[a-zA-Z0-9.:-]+$/;

/**
 * Extracts a rate-limit client key safely:
 * - Never trusts `X-Forwarded-For` / `X-Real-IP` unless `TRUST_PROXY_HEADERS=true`.
 * - When `trustedProxyHops > 0` (e.g. `1` behind a single trusted reverse proxy),
 *   reads from the right side of `X-Forwarded-For` so spoofed left-most client entries
 *   cannot bypass per-IP rate limits.
 * - Returns `'local'` when proxy headers are disabled or absent (preserving local-dev contract).
 */
export function extractClientKey(
  request: Request,
  trustProxyHeaders: boolean = process.env['TRUST_PROXY_HEADERS'] === 'true',
  trustedProxyHops?: number,
): string {
  if (trustProxyHeaders) {
    const hops =
      trustedProxyHops !== undefined
        ? trustedProxyHops
        : Number.parseInt(process.env['TRUSTED_PROXY_HOPS'] ?? '0', 10) || 0;

    const forwarded = request.headers.get('x-forwarded-for');
    if (forwarded) {
      const parts = forwarded
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p.length > 0 && VALID_CLIENT_IP_RE.test(p));
      if (parts.length > 0) {
        if (hops > 0) {
          // Select client entry just before the trusted proxy hop chain from the right.
          const idx = Math.max(0, parts.length - hops);
          return parts[idx]!.slice(0, 64);
        }
        return parts[0]!.slice(0, 64);
      }
    }
    const realIp = request.headers.get('x-real-ip')?.trim();
    if (realIp && VALID_CLIENT_IP_RE.test(realIp)) {
      return realIp.slice(0, 64);
    }
  }
  return 'local';
}

function pruneExpired(now: number): void {
  if (localBuckets.size < MAX_BUCKETS) {
    return;
  }
  for (const [key, entry] of localBuckets) {
    if (entry.resetAt <= now) {
      localBuckets.delete(key);
    }
  }
  while (localBuckets.size >= MAX_BUCKETS) {
    const oldestKey = localBuckets.keys().next().value;
    if (oldestKey === undefined) break;
    localBuckets.delete(oldestKey);
  }
}

function consumeSlidingWindowMap(
  store: Map<string, CounterEntry>,
  mapKey: string,
  effectiveLimit: number,
  windowMs: number,
  now: number,
  backend: RateLimitActiveMode,
): RateLimitResult {
  const windowStart = now - windowMs;
  const existing = store.get(mapKey);

  if (!existing) {
    if (store === localBuckets) {
      pruneExpired(now);
    }
    const resetAt = now + windowMs;
    store.set(mapKey, { timestamps: [now], resetAt });
    return {
      allowed: true,
      limit: effectiveLimit,
      remaining: Math.max(0, effectiveLimit - 1),
      resetAt,
      retryAfterSeconds: 0,
      backend,
    };
  }

  // Drop timestamps that have fallen outside the sliding window.
  const active = existing.timestamps.filter((ts) => ts > windowStart);
  active.push(now);
  const oldest = active[0] ?? now;
  const resetAt = oldest + windowMs;
  existing.timestamps = active;
  existing.resetAt = resetAt;

  const allowed = active.length <= effectiveLimit;
  const remaining = Math.max(0, effectiveLimit - active.length);
  return {
    allowed,
    limit: effectiveLimit,
    remaining,
    resetAt,
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((resetAt - now) / 1000)),
    backend,
  };
}

/**
 * Shared in-process sliding-window store implementing `DistributedRateLimitStore`
 * (useful for testing two independent application instances sharing one backing store).
 */
export class SharedInMemoryRateLimitStore implements DistributedRateLimitStore {
  readonly name = 'shared-memory-test';
  private readonly store = new Map<string, CounterEntry>();

  async consume(
    key: string,
    limit: number,
    windowMs: number,
    nowMs: number,
  ): Promise<RateLimitResult> {
    return consumeSlidingWindowMap(
      this.store,
      key,
      limit,
      windowMs,
      nowMs,
      'redis_distributed',
    );
  }

  clear(): void {
    this.store.clear();
  }
}

/**
 * Edge- and Node-compatible Redis REST adapter (e.g. Upstash / Webdis pipeline API)
 * executing an atomic sliding-window sorted-set check (`ZREMRANGEBYSCORE`, `ZADD`, `ZCARD`, `PEXPIRE`).
 */
export class HttpRedisRateLimitStore implements DistributedRateLimitStore {
  readonly name = 'redis-rest';
  private readonly restUrl: string;
  private readonly restToken: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(params: {
    restUrl: string;
    restToken: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }) {
    this.restUrl = params.restUrl.replace(/\/+$/, '');
    this.restToken = params.restToken;
    this.timeoutMs = params.timeoutMs ?? 1500;
    this.fetchImpl = params.fetchImpl ?? fetch;
  }

  async consume(
    key: string,
    limit: number,
    windowMs: number,
    nowMs: number,
  ): Promise<RateLimitResult> {
    const windowStart = nowMs - windowMs;
    const member = `${nowMs}-${Math.random().toString(36).slice(2, 10)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const resp = await this.fetchImpl(`${this.restUrl}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.restToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['ZREMRANGEBYSCORE', key, '0', String(windowStart)],
          ['ZADD', key, String(nowMs), member],
          ['ZCARD', key],
          ['PEXPIRE', key, String(windowMs)],
        ]),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const statusErr = new Error(
          resp.status === 401 || resp.status === 403
            ? `redis_auth_failed_http_${resp.status}`
            : `redis_http_${resp.status}`,
        );
        throw statusErr;
      }

      const data = (await resp.json()) as Array<{ result?: number; error?: string }>;
      if (!Array.isArray(data) || data.length < 3 || data[2]?.error) {
        throw new Error('redis_invalid_pipeline_response');
      }
      const count = Number(data[2]?.result ?? 0);
      const resetAt = nowMs + windowMs;
      const allowed = count <= limit;
      return {
        allowed,
        limit,
        remaining: Math.max(0, limit - count),
        resetAt,
        retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(windowMs / 1000)),
        backend: 'redis_distributed',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export function setDistributedRateLimitStore(store: DistributedRateLimitStore | null): void {
  activeDistributedStore = store;
  if (store) {
    lastDegradedReason = null;
    lastDegradedAtMs = null;
  }
}

export function hasEdgeRestStore(): boolean {
  const restUrl = process.env['REDIS_REST_URL']?.trim();
  const restToken = process.env['REDIS_REST_TOKEN']?.trim();
  return Boolean(restUrl && restToken);
}

function getOrInitEdgeRestStore(): DistributedRateLimitStore | null {
  if (activeDistributedStore) return activeDistributedStore;
  const restUrl = process.env['REDIS_REST_URL']?.trim();
  const restToken = process.env['REDIS_REST_TOKEN']?.trim();
  if (restUrl && restToken) {
    activeDistributedStore = new HttpRedisRateLimitStore({ restUrl, restToken });
    return activeDistributedStore;
  }
  return null;
}

export function getRateLimitDiagnostics(): {
  configuredBackend: RateLimitBackend;
  activeMode: RateLimitActiveMode;
  trustProxyHeaders: boolean;
  trustedProxyHops: number;
  failureMode: RateLimitFailureMode;
  degradedReason: string | null;
  degradedAt: string | null;
  issues: string[];
} {
  const cfg = resolveRateLimitConfig();
  let activeMode: RateLimitActiveMode = 'memory_local';
  if (cfg.backend === 'redis') {
    if (lastDegradedReason) {
      activeMode =
        cfg.failureMode === 'fail_closed'
          ? 'redis_degraded_fail_closed'
          : 'redis_degraded_local_fallback';
    } else if (activeDistributedStore || cfg.redisRestConfigured) {
      activeMode = 'redis_distributed';
    } else {
      activeMode = 'redis_configured_unattached';
    }
  }
  return {
    configuredBackend: cfg.backend,
    activeMode,
    trustProxyHeaders: cfg.trustProxyHeaders,
    trustedProxyHops: cfg.trustedProxyHops,
    failureMode: cfg.failureMode,
    degradedReason: lastDegradedReason,
    degradedAt: lastDegradedAtMs ? new Date(lastDegradedAtMs).toISOString() : null,
    issues: cfg.issues,
  };
}

/**
 * Synchronous process-local check (retained for backward compatibility & non-async callers).
 */
export function checkRateLimit(
  clientKey: string,
  bucket: RateLimitBucket,
  now: number = Date.now(),
  limitOverride?: number,
): RateLimitResult {
  const policy = RATE_LIMIT_POLICIES[bucket];
  const effectiveLimit = limitOverride ?? resolveEffectiveLimit(bucket);
  const mapKey = `${bucket}:${clientKey}`;
  return consumeSlidingWindowMap(
    localBuckets,
    mapKey,
    effectiveLimit,
    policy.windowMs,
    now,
    'memory_local',
  );
}

/**
 * Distributed-aware sliding-window rate check.
 * Uses the attached Redis store when available; explicitly records degraded mode
 * on Redis timeout/unavailable/auth error instead of silently claiming distributed protection.
 */
export async function checkRateLimitAsync(
  clientKey: string,
  bucket: RateLimitBucket,
  options?: {
    now?: number;
    limitOverride?: number;
    store?: DistributedRateLimitStore | null;
    failureMode?: RateLimitFailureMode;
  },
): Promise<RateLimitResult> {
  const now = options?.now ?? Date.now();
  const policy = RATE_LIMIT_POLICIES[bucket];
  const effectiveLimit = options?.limitOverride ?? resolveEffectiveLimit(bucket);
  const cfg = resolveRateLimitConfig();
  const failureMode = options?.failureMode ?? cfg.failureMode;
  const store = options?.store !== undefined ? options.store : getOrInitEdgeRestStore();
  const key = `meridian:rl:${bucket}:${clientKey}`;

  if (store) {
    try {
      const result = await store.consume(key, effectiveLimit, policy.windowMs, now);
      lastDegradedReason = null;
      lastDegradedAtMs = null;
      return result;
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'redis_error';
      lastDegradedReason = reason.slice(0, 120);
      lastDegradedAtMs = now;
      if (failureMode === 'fail_closed') {
        return {
          allowed: false,
          limit: effectiveLimit,
          remaining: 0,
          resetAt: now + policy.windowMs,
          retryAfterSeconds: Math.max(1, Math.ceil(policy.windowMs / 1000)),
          backend: 'redis_degraded_fail_closed',
        };
      }
      return consumeSlidingWindowMap(
        localBuckets,
        `${bucket}:${clientKey}`,
        effectiveLimit,
        policy.windowMs,
        now,
        'redis_degraded_local_fallback',
      );
    }
  }

  return consumeSlidingWindowMap(
    localBuckets,
    `${bucket}:${clientKey}`,
    effectiveLimit,
    policy.windowMs,
    now,
    cfg.backend === 'redis' ? 'redis_configured_unattached' : 'memory_local',
  );
}

export function resetRateLimitStoreForTests(): void {
  localBuckets.clear();
  activeDistributedStore = null;
  lastDegradedReason = null;
  lastDegradedAtMs = null;
}
