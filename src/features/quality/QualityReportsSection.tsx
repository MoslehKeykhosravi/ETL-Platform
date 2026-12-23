import { useEffect, useState } from 'react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_EXECUTION_SUMMARY, DEMO_QUARANTINED_RECORDS } from '../../shared/api/demo-seed-enterprise';
import { useApp } from '../../shared/lib/app-context';
import { formatNumber } from '../../shared/lib/format';
import { Panel, PanelHeader } from '../../shared/ui/Panel';

interface QualityReportData {
  totalQuarantined: number;
  openQuarantined: number;
  resolvedQuarantined: number;
  byStatus: Record<string, number>;
  byErrorCode: Record<string, number>;
  totalRowsChecked: number;
  totalRowsFailed: number;
  qualityPassRate: number;
}

export function QualityReportsSection() {
  const { isLiveMode, locale, activeTenantId } = useApp();
  const [report, setReport] = useState<QualityReportData>({
    totalQuarantined: DEMO_QUARANTINED_RECORDS.length,
    openQuarantined: DEMO_QUARANTINED_RECORDS.filter((r) => r.status !== 'resolved').length,
    resolvedQuarantined: DEMO_QUARANTINED_RECORDS.filter((r) => r.status === 'resolved').length,
    byStatus: { pending: 1, investigating: 1, ready_for_reprocessing: 1 },
    byErrorCode: {
      INVALID_INTEGER_CAST: 1,
      INVALID_DECIMAL_CAST: 1,
      INVALID_DATE_VALUE: 1,
    },
    totalRowsChecked: DEMO_EXECUTION_SUMMARY.sourceRowsExtracted,
    totalRowsFailed: DEMO_EXECUTION_SUMMARY.rowsRejected,
    qualityPassRate: 99.997,
  });

  useEffect(() => {
    if (!isLiveMode) return;
    const tenantQuery = typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
    apiRequest<{ report: QualityReportData }>(`/data-quality/reports${tenantQuery}`)
      .then((res) => setReport(res.report))
      .catch(() => undefined);
  }, [isLiveMode, activeTenantId]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Quality Pass Rate</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
            {report.qualityPassRate}%
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Rows Checked</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {formatNumber(report.totalRowsChecked, locale)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Rows Isolated</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-red-700 dark:text-red-400 mt-1">
            {formatNumber(report.totalRowsFailed, locale)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Open Quarantine Items</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-1">
            {report.openQuarantined}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel>
          <PanelHeader title="Failures by Error Code" subtitle="Most frequent row-level validation violations." />
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {Object.entries(report.byErrorCode).map(([code, count]) => (
              <div key={code} className="px-5 py-3 flex items-center justify-between text-xs">
                <span className="font-mono text-slate-800 dark:text-slate-200">{code}</span>
                <span className="font-mono tabular-nums font-semibold text-red-700 dark:text-red-400">{count}</span>
              </div>
            ))}
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Quarantine Status Breakdown" subtitle="Current remediation lifecycle distribution." />
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {Object.entries(report.byStatus).map(([status, count]) => (
              <div key={status} className="px-5 py-3 flex items-center justify-between text-xs">
                <span className="capitalize text-slate-700 dark:text-slate-300">{status.replace(/_/g, ' ')}</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">{count}</span>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}
