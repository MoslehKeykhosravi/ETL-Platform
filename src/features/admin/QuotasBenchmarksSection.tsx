import { useCallback, useEffect, useState } from 'react';
import { Gauge, Layers } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_BENCHMARK_RUNS, DEMO_TENANT_QUOTAS } from '../../shared/api/demo-seed-phase11';
import { useApp } from '../../shared/lib/app-context';
import type { BenchmarkRunDTO, TenantResourceQuotaDTO } from '../../shared/types/phase11';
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

export function QuotasBenchmarksSection() {
  const { isLiveMode } = useApp();
  const [quotas, setQuotas] = useState<TenantResourceQuotaDTO[]>(() =>
    isLiveMode ? [] : DEMO_TENANT_QUOTAS,
  );
  const [benchmarks, setBenchmarks] = useState<BenchmarkRunDTO[]>(() =>
    isLiveMode ? [] : DEMO_BENCHMARK_RUNS,
  );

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
    <div className="space-y-6 min-w-0 max-w-full">
      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Tenant Resource Quotas & Backpressure Limits"
            subtitle="Prevents any single tenant or pipeline from saturating shared worker memory, CPU, disk, or queue capacity."
            actions={<Layers className="w-4 h-4 text-ink-subtle" />}
          />
        }
      >
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell className="w-[76px]">ID</TableHeaderCell>
              <TableHeaderCell>Tenant</TableHeaderCell>
              <TableHeaderCell align="end">Pipelines / Nodes</TableHeaderCell>
              <TableHeaderCell align="end">Workers / CPU</TableHeaderCell>
              <TableHeaderCell align="end">Memory / Disk</TableHeaderCell>
              <TableHeaderCell align="end">Batch / Queue Cap</TableHeaderCell>
              <TableHeaderCell align="end">Timeout / Retries</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {quotas.map((q) => (
              <TableRow key={q.id}>
                <TableIdCell id={q.id} />
                <TableCell className="font-medium text-ink whitespace-nowrap">
                  {q.tenantName ?? `Tenant #${q.tenantId}`}
                </TableCell>
                <TableCell align="end" mono className="whitespace-nowrap">
                  {q.maxConcurrentPipelines} / {q.maxConcurrentNodes}
                </TableCell>
                <TableCell align="end" mono className="whitespace-nowrap">
                  {q.workerCount}w · {q.cpuLimitCores}c
                </TableCell>
                <TableCell align="end" mono className="whitespace-nowrap">
                  {q.memoryLimitMb.toLocaleString()} MB · {q.tempDiskLimitGb} GB
                </TableCell>
                <TableCell align="end" mono className="whitespace-nowrap">
                  {q.maxBatchSize.toLocaleString()} · q{q.backpressureQueueMax}
                </TableCell>
                <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                  {q.executionTimeoutSeconds}s · {q.maxRetries}x
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="ETL Performance Benchmarks"
            subtitle="Historical comparisons across drivers (ADBC vs PyODBC), engines (Polars, DuckDB, Pandas), batch sizes, concurrency, and Parquet compression."
            actions={<Gauge className="w-4 h-4 text-ink-subtle" />}
          />
        }
      >
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell className="w-[76px]">ID</TableHeaderCell>
              <TableHeaderCell>Engine / Suite</TableHeaderCell>
              <TableHeaderCell>Config</TableHeaderCell>
              <TableHeaderCell align="end">Ext / Tr / Load (ms)</TableHeaderCell>
              <TableHeaderCell align="end">Rows/s</TableHeaderCell>
              <TableHeaderCell align="end">Peak Mem</TableHeaderCell>
              <TableHeaderCell align="end">Size (KB)</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {benchmarks.map((b) => (
              <TableRow key={b.id}>
                <TableIdCell id={b.id} />
                <TableCell className="max-w-[220px]">
                  <p className="font-medium text-ink truncate">{b.engineLabel}</p>
                  <p className="text-[11px] text-ink-muted truncate">{b.suiteName}</p>
                </TableCell>
                <TableCell mono className="text-[11px] text-ink-muted whitespace-nowrap">
                  {b.driver} · b{b.batchSize.toLocaleString()} · c{b.concurrency} · {b.compression}
                </TableCell>
                <TableCell align="end" mono className="whitespace-nowrap">
                  {b.extractMs} / {b.transformMs} / {b.loadMs}
                </TableCell>
                <TableCell align="end" mono className="font-medium text-ink whitespace-nowrap">
                  {b.rowsPerSec.toLocaleString()}
                </TableCell>
                <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                  {b.peakMemoryMb} MB
                </TableCell>
                <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                  {b.fileSizeKb.toLocaleString()}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </div>
  );
}
