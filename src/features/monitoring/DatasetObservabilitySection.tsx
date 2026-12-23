import { useCallback, useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_OBSERVABILITY_METRICS } from '../../shared/api/demo-seed-phase11';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type { ObservabilityMetricDTO } from '../../shared/types/phase11';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TableRow,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { StatusLabel } from '../../shared/ui/StatusLabel';

export function DatasetObservabilitySection() {
  const { isLiveMode, locale, t } = useApp();
  const [metrics, setMetrics] = useState<ObservabilityMetricDTO[]>(() =>
    isLiveMode ? [] : DEMO_OBSERVABILITY_METRICS,
  );
  const [loading, setLoading] = useState<boolean>(isLiveMode);

  const load = useCallback(async () => {
    if (!isLiveMode) {
      setMetrics(DEMO_OBSERVABILITY_METRICS);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ metrics: ObservabilityMetricDTO[] }>('/phase11/observability');
      setMetrics(res.metrics);
    } catch {
      setMetrics([]);
    } finally {
      setLoading(false);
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

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Automated Dataset Monitoring & Baseline Comparison"
            subtitle="Compares current run volume, nulls, duplicates, freshness, and schema changes against historical medians."
            actions={<Activity className="w-4 h-4 text-ink-subtle" />}
          />
        }
      >
        {loading ? (
          <div className="px-5 py-10 text-center text-xs text-ink-muted">{t.common.loading}</div>
        ) : metrics.length === 0 ? (
          <EmptyState
            title="No observability snapshots recorded"
            description="Dataset freshness, null, and volume metrics appear after pipeline runs."
            icon={Activity}
          />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell className="w-[76px]">ID</TableHeaderCell>
                <TableHeaderCell>Dataset</TableHeaderCell>
                <TableHeaderCell align="end">Rows vs Baseline</TableHeaderCell>
                <TableHeaderCell align="end">Null / Dup / Rej</TableHeaderCell>
                <TableHeaderCell align="end">Freshness</TableHeaderCell>
                <TableHeaderCell>Status &amp; Alert</TableHeaderCell>
                <TableHeaderCell align="end">Recorded</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {metrics.map((m) => (
                <TableRow key={m.id}>
                  <TableIdCell id={m.id} />
                  <TableCell className="max-w-[240px]">
                    <p className="font-mono text-xs font-medium text-ink truncate" title={m.datasetName}>
                      {m.datasetName}
                    </p>
                    <p className="text-[11px] text-ink-muted tabular-nums">
                      {m.throughputRowsPerSec.toLocaleString()} r/s · {(m.durationMs / 1000).toFixed(1)}s
                    </p>
                  </TableCell>
                  <TableCell align="end" mono className="whitespace-nowrap">
                    <div className="text-ink">{m.rowCount.toLocaleString()}</div>
                    <div className="text-[11px] text-ink-muted">
                      base {m.baselineRowCount != null ? m.baselineRowCount.toLocaleString() : '—'}
                    </div>
                  </TableCell>
                  <TableCell align="end" mono className="text-[11px] text-ink-muted whitespace-nowrap">
                    {m.nullPct.toFixed(1)}% / {m.duplicatePct.toFixed(1)}% / {m.rejectionRatePct.toFixed(2)}%
                  </TableCell>
                  <TableCell align="end" mono className="text-ink-secondary whitespace-nowrap">
                    {m.freshnessMinutes}m
                  </TableCell>
                  <TableCell className="max-w-[260px]">
                    <StatusLabel status={m.anomalyFlag ? m.severity : 'succeeded'} />
                    <p className="text-[11px] text-ink-muted mt-0.5 line-clamp-2">
                      {m.anomalyReason}
                    </p>
                  </TableCell>
                  <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                    {formatDateTime(m.recordedAt, locale)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableContainer>
    </div>
  );
}
