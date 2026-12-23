import { getEnvReadiness } from '@/shared/lib/env';
import { validateEncryptionKeyReadiness } from '@/server/security/credential-envelope';
import { getRateLimitDiagnostics } from '@/server/security/rate-limit';
import type { HealthReport, ServiceHealthItem } from '@/shared/types/api';

/**
 * Builds a non-sensitive Control Plane health & integration readiness report.
 * Mirrors the contract of the legacy Express `/api/v1/health` endpoint while
 * explicitly identifying the Next.js App Router runtime and Phase 1B state.
 */
export function buildHealthReport(): HealthReport {
  const env = getEnvReadiness();
  const keyReadiness = validateEncryptionKeyReadiness();
  const rlDiagnostics = getRateLimitDiagnostics();

  const rlDegraded =
    rlDiagnostics.activeMode === 'redis_degraded_local_fallback' ||
    rlDiagnostics.activeMode === 'redis_degraded_fail_closed' ||
    rlDiagnostics.activeMode === 'redis_configured_unattached';

  const infrastructure: ServiceHealthItem[] = [
    {
      id: 'api',
      name: 'Control Plane API',
      plane: 'Control Plane',
      status: 'connected',
      detail: 'Next.js 15 App Router Route Handlers operational (93 /api/v1/* route files, 92 protected, rate-limited, traced).',
      configuredVia: 'runtime',
    },
    {
      id: 'postgres',
      name: 'PostgreSQL Operational DB',
      plane: 'Control Plane',
      status: env.postgresConfigured ? 'connected' : 'not_configured',
      detail: env.postgresConfigured
        ? 'Cloud SQL for PostgreSQL credentials present (lazy Drizzle pool ready).'
        : 'SQL_HOST / SQL_USER / SQL_PASSWORD / SQL_DB_NAME missing.',
      configuredVia: 'SQL_HOST, SQL_USER, SQL_PASSWORD, SQL_DB_NAME',
    },
    {
      id: 'worker',
      name: 'Python ETL Data Plane',
      plane: 'Data Plane',
      status: env.workerConfigured ? 'connected' : 'not_configured',
      detail: env.workerConfigured
        ? `External FastAPI worker URL configured via ${env.workerEnvVar}.`
        : 'ETL_WORKER_API_URL (alias: ETL_WORKER_URL) not set; Python /etl_engine runs independently.',
      configuredVia: 'ETL_WORKER_API_URL (alias: ETL_WORKER_URL)',
    },
    {
      id: 'clickhouse',
      name: 'ClickHouse Analytical Warehouse',
      plane: 'Storage',
      status: env.clickhouseConfigured ? 'connected' : 'not_configured',
      detail: env.clickhouseConfigured
        ? 'ClickHouse endpoint configured.'
        : 'CLICKHOUSE_HOST / CLICKHOUSE_URL not configured.',
      configuredVia: 'CLICKHOUSE_HOST, CLICKHOUSE_URL',
    },
    {
      id: 'airflow',
      name: 'Apache Airflow Orchestrator',
      plane: 'Orchestration',
      status: env.airflowConfigured ? 'connected' : 'not_configured',
      detail: env.airflowConfigured
        ? `Airflow REST API base URL configured via ${env.airflowEnvVar}.`
        : 'AIRFLOW_API_URL (alias: AIRFLOW_BASE_URL) not configured.',
      configuredVia: 'AIRFLOW_API_URL (alias: AIRFLOW_BASE_URL)',
    },
    {
      id: 'redis',
      name: 'Redis Coordination / Queue',
      plane: 'Orchestration',
      status: rlDegraded
        ? 'degraded'
        : env.redisConfigured
          ? 'connected'
          : 'not_configured',
      detail: rlDegraded
        ? `Distributed rate limiter active mode: ${rlDiagnostics.activeMode}.`
        : env.redisConfigured
          ? `Redis configured (rate limiter mode: ${rlDiagnostics.activeMode}).`
          : 'REDIS_URL / REDIS_HOST not configured.',
      configuredVia: 'REDIS_URL, REDIS_HOST',
    },
    {
      id: 'parquet',
      name: 'Parquet Landing Storage',
      plane: 'Storage',
      status: env.parquetConfigured ? 'connected' : 'not_configured',
      detail: env.parquetConfigured
        ? 'Tenant-isolated landing path configured.'
        : 'Managed by Python Data Plane worker (PARQUET_STORAGE_ROOT).',
      configuredVia: 'PARQUET_STORAGE_ROOT',
    },
    {
      id: 'otel',
      name: 'OpenTelemetry Collector',
      plane: 'Observability',
      status: env.otelConfigured ? 'connected' : 'not_configured',
      detail: env.otelConfigured
        ? 'OTLP/HTTP trace export endpoint configured with W3C traceparent propagation.'
        : 'W3C traceparent & /api/v1/metrics active; set OTEL_EXPORTER_OTLP_ENDPOINT to push spans to Collector.',
      configuredVia: 'OTEL_EXPORTER_OTLP_ENDPOINT',
    },
  ];

  return {
    service: 'meridian-dataops-control-plane',
    runtime: 'nextjs-app-router',
    frameworkVersion: '15.5.31',
    migrationPhase: '7',
    status: rlDegraded ? 'degraded' : 'ok',
    timestamp: new Date().toISOString(),
    postgresConfigured: env.postgresConfigured,
    infrastructure,
    securityReadiness: {
      secretEncryptionKeyConfigured: keyReadiness.secretEncryptionKeyConfigured,
      workerApiTokenConfigured: env.workerApiTokenConfigured,
      firebaseAdminConfigured: env.firebaseAdminConfigured,
      hstsEnabled: env.hstsEnabled,
      rateLimitBucketCount: 6,
      rateLimitBackend: rlDiagnostics.configuredBackend,
      rateLimitMode: rlDiagnostics.activeMode,
      trustProxyHeaders: rlDiagnostics.trustProxyHeaders,
      credentialEnvelopeKeyConfigured: keyReadiness.credentialEnvelopeKeyConfigured,
      credentialEnvelopeKeyIndependent: keyReadiness.credentialEnvelopeKeyIndependent,
    },
    observabilityReadiness: {
      otelConfigured: env.otelConfigured,
      serviceName: env.otelServiceName,
      tracingEnabled: true,
      metricsEndpoint: '/api/v1/metrics',
    },
  };
}

