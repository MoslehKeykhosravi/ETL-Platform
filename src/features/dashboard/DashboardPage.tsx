import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Area,
  AreaChart,
} from 'recharts';
import { apiRequest } from '../../shared/api/client';
import {
  DEMO_AUDIT,
  DEMO_CONNECTIONS,
  DEMO_EXECUTION_TREND,
  DEMO_EXECUTIONS,
  DEMO_PIPELINES,
  DEMO_SCHEMA_CHANGES,
  DEMO_TENANTS,
  DEMO_VOLUME_TREND,
} from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatCompactNumber, formatDateTime, formatDuration, formatNumber } from '../../shared/lib/format';
import type { DashboardSummaryDTO } from '../../shared/types/platform';
import { KpiCard } from '../../shared/ui/KpiCard';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

export function DashboardPage() {
  const { t, locale, navigate, isLiveMode, infrastructure, theme } = useApp();
  const [liveSummary, setLiveSummary] = useState<DashboardSummaryDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLiveMode) {
      setLiveSummary(null);
      setError(null);
      return;
    }
    let active = true;
    apiRequest<DashboardSummaryDTO>('/dashboard/summary')
      .then((data) => {
        if (active) {
          setLiveSummary(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
      });
    return () => {
      active = false;
    };
  }, [isLiveMode]);

  const kpis = isLiveMode && liveSummary
    ? liveSummary.kpis
    : {
        totalTenants: DEMO_TENANTS.length,
        activeTenants: DEMO_TENANTS.filter((x) => x.status === 'active').length,
        totalConnections: DEMO_CONNECTIONS.length,
        healthyConnections: DEMO_CONNECTIONS.filter((x) => x.status === 'healthy').length,
        totalPipelines: DEMO_PIPELINES.length,
        activePipelines: DEMO_PIPELINES.filter((x) => x.status === 'published' || x.status === 'scheduled').length,
        runningExecutions: DEMO_EXECUTIONS.filter((x) => x.status === 'running').length,
        succeededExecutions: DEMO_EXECUTIONS.filter((x) => x.status === 'succeeded').length,
        failedExecutions: DEMO_EXECUTIONS.filter((x) => x.status === 'failed').length,
        queuedExecutions: DEMO_EXECUTIONS.filter((x) => x.status === 'queued').length,
        recordsExtracted: DEMO_EXECUTIONS.reduce((s, e) => s + e.rowsExtracted, 0),
        recordsLoaded: DEMO_EXECUTIONS.reduce((s, e) => s + e.rowsLoaded, 0),
        recordsRejected: DEMO_EXECUTIONS.reduce((s, e) => s + e.rowsRejected, 0),
        avgDurationMs: 60606,
        avgFreshnessMinutes: 18,
      };

  const recentExecutions = isLiveMode && liveSummary ? liveSummary.recentExecutions : DEMO_EXECUTIONS;
  const recentChanges = isLiveMode && liveSummary ? liveSummary.recentSchemaChanges : DEMO_SCHEMA_CHANGES;
  const recentAudit = isLiveMode && liveSummary ? liveSummary.recentAudit : DEMO_AUDIT;
  const infraRows = liveSummary?.infrastructure ?? infrastructure;

  const axisColor = theme === 'dark' ? '#94A3B8' : '#64748B';
  const gridColor = theme === 'dark' ? '#1E293B' : '#E2E8F0';
  const tooltipBg = theme === 'dark' ? '#0F172A' : '#FFFFFF';
  const tooltipBorder = theme === 'dark' ? '#334155' : '#E2E8F0';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t.dashboard.title}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{t.dashboard.subtitle}</p>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
          {isLiveMode ? t.liveMode : `${t.previewMode} · Sample metrics`}
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label={t.dashboard.kpiTenants}
          value={formatNumber(kpis.totalTenants, locale)}
          detail={`${formatNumber(kpis.activeTenants, locale)} active`}
          onClick={() => navigate('tenants')}
        />
        <KpiCard
          label={t.dashboard.kpiConnections}
          value={formatNumber(kpis.totalConnections, locale)}
          detail={`${formatNumber(kpis.healthyConnections, locale)} healthy`}
          onClick={() => navigate('connections')}
        />
        <KpiCard
          label={t.dashboard.kpiPipelines}
          value={formatNumber(kpis.totalPipelines, locale)}
          detail={`${formatNumber(kpis.activePipelines, locale)} published / scheduled`}
          onClick={() => navigate('pipelines')}
        />
        <KpiCard
          label={t.dashboard.kpiExecutions}
          value={formatNumber(
            kpis.succeededExecutions + kpis.failedExecutions + kpis.queuedExecutions + kpis.runningExecutions,
            locale,
          )}
          detail={`${kpis.succeededExecutions} ok · ${kpis.failedExecutions} failed · ${kpis.queuedExecutions} queued`}
          onClick={() => navigate('executions')}
        />
        <KpiCard
          label={t.dashboard.kpiExtracted}
          value={formatCompactNumber(kpis.recordsExtracted, locale)}
          detail={`${formatNumber(kpis.recordsExtracted, locale)} rows`}
          onClick={() => navigate('executions')}
        />
        <KpiCard
          label={t.dashboard.kpiLoaded}
          value={formatCompactNumber(kpis.recordsLoaded, locale)}
          detail={`${formatNumber(kpis.recordsLoaded, locale)} rows`}
          onClick={() => navigate('executions')}
        />
        <KpiCard
          label={t.dashboard.kpiRejected}
          value={formatCompactNumber(kpis.recordsRejected, locale)}
          detail="Quarantined by quality rules"
          onClick={() => navigate('quality')}
        />
        <KpiCard
          label={t.dashboard.kpiDuration}
          value={formatDuration(kpis.avgDurationMs)}
          detail={kpis.avgFreshnessMinutes ? `~${kpis.avgFreshnessMinutes}m freshness` : 'Awaiting worker runs'}
          onClick={() => navigate('monitoring')}
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel
          title={t.dashboard.trendsTitle}
          subtitle={isLiveMode ? 'Historical 7-day sample chart until worker metrics populate' : 'Illustrative 7-day sample distribution'}
          action={
            <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-violet-700" aria-hidden="true" />
                OK
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-600" aria-hidden="true" />
                Failed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-slate-400" aria-hidden="true" />
                Queued
              </span>
            </div>
          }
        >
          <div className="p-5 h-64" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={DEMO_EXECUTION_TREND}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis dataKey="day" tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: tooltipBg,
                    border: `1px solid ${tooltipBorder}`,
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="succeeded" name="Succeeded" fill="#6D28D9" radius={[4, 4, 0, 0]} />
                <Bar dataKey="failed" name="Failed" fill="#DC2626" radius={[4, 4, 0, 0]} />
                <Bar dataKey="queued" name="Queued" fill="#94A3B8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel
          title={t.dashboard.throughputTitle}
          subtitle={isLiveMode ? 'Sample throughput profile (millions of rows)' : 'Illustrative volume extracted vs. loaded (M rows)'}
          action={
            <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-violet-700" aria-hidden="true" />
                Extracted
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 border-t-2 border-dashed border-emerald-600" aria-hidden="true" />
                Loaded
              </span>
            </div>
          }
        >
          <div className="p-5 h-64" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={DEMO_VOLUME_TREND}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis dataKey="day" tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: tooltipBg,
                    border: `1px solid ${tooltipBorder}`,
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="extracted"
                  name="Extracted (M)"
                  stroke="#6D28D9"
                  fill="#6D28D9"
                  fillOpacity={0.14}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="loaded"
                  name="Loaded (M)"
                  stroke="#059669"
                  fill="none"
                  strokeDasharray="5 4"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Panel title={t.dashboard.recentExecutions} className="xl:col-span-2">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-start font-medium px-5 py-3">Execution</th>
                  <th className="text-start font-medium px-3 py-3">Pipeline</th>
                  <th className="text-start font-medium px-3 py-3">Status</th>
                  <th className="text-end font-medium px-3 py-3">Rows Loaded</th>
                  <th className="text-end font-medium px-5 py-3">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {recentExecutions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-xs text-slate-500">
                      No executions recorded in PostgreSQL yet. Queue a pipeline execution to begin.
                    </td>
                  </tr>
                ) : (
                  recentExecutions.map((exe) => (
                    <tr
                      key={exe.id}
                      onClick={() => navigate('executions')}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                    >
                      <td className="px-5 py-3 font-mono text-xs text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {exe.executionCode}
                      </td>
                      <td className="px-3 py-3 text-slate-700 dark:text-slate-300 truncate max-w-[200px]">
                        {exe.pipelineName ?? exe.pipelineCode ?? `#${exe.pipelineId}`}
                      </td>
                      <td className="px-3 py-3">
                        <StatusLabel status={exe.status} />
                      </td>
                      <td className="px-3 py-3 text-end font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        {formatNumber(exe.rowsLoaded, locale)}
                      </td>
                      <td className="px-5 py-3 text-end font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                        {formatDuration(exe.durationMs)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel
          title={t.dashboard.infraTitle}
          subtitle="Live control-plane service probes"
          action={
            <button
              type="button"
              onClick={() => navigate('infrastructure')}
              className="text-xs font-medium text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
            >
              Details
            </button>
          }
        >
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {infraRows.map((svc) => (
              <li key={svc.id} className="px-5 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                    {svc.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {svc.plane}
                  </p>
                </div>
                <StatusLabel status={svc.status} />
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel title={t.dashboard.schemaDrift}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {recentChanges.length === 0 ? (
              <li className="px-5 py-8 text-center text-xs text-slate-500">
                No schema changes detected yet.
              </li>
            ) : (
              recentChanges.map((change) => (
                <li key={change.id} className="px-5 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 font-mono truncate">
                      {change.schemaName}.{change.tableName}
                      {change.columnName ? `.${change.columnName}` : ''}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {change.changeType.replace(/_/g, ' ')}
                      {change.previousDefinition && ` · ${change.previousDefinition} → ${change.newDefinition}`}
                    </p>
                  </div>
                  <StatusLabel status={change.severity} />
                </li>
              ))
            )}
          </ul>
        </Panel>

        <Panel title={t.dashboard.recentAudit}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {recentAudit.length === 0 ? (
              <li className="px-5 py-8 text-center text-xs text-slate-500">
                No audit events logged yet.
              </li>
            ) : (
              recentAudit.map((evt) => (
                <li key={evt.id} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {evt.action.replace(/_/g, ' ')}
                    </span>
                    <span className="text-slate-400 tabular-nums shrink-0">
                      {formatDateTime(evt.timestamp, locale)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {evt.actorEmail} · {evt.summary}
                  </p>
                </li>
              ))
            )}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
