import { useCallback, useEffect, useState } from 'react';
import { Gauge, Layers } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_BENCHMARK_RUNS, DEMO_TENANT_QUOTAS } from '../../shared/api/demo-seed-phase11';
import { useApp } from '../../shared/lib/app-context';
import type { BenchmarkRunDTO, TenantResourceQuotaDTO } from '../../shared/types/phase11';
import { Panel, PanelHeader } from '../../shared/ui/Panel';

export function QuotasBenchmarksSection() {
  const { isLiveMode } = useApp();
  const [quotas, setQuotas] = useState<TenantResourceQuotaDTO[]>(DEMO_TENANT_QUOTAS);
  const [benchmarks, setBenchmarks] = useState<BenchmarkRunDTO[]>(DEMO_BENCHMARK_RUNS);

  const load = useCallback(async () => {
    if (!isLiveMode) {
      setQuotas(DEMO_TENANT_QUOTAS);
      setBenchmarks(DEMO_BENCHMARK_RUNS);
      return;
    }
    try {
      const [qRes, bRes] = await Promise.all([
        apiRequest<{ quotas: TenantResourceQuotaDTO[] }>('/phase11/quotas'),
        apiRequest<{ benchmarks: BenchmarkRunDTO[] }>('/phase11/benchmarks'),
      ]);
      setQuotas(qRes.quotas);
      setBenchmarks(bRes.benchmarks);
    } catch {
      setQuotas([]);
      setBenchmarks([]);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <Panel>
        <PanelHeader
          title="Tenant Resource Quotas & Backpressure Limits"
          subtitle="Prevents any single tenant or pipeline from saturating shared worker memory, CPU, disk, or queue capacity."
          action={<Layers className="w-4 h-4 text-slate-400" />}
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                <th className="text-start font-medium px-5 py-3">Tenant</th>
                <th className="text-end font-medium px-3 py-3">Pipelines / Nodes</th>
                <th className="text-end font-medium px-3 py-3">Workers / CPU</th>
                <th className="text-end font-medium px-3 py-3">Memory / Disk</th>
                <th className="text-end font-medium px-3 py-3">Batch / Queue Cap</th>
                <th className="text-end font-medium px-5 py-3">Timeout / Retries</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono text-xs tabular-nums">
              {quotas.map((q) => (
                <tr key={q.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-5 py-3 font-sans font-medium text-slate-900 dark:text-slate-100">
                    {q.tenantName ?? `Tenant #${q.tenantId}`}
                  </td>
                  <td className="px-3 py-3 text-end text-slate-700 dark:text-slate-300">
                    {q.maxConcurrentPipelines} / {q.maxConcurrentNodes}
                  </td>
                  <td className="px-3 py-3 text-end text-slate-700 dark:text-slate-300">
                    {q.workerCount}w · {q.cpuLimitCores}c
                  </td>
                  <td className="px-3 py-3 text-end text-slate-700 dark:text-slate-300">
                    {q.memoryLimitMb.toLocaleString()} MB · {q.tempDiskLimitGb} GB
                  </td>
                  <td className="px-3 py-3 text-end text-slate-700 dark:text-slate-300">
                    {q.maxBatchSize.toLocaleString()} · q{q.backpressureQueueMax}
                  </td>
                  <td className="px-5 py-3 text-end text-slate-500">
                    {q.executionTimeoutSeconds}s · {q.maxRetries}x
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          title="ETL Performance Benchmarks"
          subtitle="Historical comparisons across drivers (ADBC vs PyODBC), engines (Polars, DuckDB, Pandas), batch sizes, concurrency, and Parquet compression. No engine is assumed universally faster."
          action={<Gauge className="w-4 h-4 text-slate-400" />}
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                <th className="text-start font-medium px-5 py-3">Engine / Suite</th>
                <th className="text-start font-medium px-3 py-3">Config</th>
                <th className="text-end font-medium px-3 py-3">Ext / Tr / Load (ms)</th>
                <th className="text-end font-medium px-3 py-3">Rows/s</th>
                <th className="text-end font-medium px-3 py-3">Peak Mem</th>
                <th className="text-end font-medium px-5 py-3">Size (KB)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {benchmarks.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-5 py-3">
                    <p className="font-medium text-slate-900 dark:text-slate-100">{b.engineLabel}</p>
                    <p className="text-[11px] text-slate-500">{b.suiteName}</p>
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                    {b.driver} · b{b.batchSize.toLocaleString()} · c{b.concurrency} · {b.compression}
                  </td>
                  <td className="px-3 py-3 text-end font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {b.extractMs} / {b.transformMs} / {b.loadMs}
                  </td>
                  <td className="px-3 py-3 text-end font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                    {b.rowsPerSec.toLocaleString()}
                  </td>
                  <td className="px-3 py-3 text-end font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {b.peakMemoryMb} MB
                  </td>
                  <td className="px-5 py-3 text-end font-mono tabular-nums text-slate-500">
                    {b.fileSizeKb.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
