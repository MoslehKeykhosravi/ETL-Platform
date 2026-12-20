import { generateSpanId, generateTraceId, msToUnixNano } from './trace-context';

/**
 * Standards-compliant OpenTelemetry OTLP/HTTP JSON telemetry & bounded
 * Prometheus-format metrics recorder for the Next.js Node.js Control Plane.
 *
 * Zero external runtime dependencies are required; when
 * `OTEL_EXPORTER_OTLP_ENDPOINT` (or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`) is
 * configured, spans are batched and exported to `<endpoint>/v1/traces` using
 * the official OTLP/HTTP JSON schema.
 */

export type SpanAttributeValue = string | number | boolean;

export interface OtelSpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: 'INTERNAL' | 'SERVER' | 'CLIENT' | 'PRODUCER' | 'CONSUMER';
  startTimeMs: number;
  endTimeMs: number;
  status: 'OK' | 'ERROR' | 'UNSET';
  statusMessage?: string;
  attributes: Record<string, SpanAttributeValue>;
}

const MAX_PENDING_SPANS = 256;
const MAX_ROUTE_METRICS = 200;
const EXPORT_TIMEOUT_MS = 3_000;

const SPAN_KIND_CODE: Record<OtelSpanRecord['kind'], number> = {
  INTERNAL: 1,
  SERVER: 2,
  CLIENT: 3,
  PRODUCER: 4,
  CONSUMER: 5,
};

const STATUS_CODE: Record<OtelSpanRecord['status'], number> = {
  UNSET: 0,
  OK: 1,
  ERROR: 2,
};

interface RouteMetricBucket {
  requests: number;
  errors: number;
  rateLimited: number;
  durationMsSum: number;
}

interface TelemetryState {
  initialized: boolean;
  bootTimestamp: string;
  serviceName: string;
  serviceVersion: string;
  environment: string;
  pendingSpans: OtelSpanRecord[];
  exportedSpans: number;
  droppedSpans: number;
  exportFailures: number;
  totalRequests: number;
  totalErrors: number;
  totalRateLimited: number;
  routeMetrics: Map<string, RouteMetricBucket>;
}

const globalForTelemetry = globalThis as typeof globalThis & {
  __meridianOtelState?: TelemetryState;
};

function getState(): TelemetryState {
  if (!globalForTelemetry.__meridianOtelState) {
    globalForTelemetry.__meridianOtelState = {
      initialized: false,
      bootTimestamp: new Date().toISOString(),
      serviceName: process.env.OTEL_SERVICE_NAME?.trim() || 'meridian-dataops-control-plane',
      serviceVersion: process.env.npm_package_version?.trim() || '0.1.0',
      environment: process.env.NODE_ENV || 'development',
      pendingSpans: [],
      exportedSpans: 0,
      droppedSpans: 0,
      exportFailures: 0,
      totalRequests: 0,
      totalErrors: 0,
      totalRateLimited: 0,
      routeMetrics: new Map(),
    };
  }
  return globalForTelemetry.__meridianOtelState;
}

export function resolveOtlpTracesEndpoint(): string | null {
  const direct = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim();
  if (direct) return direct;
  const base = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!base) return null;
  return `${base.replace(/\/+$/, '')}/v1/traces`;
}

export function parseOtlpHeaders(raw: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!raw) return headers;
  for (const part of raw.split(',')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key && val) {
      headers[key] = decodeURIComponent(val);
    }
  }
  return headers;
}

function encodeAttributeValue(value: SpanAttributeValue) {
  if (typeof value === 'boolean') return { boolValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  }
  return { stringValue: value.slice(0, 512) };
}

export function buildOtlpTracePayload(
  spans: OtelSpanRecord[],
  resource: { serviceName: string; serviceVersion: string; environment: string },
) {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: resource.serviceName } },
            { key: 'service.version', value: { stringValue: resource.serviceVersion } },
            { key: 'deployment.environment', value: { stringValue: resource.environment } },
          ],
        },
        scopeSpans: [
          {
            scope: { name: 'meridian.nextjs.otel', version: '1.0.0' },
            spans: spans.map((span) => ({
              traceId: span.traceId,
              spanId: span.spanId,
              ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
              name: span.name,
              kind: SPAN_KIND_CODE[span.kind],
              startTimeUnixNano: msToUnixNano(span.startTimeMs),
              endTimeUnixNano: msToUnixNano(Math.max(span.startTimeMs, span.endTimeMs)),
              attributes: Object.entries(span.attributes).map(([key, value]) => ({
                key,
                value: encodeAttributeValue(value),
              })),
              status: {
                code: STATUS_CODE[span.status],
                ...(span.statusMessage ? { message: span.statusMessage.slice(0, 256) } : {}),
              },
            })),
          },
        ],
      },
    ],
  };
}

