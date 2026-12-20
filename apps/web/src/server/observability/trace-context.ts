/**
 * Edge-safe W3C Trace Context utilities for distributed tracing across
 * Next.js middleware, Route Handlers, and the decoupled Python ETL worker.
 *
 * Uses only Web Crypto / pure string operations so it runs identically in
 * Edge Middleware, Node.js Route Handlers, and unit tests.
 */

export interface TraceContext {
  traceId: string;
  parentSpanId: string;
  spanId: string;
  traceFlags: string;
  sampled: boolean;
  traceparent: string;
  requestId: string;
  fromIncoming: boolean;
}

const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ALL_ZERO_TRACE = /^0+$/;
const ALL_ZERO_SPAN = /^0+$/;

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export function generateTraceId(): string {
  let id = randomHex(16);
  if (ALL_ZERO_TRACE.test(id)) {
    id = '1'.padStart(32, '0');
  }
  return id;
}

export function generateSpanId(): string {
  let id = randomHex(8);
  if (ALL_ZERO_SPAN.test(id)) {
    id = '1'.padStart(16, '0');
  }
  return id;
}

export interface ParsedTraceParent {
  traceId: string;
  spanId: string;
  traceFlags: string;
  sampled: boolean;
}

export function parseTraceParent(headerValue: string | null | undefined): ParsedTraceParent | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim().toLowerCase();
  const match = TRACEPARENT_RE.exec(trimmed);
  if (!match) return null;
  const [, traceId, spanId, traceFlags] = match;
  if (!traceId || !spanId || !traceFlags) return null;
  if (ALL_ZERO_TRACE.test(traceId) || ALL_ZERO_SPAN.test(spanId)) return null;
  const flagsNum = Number.parseInt(traceFlags, 16);
  return {
    traceId,
    spanId,
    traceFlags,
    sampled: (flagsNum & 0x01) === 0x01,
  };
}

export function buildTraceParent(traceId: string, spanId: string, sampled = true): string {
  const flags = sampled ? '01' : '00';
  return `00-${traceId.toLowerCase()}-${spanId.toLowerCase()}-${flags}`;
}

export function sanitizeRequestId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 64);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Resolves incoming W3C `traceparent` + `x-request-id` headers (or mints new IDs)
 * and creates a child span context for the current request hop.
 */
export function resolveIncomingTraceContext(headers: Headers): TraceContext {
  const incoming = parseTraceParent(headers.get('traceparent'));
  const traceId = incoming?.traceId ?? generateTraceId();
  const parentSpanId = incoming?.spanId ?? '';
  const spanId = generateSpanId();
  const sampled = incoming?.sampled ?? true;
  const traceFlags = sampled ? '01' : '00';
  const requestId =
    sanitizeRequestId(headers.get('x-request-id')) ??
    sanitizeRequestId(headers.get('x-correlation-id')) ??
    `req_${spanId}`;

  return {
    traceId,
    parentSpanId,
    spanId,
    traceFlags,
    sampled,
    traceparent: buildTraceParent(traceId, spanId, sampled),
    requestId,
    fromIncoming: Boolean(incoming),
  };
}

/**
 * Formats an epoch millisecond timestamp as Unix nanoseconds string for OTLP JSON.
 */
export function msToUnixNano(epochMs: number): string {
  return `${BigInt(Math.max(0, Math.round(epochMs))) * 1_000_000n}`;
}
