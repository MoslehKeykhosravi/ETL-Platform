import { NextResponse } from 'next/server';
import { renderPrometheusMetrics } from '@/server/observability/exporter';
import { assertPermission, requireWorkerOrActor } from '@/server/security/auth-service';
import { handleRouteError } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Protected Prometheus-compatible metrics endpoint for OpenTelemetry Collector /
 * Prometheus scraping. Requires either `ETL_WORKER_API_TOKEN` bearer auth or
 * a signed-in user with `monitoring:read` permission (fails closed unauthenticated).
 */
export async function GET(request: Request) {
  try {
    const auth = await requireWorkerOrActor(request);
    if (auth.mode === 'user' && auth.actor) {
      assertPermission(auth.actor, 'monitoring:read');
    }
    const body = renderPrometheusMetrics();
    return new NextResponse(body, {
      status: 200,
      headers: {
        'content-type': 'text/plain; version=0.0.4; charset=utf-8',
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
