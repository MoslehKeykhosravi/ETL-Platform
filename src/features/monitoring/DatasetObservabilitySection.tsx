import { useCallback, useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_OBSERVABILITY_METRICS } from '../../shared/api/demo-seed-phase11';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type { ObservabilityMetricDTO } from '../../shared/types/phase11';
import { Panel, PanelHeader } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

export function DatasetObservabilitySection() {
  const { isLiveMode, locale } = useApp();
  const [metrics, setMetrics] = useState<ObservabilityMetricDTO[]>(DEMO_OBSERVABILITY_METRICS);

  const load = useCallback(async () => {
    if (!isLiveMode) {
      setMetrics(DEMO_OBSERVABILITY_METRICS);
      return;
    }
    try {
      const res = await apiRequest<{ metrics: ObservabilityMetricDTO[] }>('/phase11/observability');
      setMetrics(res.metrics);
    } catch {
      setMetrics([]);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const anomalyCount = metrics.filter((m) => m.anomalyFlag).length;
  const avgThroughput =
    metrics.length > 0
      ? Math.round(metrics.reduce((sum, m) => sum + m.throughputRowsPerSec, 0) / metrics.length)
      : 0;
  const maxFreshness = metrics.reduce((max, m) => Math.max(max, m.freshnessMinutes), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <p className="text-[11px] text-slate-500">Monitored Datasets</p>
          <p className="text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {metrics.length}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <p className="text-[11px] text-slate-500">Volume / Drift Anomalies</p>
          <p className={`text-lg font-semibold tabular-nums mt-0.5 ${anomalyCount > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
            {anomalyCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <p className="text-[11px] text-slate-500">Avg Throughput</p>
          <p className="text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {avgThroughput.toLocaleString()} r/s
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <p className="text-[11px] text-slate-500">Max Freshness Lag</p>
          <p className="text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {maxFreshness}m
          </p>
        </div>
      </div>

      <Panel>
        <PanelHeader
          title="Automated Dataset Monitoring & Baseline Comparison"
          subtitle="Compares current run volume, nulls, duplicates, freshness, and schema changes against historical medians without auto-failing every deviation."
          action={<Activity className="w-4 h-4 text-slate-400" />}
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                <th className="text-start font-medium px-5 py-3">Dataset</th>
                <th className="text-end font-medium px-3 py-3">Rows vs Baseline</th>
                <th className="text-end font-medium px-3 py-3">Null / Dup / Rej</th>
                <th className="text-end font-medium px-3 py-3">Freshness</th>
                <th className="text-start font-medium px-3 py-3">Status &amp; Alert</th>
                <th className="text-end font-medium px-5 py-3">Recorded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {metrics.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-500">
                    No observability snapshots recorded yet.
                  </td>
                </tr>
              ) : (
                metrics.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3">
                      <p className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                        {m.datasetName}
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {m.throughputRowsPerSec.toLocaleString()} r/s · {(m.durationMs / 1000).toFixed(1)}s
                      </p>
                    </td>
                    <td className="px-3 py-3 text-end font-mono text-xs tabular-nums whitespace-nowrap">
                      <div className="text-slate-900 dark:text-slate-100">{m.rowCount.toLocaleString()}</div>
                      <div className="text-[11px] text-slate-500">
                        base {m.baselineRowCount != null ? m.baselineRowCount.toLocaleString() : '—'}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-end font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {m.nullPct.toFixed(1)}% / {m.duplicatePct.toFixed(1)}% / {m.rejectionRatePct.toFixed(2)}%
                    </td>
                    <td className="px-3 py-3 text-end font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {m.freshnessMinutes}m
                    </td>
                    <td className="px-3 py-3 max-w-[280px]">
                      <StatusLabel status={m.anomalyFlag ? m.severity : 'succeeded'} />
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                        {m.anomalyReason}
                      </p>
                    </td>
                    <td className="px-5 py-3 text-end font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {formatDateTime(m.recordedAt, locale)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