/**
 * Live readiness probe used by `GET /api/v1/health`.
 * Performs a lightweight `SELECT 1` ping against PostgreSQL when configured,
 * returning HTTP 503 when the operational database is unreachable.
 */
export async function buildLiveHealthReport(): Promise<{
  report: HealthReport;
  httpStatus: number;
}> {
  const report = buildHealthReport();
  if (!report.postgresConfigured) {
    return { report, httpStatus: 200 };
  }

  let dbHealthy = false;
  let dbDetail = 'PostgreSQL connectivity check passed.';
  try {
    const { getAppPool } = await import('@/server/database');
    const pool = getAppPool();
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error('PostgreSQL health probe timed out')), 2000).unref?.();
      }),
    ]);
    dbHealthy = true;
  } catch (err) {
    dbHealthy = false;
    dbDetail = `PostgreSQL unreachable: ${err instanceof Error ? err.message : 'connection_error'}`;
  }

  const pgItem = report.infrastructure.find((item) => item.id === 'postgres');
  if (pgItem) {
    pgItem.status = dbHealthy ? 'connected' : 'degraded';
    pgItem.detail = dbDetail;
  }

  let redisHealthy = true;
  if (report.securityReadiness.rateLimitBackend === 'redis') {
    const { probeNodeRedisHealth } = await import('@/server/security/rate-limit-node');
    const redisProbe = await probeNodeRedisHealth();
    redisHealthy = redisProbe.reachable;
    report.securityReadiness.rateLimitMode = redisProbe.mode as typeof report.securityReadiness.rateLimitMode;
    const redisItem = report.infrastructure.find((item) => item.id === 'redis');
    if (redisItem) {
      redisItem.status = redisProbe.reachable ? 'connected' : 'degraded';
      redisItem.detail = redisProbe.detail;
    }
  }

  if (!dbHealthy) {
    report.status = 'degraded';
    return { report, httpStatus: 503 };
  }

  if (!redisHealthy) {
    report.status = 'degraded';
  } else if (report.securityReadiness.rateLimitMode === 'redis_distributed') {
    report.status = 'ok';
  }

  return { report, httpStatus: 200 };
}
