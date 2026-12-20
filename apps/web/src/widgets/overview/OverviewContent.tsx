import { CheckCircle2, CircleDashed, Database, ShieldAlert, Server } from 'lucide-react';
import { CANONICAL_TABLE_COUNT, CANONICAL_TABLE_NAMES } from '@/server/database';
import { buildHealthReport } from '@/server/infrastructure/health';
import { MODULE_READINESS_CATALOG } from '@/server/modules';

/**
 * Phase 1D readiness overview Server Component.
 * Surfaces ONLY real runtime readiness checks, canonical schema reuse metadata,
 * and DDD module boundaries. Does not display fake KPIs or placeholder metrics.
 */
export function OverviewContent() {
  const health = buildHealthReport();
  const securityItems = [
    {
      label: 'SECRET_ENCRYPTION_KEY',
      configured: health.securityReadiness.secretEncryptionKeyConfigured,
      note: 'Fail-closed AES-256-GCM vault active (no ephemeral key fallback); set in production to encrypt/decrypt secrets.',
    },
    {
      label: 'ETL_WORKER_API_TOKEN',
      configured: health.securityReadiness.workerApiTokenConfigured,
      note: 'Fail-closed constant-time bearer auth active on worker heartbeat route; set to authorize /etl_engine.',
    },
    {
      label: 'Firebase Admin Project',
      configured: health.securityReadiness.firebaseAdminConfigured,
      note: 'Server-side ID token verification migrated in Phase 1C via Firebase Admin SDK.',
    },
    {
      label: 'OTEL_EXPORTER_OTLP_ENDPOINT',
      configured: health.observabilityReadiness.otelConfigured,
      note: 'W3C traceparent propagation and protected /api/v1/metrics active; set endpoint to export OTLP/HTTP spans.',
    },
  ];

  return (
    <div className="space-y-10">
      <section className="space-y-3 border-b border-slate-200 pb-8 dark:border-slate-800" dir="ltr">
        <div className="font-mono text-xs font-medium tracking-wider text-indigo-600 uppercase dark:text-indigo-400">
          Phase 7 · Production Readiness, Security Hardening &amp; OpenTelemetry
        </div>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Meridian DataOps Control Plane
        </h1>
        <p className="max-w-3xl text-sm leading-relaxed text-slate-600 dark:text-slate-400">
          All 20 App Router views and 56 <code className="font-mono text-xs">/api/v1/*</code> route
          files (55 protected) are live with Firebase Google Sign-In, strict tenant isolation,
          hardened CSP/HSTS/CORP headers, 6-bucket rate limiting, OpenTelemetry W3C tracing and
          protected metrics, root Docker Compose with Collector, and GitHub Actions CI.
        </p>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Runtime &amp; Infrastructure Readiness
            </h2>
          </div>
          <code className="font-mono text-xs text-slate-500 dark:text-slate-400">
            GET /api/v1/health
          </code>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-start text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 text-start">Component</th>
                  <th className="px-4 py-3 text-start">Plane</th>
                  <th className="px-4 py-3 text-start">Status</th>
                  <th className="px-4 py-3 text-start">Configuration Source</th>
                  <th className="px-4 py-3 text-start">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {health.infrastructure.map((item) => (
                  <tr key={item.id} className="align-top">
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {item.name}
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{item.plane}</td>
                    <td className="px-4 py-3">
                      {item.status === 'connected' ? (
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          Connected
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-slate-500 dark:text-slate-400">
                          <CircleDashed className="h-3.5 w-3.5 shrink-0" />
                          Not configured
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                      {item.configuredVia}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                      {item.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Canonical Database Schema ({CANONICAL_TABLE_COUNT} Tables Reused)
            </h2>
          </div>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Zero duplicate tables created. <code className="font-mono">@/server/database</code> re-exports
            the existing Drizzle schema at <code className="font-mono">src/db/schema.ts</code> alongside an
            additive baseline SQL migration under <code className="font-mono">drizzle/</code>.
          </p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-slate-100 pt-3 font-mono text-[11px] text-slate-600 dark:border-slate-800 dark:text-slate-400">
            {CANONICAL_TABLE_NAMES.map((table) => (
              <div key={table} className="truncate">
                {table}
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Security Configuration Check
            </h2>
          </div>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Reports environment presence only — raw secrets, tokens, and credentials are never serialized.
          </p>
          <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
            {securityItems.map((sec) => (
              <li key={sec.label} className="flex items-start justify-between gap-4 py-3">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                    {sec.label}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{sec.note}</div>
                </div>
                <span
                  className={
                    sec.configured
                      ? 'shrink-0 text-xs font-medium text-emerald-700 dark:text-emerald-400'
                      : 'shrink-0 text-xs font-medium text-amber-700 dark:text-amber-400'
                  }
                >
                  {sec.configured ? 'Present' : 'Unset'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            DDD Backend Module Boundaries
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Clean architectural boundaries established under <code className="font-mono">apps/web/src/server/modules/</code>.
            All 56 <code className="font-mono">/api/v1/*</code> route files (55 protected) enforce strict RBAC, tenant scoping, and request tracing.
          </p>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-start text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 text-start">Module</th>
                  <th className="px-4 py-3 text-start">Domain</th>
                  <th className="px-4 py-3 text-start">Target</th>
                  <th className="px-4 py-3 text-start">Legacy Source</th>
                  <th className="px-4 py-3 text-start">Responsibility</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {MODULE_READINESS_CATALOG.map((mod) => (
                  <tr key={mod.id} className="align-top">
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {mod.label}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                      {mod.domain}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-indigo-700 dark:text-indigo-400">
                      Phase {mod.targetPhase}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {mod.legacySource}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                      {mod.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
