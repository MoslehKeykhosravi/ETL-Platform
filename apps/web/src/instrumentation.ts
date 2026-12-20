/**
 * Next.js 15 Instrumentation hook for OpenTelemetry startup and error capture.
 * Runs only in the Node.js runtime (`NEXT_RUNTIME === 'nodejs'`).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { initializeTelemetry } = await import('@/server/observability/exporter');
    initializeTelemetry();
  }
}

export async function onRequestError(
  err: unknown,
  request: { path?: string; method?: string },
  context: { routerKind?: string; routePath?: string },
) {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { recordUnhandledError } = await import('@/server/observability/exporter');
    recordUnhandledError(err, {
      path: context.routePath || request.path || 'unknown',
      method: request.method || 'GET',
      routerKind: context.routerKind,
    });
  }
}