export function initializeTelemetry(): void {
  const state = getState();
  if (state.initialized) return;
  state.initialized = true;
  state.serviceName = process.env.OTEL_SERVICE_NAME?.trim() || state.serviceName;
  const endpoint = resolveOtlpTracesEndpoint();
  recordStructuredLog('info', 'otel.initialized', {
    serviceName: state.serviceName,
    otlpConfigured: Boolean(endpoint),
  });
}

const REDACTED_LOG_KEYS = /(secret|token|password|authorization|cookie|api[-_]?key|pat)/i;

export function recordStructuredLog(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const safeFields: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(fields)) {
    safeFields[key] = REDACTED_LOG_KEYS.test(key) ? '[REDACTED]' : val;
  }
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service: getState().serviceName,
    event,
    ...safeFields,
  });
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export function recordSpan(span: OtelSpanRecord): void {
  const state = getState();
  if (state.pendingSpans.length >= MAX_PENDING_SPANS) {
    state.pendingSpans.shift();
    state.droppedSpans += 1;
  }
  state.pendingSpans.push(span);

  if (resolveOtlpTracesEndpoint() && state.pendingSpans.length >= 16) {
    void flushSpansOtlp();
  }
}

export async function flushSpansOtlp(): Promise<{ sent: number; ok: boolean }> {
  const endpoint = resolveOtlpTracesEndpoint();
  const state = getState();
  if (!endpoint || state.pendingSpans.length === 0) {
    return { sent: 0, ok: true };
  }

  const batch = state.pendingSpans.splice(0, state.pendingSpans.length);
  const payload = buildOtlpTracePayload(batch, {
    serviceName: state.serviceName,
    serviceVersion: state.serviceVersion,
    environment: state.environment,
  });

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), EXPORT_TIMEOUT_MS);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...parseOtlpHeaders(process.env.OTEL_EXPORTER_OTLP_HEADERS),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!response.ok) {
        state.exportFailures += 1;
        return { sent: 0, ok: false };
      }
      state.exportedSpans += batch.length;
      return { sent: batch.length, ok: true };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    state.exportFailures += 1;
    return { sent: 0, ok: false };
  }
}

export function recordRequestMetric(
  routeKey: string,
  statusCode: number,
  durationMs: number,
): void {
  const state = getState();
  const safeKey = routeKey.replace(/[^a-zA-Z0-9_/:.-]/g, '').slice(0, 96) || 'unknown';
  state.totalRequests += 1;
  if (statusCode === 429) state.totalRateLimited += 1;
  if (statusCode >= 500) state.totalErrors += 1;

  let bucket = state.routeMetrics.get(safeKey);
  if (!bucket) {
    if (state.routeMetrics.size >= MAX_ROUTE_METRICS) {
      const oldest = state.routeMetrics.keys().next().value;
      if (oldest !== undefined) state.routeMetrics.delete(oldest);
    }
    bucket = { requests: 0, errors: 0, rateLimited: 0, durationMsSum: 0 };
    state.routeMetrics.set(safeKey, bucket);
  }
  bucket.requests += 1;
  if (statusCode >= 500) bucket.errors += 1;
  if (statusCode === 429) bucket.rateLimited += 1;
  bucket.durationMsSum += Math.max(0, durationMs);
}

export function recordUnhandledError(
  error: unknown,
  context: { path: string; method: string; routerKind?: string; traceId?: string },
): void {
  const message = error instanceof Error ? error.message : 'Unknown unhandled error';
  recordRequestMetric(`${context.method} ${context.path}`, 500, 0);
  recordSpan({
    traceId: context.traceId ?? generateTraceId(),
    spanId: generateSpanId(),
    name: `error ${context.method} ${context.path}`,
    kind: 'SERVER',
    startTimeMs: Date.now(),
    endTimeMs: Date.now(),
    status: 'ERROR',
    statusMessage: message.slice(0, 200),
    attributes: {
      'http.method': context.method,
      'url.path': context.path,
      'next.router_kind': context.routerKind ?? 'unknown',
    },
  });
  recordStructuredLog('error', 'next.request_error', {
    method: context.method,
    path: context.path,
    routerKind: context.routerKind ?? 'unknown',
    error: message.slice(0, 240),
  });
}

