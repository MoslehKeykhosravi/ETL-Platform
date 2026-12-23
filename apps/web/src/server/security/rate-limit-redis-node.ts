import net from 'node:net';
import tls from 'node:tls';
import type { DistributedRateLimitStore, RateLimitResult } from './rate-limit';

/**
 * Atomic Redis Lua sliding-window counter using a sorted set per `(bucket, clientKey)`.
 * Executes in a single Redis atomic step so multiple Next.js replicas share exact quotas.
 */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
local window_start = now - window
redis.call('ZREMRANGEBYSCORE', key, '-inf', window_start)
redis.call('ZADD', key, now, member)
local count = redis.call('ZCARD', key)
redis.call('PEXPIRE', key, window)
local allowed = 0
if count <= limit then allowed = 1 end
return { allowed, count }
`.trim();

function encodeRespArray(args: string[]): string {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    const byteLen = Buffer.byteLength(arg, 'utf8');
    out += `$${byteLen}\r\n${arg}\r\n`;
  }
  return out;
}

function parseRespReply(buf: string): { value: unknown; error?: string; complete: boolean } {
  if (!buf.includes('\r\n')) return { value: null, complete: false };
  const prefix = buf[0];
  const firstEnd = buf.indexOf('\r\n');
  const head = buf.slice(1, firstEnd);

  if (prefix === '+') return { value: head, complete: true };
  if (prefix === '-') return { value: null, error: head, complete: true };
  if (prefix === ':') return { value: Number.parseInt(head, 10), complete: true };
  if (prefix === '*') {
    const count = Number.parseInt(head, 10);
    if (count < 0) return { value: null, complete: true };
    const items: unknown[] = [];
    let pos = firstEnd + 2;
    for (let i = 0; i < count; i++) {
      if (pos >= buf.length) return { value: null, complete: false };
      const subPrefix = buf[pos];
      const subEnd = buf.indexOf('\r\n', pos);
      if (subEnd === -1) return { value: null, complete: false };
      const subHead = buf.slice(pos + 1, subEnd);
      if (subPrefix === ':') {
        items.push(Number.parseInt(subHead, 10));
        pos = subEnd + 2;
      } else if (subPrefix === '+') {
        items.push(subHead);
        pos = subEnd + 2;
      } else if (subPrefix === '-') {
        return { value: null, error: subHead, complete: true };
      } else if (subPrefix === '$') {
        const len = Number.parseInt(subHead, 10);
        if (len < 0) {
          items.push(null);
          pos = subEnd + 2;
        } else {
          const dataEnd = subEnd + 2 + len;
          if (buf.length < dataEnd + 2) return { value: null, complete: false };
          items.push(buf.slice(subEnd + 2, dataEnd));
          pos = dataEnd + 2;
        }
      } else {
        return { value: null, error: `unsupported_resp_type_${subPrefix}`, complete: true };
      }
    }
    return { value: items, complete: true };
  }
  return { value: null, error: 'unsupported_resp_reply', complete: true };
}

export interface NodeRedisConnectionOptions {
  host: string;
  port: number;
  password?: string;
  username?: string;
  useTls?: boolean;
  timeoutMs?: number;
}

export function parseRedisUrl(rawUrl: string): NodeRedisConnectionOptions {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error(`Unsupported Redis protocol '${parsed.protocol}'. Expected redis:// or rediss://.`);
  }
  return {
    host: parsed.hostname || '127.0.0.1',
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    useTls: parsed.protocol === 'rediss:',
    timeoutMs: 1500,
  };
}

/**
 * Minimal zero-dependency Node.js RESP2 Redis sliding-window rate-limit store.
 * Intended for Node.js runtime handlers and workers connecting to self-hosted Redis (`redis://`).
 * Keep imports out of Next.js Edge middleware.
 */
export class NodeRedisRateLimitStore implements DistributedRateLimitStore {
  readonly name = 'redis-resp2-node';
  private readonly opts: NodeRedisConnectionOptions;

  constructor(opts: NodeRedisConnectionOptions) {
    this.opts = opts;
  }

  private sendCommands(commands: string[][]): Promise<unknown[]> {
    const timeoutMs = this.opts.timeoutMs ?? 1500;
    return new Promise((resolve, reject) => {
      const socket = this.opts.useTls
        ? tls.connect({ host: this.opts.host, port: this.opts.port, servername: this.opts.host })
        : net.connect({ host: this.opts.host, port: this.opts.port });

      let settled = false;
      let buffer = '';
      const replies: unknown[] = [];
      let cmdIdx = 0;

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (err) reject(err);
        else resolve(replies);
      };

      socket.setTimeout(timeoutMs, () => finish(new Error('redis_timeout')));
      socket.on('error', (err) => finish(new Error(`redis_connection_error:${err.message}`)));
      socket.on('connect', () => {
        const first = commands[0];
        if (first) socket.write(encodeRespArray(first));
      });
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        const parsed = parseRespReply(buffer);
        if (!parsed.complete) return;
        buffer = '';
        if (parsed.error) {
          finish(new Error(parsed.error.toLowerCase().includes('auth') || parsed.error.toLowerCase().includes('wrongpass')
            ? `redis_auth_failed:${parsed.error}`
            : `redis_error:${parsed.error}`));
          return;
        }
        replies.push(parsed.value);
        cmdIdx += 1;
        if (cmdIdx >= commands.length) {
          finish();
        } else {
          socket.write(encodeRespArray(commands[cmdIdx]!));
        }
      });
    });
  }

  async consume(
    key: string,
    limit: number,
    windowMs: number,
    nowMs: number,
  ): Promise<RateLimitResult> {
    const member = `${nowMs}-${Math.random().toString(36).slice(2, 10)}`;
    const commands: string[][] = [];
    if (this.opts.password) {
      commands.push(
        this.opts.username
          ? ['AUTH', this.opts.username, this.opts.password]
          : ['AUTH', this.opts.password],
      );
    }
    commands.push([
      'EVAL',
      SLIDING_WINDOW_LUA,
      '1',
      key,
      String(nowMs),
      String(windowMs),
      String(limit),
      member,
    ]);

    const replies = await this.sendCommands(commands);
    const evalReply = replies[replies.length - 1];
    if (!Array.isArray(evalReply) || evalReply.length < 2) {
      throw new Error('redis_invalid_eval_reply');
    }
    const allowed = Number(evalReply[0]) === 1;
    const count = Number(evalReply[1]);
    return {
      allowed,
      limit,
      remaining: Math.max(0, limit - count),
      resetAt: nowMs + windowMs,
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(windowMs / 1000)),
      backend: 'redis_distributed',
    };
  }

  async ping(): Promise<boolean> {
    const commands: string[][] = [];
    if (this.opts.password) {
      commands.push(
        this.opts.username
          ? ['AUTH', this.opts.username, this.opts.password]
          : ['AUTH', this.opts.password],
      );
    }
    commands.push(['PING']);
    const replies = await this.sendCommands(commands);
    const pong = replies[replies.length - 1];
    return typeof pong === 'string' && pong.toUpperCase() === 'PONG';
  }
}
