import { buildHealthReport } from '@/server/infrastructure/health';
import { getTelemetrySnapshot } from '@/server/observability/exporter';
import { RATE_LIMIT_POLICIES } from '@/server/security/rate-limit';
import { KpiCard, PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';

export const dynamic = 'force-dynamic';

export default function InfrastructurePage() {
  const health = buildHealthReport();
  const otel = getTelemetrySnapshot();
  const policies = Object.entries(RATE_LIMIT_POLICIES);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration · Phase 7"
        title="Infrastructure, Observability &amp; Data Plane"
        description="Live server-side readiness for PostgreSQL, Python ETL Data Plane, ClickHouse, Apache Airflow, Redis, Parquet storage, OpenTelemetry tracing, and HTTP rate-limit controls."
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="OpenTelemetry Spans"
          value={otel.exportedSpans}
          hint={`${otel.pendingSpans} buffered · ${otel.exportFailures} failed`}
        />
        <KpiCard
          label="Rate-Limit Buckets"
          value={health.securityReadiness.rateLimitBucketCount}
          hint="Bounded sliding-window policies"
        />
        <KpiCard
          label="HSTS &amp; Security Headers"
          value={health.securityReadiness.hstsEnabled ? 'Enabled' : 'Disabled'}
          hint="CSP, COOP, CORP, DENY, nosniff"
        />
        <KpiCard
          label="OTLP Collector"
          value={health.observabilityReadiness.otelConfigured ? 'Configured' : 'Local'}
          hint={health.observabilityReadiness.metricsEndpoint}
        />
      </div>

      <Panel
        title="Connected Services &amp; Environment Keys"
        description={`Runtime: ${health.runtime} · Next.js ${health.frameworkVersion} · Phase ${health.migrationPhase} · Service: ${health.observabilityReadiness.serviceName}`}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-start text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
              <tr>
                <th className="px-5 py-3 text-start">Component</th>
                <th className="px-5 py-3 text-start">Plane</th>
                <th className="px-5 py-3 text-start">Status</th>
                <th className="px-5 py-3 text-start">Env Keys</th>
                <th className="px-5 py-3 text-start">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {health.infrastructure.map((item) => (
                <tr key={item.id}>
                  <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                    {item.name}
                  </td>
                  <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                    {item.plane}
                  </td>
                  <td className="px-5 py-3">
                    <StatusLabel status={item.status} />
                  </td>
                  <td className="px-5 py-3 font-mono text-[11px] text-slate-500">
                    {item.configuredVia}
                  </td>
                  <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                    {item.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title="API Rate-Limit Policies"
          description="Applied in Edge middleware with W3C traceparent and X-Request-Id propagation."
        >
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-2.5 text-start">Bucket</th>
                  <th className="px-5 py-2.5 text-end">Limit</th>
                  <th className="px-5 py-2.5 text-end">Window</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {policies.map(([bucket, policy]) => (
                  <tr key={bucket}>
                    <td className="px-5 py-2.5 font-mono text-xs text-slate-800 dark:text-slate-200">
                      {bucket}
                    </td>
                    <td className="px-5 py-2.5 text-end font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {policy.limit} req
                    </td>
                    <td className="px-5 py-2.5 text-end font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      {Math.round(policy.windowMs / 1000)}s
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel
          title="Delivery &amp; Telemetry Assets"
          description="Committed production artifacts validated by GitHub Actions CI."
        >
          <ul className="divide-y divide-slate-200 text-xs dark:divide-slate-800">
            <li className="flex items-center justify-between gap-4 px-5 py-3">
              <span className="font-mono text-slate-800 dark:text-slate-200">docker-compose.yml</span>
              <span className="text-slate-500 dark:text-slate-400">6 services + OTel Collector</span>
            </li>
            <li className="flex items-center justify-between gap-4 px-5 py-3">
              <span className="font-mono text-slate-800 dark:text-slate-200">infra/otel/otel-collector-config.yaml</span>
              <span className="text-slate-500 dark:text-slate-400">OTLP 4317/4318 · Prom 8889</span>
            </li>
            <li className="flex items-center justify-between gap-4 px-5 py-3">
              <span className="font-mono text-slate-800 dark:text-slate-200">.github/workflows/ci.yml</span>
              <span className="text-slate-500 dark:text-slate-400">Tests, Compose, OTel &amp; Docker</span>
            </li>
            <li className="flex items-center justify-between gap-4 px-5 py-3">
              <span className="font-mono text-slate-800 dark:text-slate-200">GET /api/v1/metrics</span>
              <span className="text-slate-500 dark:text-slate-400">Protected Prometheus scrape</span>
            </li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}
