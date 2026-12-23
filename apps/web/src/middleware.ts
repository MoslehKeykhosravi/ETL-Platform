import { NextResponse, type NextRequest } from 'next/server';
import { resolveIncomingTraceContext } from '@/server/observability/trace-context';
import {
  checkRateLimitAsync,
  extractClientKey,
  resolveRateLimitBucket,
} from '@/server/security/rate-limit';

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!pathname.startsWith('/api/v1/')) {
    return NextResponse.next();
  }

  const trace = resolveIncomingTraceContext(request.headers);
  const bucket = resolveRateLimitBucket(pathname, request.method);
  const clientKey = extractClientKey(request);
  const result = await checkRateLimitAsync(clientKey, bucket);

  if (!result.allowed) {
    console.warn(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'warn',
        event: 'api.rate_limited',
        bucket,
        mode: result.backend ?? 'memory_local',
        method: request.method,
        path: pathname,
        traceId: trace.traceId,
        requestId: trace.requestId,
        retryAfterSeconds: result.retryAfterSeconds,
      }),
    );
    return NextResponse.json(
      { error: 'Too many requests. Please slow down and try again shortly.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(result.retryAfterSeconds),
          'X-RateLimit-Limit': String(result.limit),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(Math.ceil(result.resetAt / 1000)),
          'X-RateLimit-Bucket': bucket,
          'X-RateLimit-Mode': result.backend ?? 'memory_local',
          'X-Request-Id': trace.requestId,
          traceparent: trace.traceparent,
        },
      },
    );
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('traceparent', trace.traceparent);
  requestHeaders.set('x-request-id', trace.requestId);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set('X-RateLimit-Limit', String(result.limit));
  response.headers.set('X-RateLimit-Remaining', String(result.remaining));
  response.headers.set('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));
  response.headers.set('X-RateLimit-Bucket', bucket);
  response.headers.set('X-RateLimit-Mode', result.backend ?? 'memory_local');
  response.headers.set('X-Request-Id', trace.requestId);
  response.headers.set('traceparent', trace.traceparent);
  return response;
}

export const config = {
  matcher: ['/api/v1/:path*'],
};