export async function withSpan<T>(
  name: string,
  options: {
    kind?: OtelSpanRecord['kind'];
    traceId?: string;
    parentSpanId?: string;
    attributes?: Record<string, SpanAttributeValue>;
  },
  fn: (span: { traceId: string; spanId: string }) => Promise<T>,
): Promise<T> {
  const traceId = options.traceId ?? generateTraceId();
  const spanId = generateSpanId();
  const startTimeMs = Date.now();
  try {
    const result = await fn({ traceId, spanId });
    recordSpan({
      traceId,
      spanId,
      parentSpanId: options.parentSpanId,
      name,
      kind: options.kind ?? 'INTERNAL',
      startTimeMs,
      endTimeMs: Date.now(),
      status: 'OK',
      attributes: options.attributes ?? {},
    });
    return result;
  } catch (err) {
    recordSpan({
      traceId,
      spanId,
      parentSpanId: options.parentSpanId,
      name,
      kind: options.kind ?? 'INTERNAL',
      startTimeMs,
      endTimeMs: Date.now(),
      status: 'ERROR',
      statusMessage: err instanceof Error ? err.message : 'Span execution failed',
      attributes: options.attributes ?? {},
    });
    throw err;
  }
}

export function getTelemetrySnapshot() {
  const state = getState();
  return {
    initialized: state.initialized,
    bootTimestamp: state.bootTimestamp,
    serviceName: state.serviceName,
    otlpConfigured: Boolean(resolveOtlpTracesEndpoint()),
    pendingSpans: state.pendingSpans.length,
    exportedSpans: state.exportedSpans,
    droppedSpans: state.droppedSpans,
    exportFailures: state.exportFailures,
    totalRequests: state.totalRequests,
    totalErrors: state.totalErrors,
    totalRateLimited: state.totalRateLimited,
  };
}

function escapePromLabel(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
}

export function renderPrometheusMetrics(): string {
  const state = getState();
  const lines: string[] = [
    '# HELP meridian_http_requests_total Total recorded HTTP requests in the Next.js Control Plane.',
    '# TYPE meridian_http_requests_total counter',
    `meridian_http_requests_total{service="${escapePromLabel(state.serviceName)}"} ${state.totalRequests}`,
    '# HELP meridian_http_errors_total Total recorded HTTP 5xx errors.',
    '# TYPE meridian_http_errors_total counter',
    `meridian_http_errors_total{service="${escapePromLabel(state.serviceName)}"} ${state.totalErrors}`,
    '# HELP meridian_http_rate_limited_total Total HTTP 429 rate-limited responses.',
    '# TYPE meridian_http_rate_limited_total counter',
    `meridian_http_rate_limited_total{service="${escapePromLabel(state.serviceName)}"} ${state.totalRateLimited}`,
    '# HELP meridian_otel_spans_pending Buffered OpenTelemetry spans awaiting export.',
    '# TYPE meridian_otel_spans_pending gauge',
    `meridian_otel_spans_pending{service="${escapePromLabel(state.serviceName)}"} ${state.pendingSpans.length}`,
    '# HELP meridian_otel_spans_exported_total Successfully exported OpenTelemetry spans.',
    '# TYPE meridian_otel_spans_exported_total counter',
    `meridian_otel_spans_exported_total{service="${escapePromLabel(state.serviceName)}"} ${state.exportedSpans}`,
    '# HELP meridian_otel_spans_dropped_total Dropped OpenTelemetry spans due to bounded buffer cap.',
    '# TYPE meridian_otel_spans_dropped_total counter',
    `meridian_otel_spans_dropped_total{service="${escapePromLabel(state.serviceName)}"} ${state.droppedSpans}`,
    '# HELP meridian_otel_export_failures_total Failed OTLP/HTTP export attempts.',
    '# TYPE meridian_otel_export_failures_total counter',
    `meridian_otel_export_failures_total{service="${escapePromLabel(state.serviceName)}"} ${state.exportFailures}`,
  ];

  if (state.routeMetrics.size > 0) {
    lines.push(
      '# HELP meridian_route_requests_total Requests by route bucket.',
      '# TYPE meridian_route_requests_total counter',
    );
    for (const [route, bucket] of state.routeMetrics) {
      const label = escapePromLabel(route);
      lines.push(`meridian_route_requests_total{route="${label}"} ${bucket.requests}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

export function resetTelemetryForTests(): void {
  delete globalForTelemetry.__meridianOtelState;
}
