import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOtlpTracePayload,
  getTelemetrySnapshot,
  parseOtlpHeaders,
  recordRequestMetric,
  renderPrometheusMetrics,
  resetTelemetryForTests,
  withSpan,
} from '../observability/exporter';
import {
  buildTraceParent,
  parseTraceParent,
  resolveIncomingTraceContext,
  sanitizeRequestId,
} from '../observability/trace-context';
import {
  checkRateLimit,
  extractClientKey,
  resetRateLimitStoreForTests,
  resolveEffectiveLimit,
  resolveRateLimitBucket,
} from '../security/rate-limit';

test('parseTraceParent validates W3C format and rejects malformed or all-zero IDs', () => {
  const valid = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
  const parsed = parseTraceParent(valid);
  assert.ok(parsed);
  assert.equal(parsed.traceId, '4bf92f3577b34da6a3ce929d0e0e4736');
  assert.equal(parsed.spanId, '00f067aa0ba902b7');
  assert.equal(parsed.sampled, true);

  assert.equal(parseTraceParent('00-00000000000000000000000000000000-00f067aa0ba902b7-01'), null);
  assert.equal(parseTraceParent('00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01'), null);
  assert.equal(parseTraceParent('invalid-header'), null);
});

test('resolveIncomingTraceContext preserves incoming traceId and mints child spanId', () => {
  const parentTrace = '4bf92f3577b34da6a3ce929d0e0e4736';
  const parentSpan = '00f067aa0ba902b7';
  const headers = new Headers({
    traceparent: buildTraceParent(parentTrace, parentSpan, true),
    'x-request-id': 'req_abc.123',
  });
  const ctx = resolveIncomingTraceContext(headers);
  assert.equal(ctx.fromIncoming, true);
  assert.equal(ctx.traceId, parentTrace);
  assert.equal(ctx.parentSpanId, parentSpan);
  assert.notEqual(ctx.spanId, parentSpan);
  assert.equal(ctx.requestId, 'req_abc.123');
  assert.equal(sanitizeRequestId('bad<script>id'), 'badscriptid');
});

test('buildOtlpTracePayload produces standards-compliant OTLP/HTTP JSON resourceSpans', () => {
  const payload = buildOtlpTracePayload(
    [
      {
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        spanId: '00f067aa0ba902b7',
        name: 'GET /api/v1/health',
        kind: 'SERVER',
        startTimeMs: 1_700_000_000_000,
        endTimeMs: 1_700_000_000_025,
        status: 'OK',
        attributes: { 'http.status_code': 200, 'http.ok': true },
      },
    ],
    {
      serviceName: 'meridian-dataops-control-plane',
      serviceVersion: '0.1.0',
      environment: 'production',
    },
  );
  const resourceSpans = payload.resourceSpans[0];
  assert.ok(resourceSpans);
  const span = resourceSpans.scopeSpans[0]?.spans[0];
  assert.ok(span);
  assert.equal(span.traceId, '4bf92f3577b34da6a3ce929d0e0e4736');
  assert.equal(span.startTimeUnixNano, '1700000000000000000');
  assert.equal(span.endTimeUnixNano, '1700000000025000000');
  assert.deepEqual(parseOtlpHeaders('x-api-key=abc%3D123,authorization=Bearer%20tok'), {
    'x-api-key': 'abc=123',
    authorization: 'Bearer tok',
  });
});

test('withSpan records OK/ERROR spans and renderPrometheusMetrics exports counters', async () => {
  resetTelemetryForTests();
  const result = await withSpan('test.op', { attributes: { tenantId: 1 } }, async () => 42);
  assert.equal(result, 42);
  await assert.rejects(() =>
    withSpan('test.fail', {}, async () => {
      throw new Error('boom');
    }),
  );

  recordRequestMetric('GET /api/v1/health', 200, 12);
  recordRequestMetric('POST /api/v1/airflow/sync', 429, 3);
  const snap = getTelemetrySnapshot();
  assert.equal(snap.pendingSpans, 2);
  assert.equal(snap.totalRequests, 2);
  assert.equal(snap.totalRateLimited, 1);

  const prom = renderPrometheusMetrics();
  assert.ok(prom.includes('meridian_http_requests_total'));
  assert.ok(prom.includes('meridian_http_rate_limited_total'));
  assert.ok(prom.includes('meridian_otel_spans_pending'));
});

test('rate limiter routes /api/v1/metrics, sanitizes client keys, and respects multiplier bounds', () => {
  resetRateLimitStoreForTests();
  assert.equal(resolveRateLimitBucket('/api/v1/metrics', 'GET'), 'metrics');
  assert.equal(resolveEffectiveLimit('metrics', '2'), 120);
  assert.equal(resolveEffectiveLimit('metrics', '-5'), 60);
  assert.equal(resolveEffectiveLimit('metrics', '999'), 60);

  const spoofedReq = new Request('http://127.0.0.1/api/v1/health', {
    headers: { 'x-forwarded-for': 'bad value!<script>, 10.0.0.1' },
  });
  assert.equal(extractClientKey(spoofedReq), 'local');

  const res = checkRateLimit('203.0.113.55', 'metrics', 1_700_000_000_000, 2);
  assert.equal(res.allowed, true);
  assert.equal(res.limit, 2);
  checkRateLimit('203.0.113.55', 'metrics', 1_700_000_000_010, 2);
  const blocked = checkRateLimit('203.0.113.55', 'metrics', 1_700_000_000_020, 2);
  assert.equal(blocked.allowed, false);
});
