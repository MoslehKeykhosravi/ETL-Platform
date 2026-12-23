/**
 * Node.js-runtime distributed Redis rate-limit enforcement.
 *
 * Bridges the Next.js Edge middleware limitation (Edge cannot open raw TCP sockets):
 * - When `REDIS_REST_URL` + `REDIS_REST_TOKEN` are set, Edge middleware enforces Redis
 *   and stamps `x-meridian-rl-enforced: redis_distributed`.
 * - When self-hosted TCP/TLS Redis (`REDIS_URL` or `REDIS_HOST` + `REDIS_PORT`) is
 *   configured, Edge middleware strips spoofed headers and delegates enforcement here,
 *   where every protected API handler runs inside the Node.js runtime.
 *
 * NEVER import this module from Edge middleware (`middleware.ts`).
 */
import {
  checkRateLimitAsync,
  extractClientKey,
  hasEdgeRestStore,
  resolveRateLimitBucket,
  resolveRateLimitConfig,
  setDistributedRateLimitStore,
  type RateLimitBucket,
  type RateLimitResult,
} from './rate-limit';
import {
  NodeRedisRateLimitStore,
  parseRedisUrl,
} from './rate-limit-redis-node';
import { RateLimitExceededError } from './rbac';

export const INTERNAL_RL_ENFORCED_HEADER = 'x-meridian-rl-enforced';

let nodeRedisStore: NodeRedisRateLimitStore | null = null;
let initializedForUrl: string | null = null;

function resolveNodeRedisUrl(): string | null {
  const direct = process.env['REDIS_URL']?.trim();
  if (direct) return direct;
  const host = process.env['REDIS_HOST']?.trim();
  if (!host) return null;
  const port = process.env['REDIS_PORT']?.trim() || '6379';
  const password = process.env['REDIS_PASSWORD']?.trim();
  const auth = password ? `:${encodeURIComponent(password)}@` : '';
  return `redis://${auth}${host}:${port}`;
}

export function getOrInitNodeRedisStore(): NodeRedisRateLimitStore | null {
  const cfg = resolveRateLimitConfig();
  if (cfg.backend !== 'redis' || hasEdgeRestStore()) {
    return null;
  }
  const url = resolveNodeRedisUrl();
  if (!url) {
    return null;
  }
  if (nodeRedisStore && initializedForUrl === url) {
    return nodeRedisStore;
  }
  const conn = parseRedisUrl(url);
  nodeRedisStore = new NodeRedisRateLimitStore(conn);
  initializedForUrl = url;
  setDistributedRateLimitStore(nodeRedisStore);
  return nodeRedisStore;
}

/**
 * Enforces Redis distributed rate limiting inside Node.js API handlers for all
 * protected `/api/v1/*` and `/api/internal/v1/*` endpoints when self-hosted TCP/TLS
 * Redis is configured. Skips safely when:
 * - `RATE_LIMIT_BACKEND` is `memory` (local dev), OR
 * - Edge middleware already enforced distributed HTTP Redis on this request.
 */
export async function enforceNodeRedisRateLimit(
  request: Request,
  bucketOverride?: RateLimitBucket,
): Promise<RateLimitResult | null> {
  const cfg = resolveRateLimitConfig();
  if (cfg.backend !== 'redis') {
    return null;
  }
  // Avoid double-counting requests already checked at the Edge via HTTP Redis REST.
  if (request.headers.get(INTERNAL_RL_ENFORCED_HEADER) === 'redis_distributed') {
    return null;
  }

  const store = getOrInitNodeRedisStore();
  if (!store) {
    return null;
  }

  let pathname = '/api/v1/unknown';
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    pathname = '/api/v1/unknown';
  }
  const bucket = bucketOverride ?? resolveRateLimitBucket(pathname, request.method);
  const clientKey = extractClientKey(request);
  const result = await checkRateLimitAsync(clientKey, bucket, { store });

  if (!result.allowed) {
    const mode = result.backend ?? 'redis_degraded_fail_closed';
    throw new RateLimitExceededError(
      'Too many requests. Please slow down and try again shortly.',
      {
        'Retry-After': String(result.retryAfterSeconds),
        'X-RateLimit-Limit': String(result.limit),
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(Math.ceil(result.resetAt / 1000)),
        'X-RateLimit-Bucket': bucket,
        'X-RateLimit-Mode': mode,
      },
    );
  }
  return result;
}

/**
 * Runs a real Redis PING probe from the Node.js runtime health handler.
 */
export async function probeNodeRedisHealth(): Promise<{
  reachable: boolean;
  mode: string;
  detail: string;
}> {
  const cfg = resolveRateLimitConfig();
  if (cfg.backend !== 'redis') {
    return {
      reachable: false,
      mode: 'memory_local',
      detail: 'Rate limiter running in process-local memory mode.',
    };
  }
  if (hasEdgeRestStore()) {
    return {
      reachable: true,
      mode: 'redis_distributed',
      detail: 'HTTP Redis REST store configured for Edge distributed rate limiting.',
    };
  }
  let store: NodeRedisRateLimitStore | null = null;
  try {
    store = getOrInitNodeRedisStore();
  } catch (err) {
    return {
      reachable: false,
      mode: cfg.failureMode === 'fail_closed' ? 'redis_degraded_fail_closed' : 'redis_degraded_local_fallback',
      detail: `Invalid Redis configuration: ${err instanceof Error ? err.message : 'parse_error'}`,
    };
  }
  if (!store) {
    return {
      reachable: false,
      mode: 'redis_configured_unattached',
      detail: 'RATE_LIMIT_BACKEND=redis is set, but REDIS_URL / REDIS_HOST is missing.',
    };
  }
  try {
    const ok = await store.ping();
    return {
      reachable: ok,
      mode: ok
        ? 'redis_distributed'
        : cfg.failureMode === 'fail_closed'
          ? 'redis_degraded_fail_closed'
          : 'redis_degraded_local_fallback',
      detail: ok
        ? 'Node.js RESP2 Redis PING succeeded (distributed rate limiting active on API handlers).'
        : 'Redis did not respond with PONG.',
    };
  } catch (err) {
    return {
      reachable: false,
      mode: cfg.failureMode === 'fail_closed' ? 'redis_degraded_fail_closed' : 'redis_degraded_local_fallback',
      detail: `Redis unreachable: ${err instanceof Error ? err.message : 'connection_error'}`,
    };
  }
}

export function resetNodeRedisStoreForTests(): void {
  nodeRedisStore = null;
  initializedForUrl = null;
}
