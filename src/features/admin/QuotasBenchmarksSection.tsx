import { useCallback, useEffect, useMemo, useState } from 'react';
import { Gauge, Layers } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_BENCHMARK_RUNS, DEMO_TENANT_QUOTAS } from '../../shared/api/demo-seed-phase11';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { useTableState } from '../../shared/lib/use-table-state';
import type { BenchmarkRunDTO, TenantResourceQuotaDTO } from '../../shared/types/phase11';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableEntityGrid,
  TableEntityGridCard,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TableRow,
  TablePagination,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { TenantTag } from '../../shared/ui/EntityTags';
import { useTableFilters } from '../../shared/ui/TableFilter';

export function QuotasBenchmarksSection() {
  const { isLiveMode } = useApp();
  const [quotas, setQuotas] = useState<TenantResourceQuotaDTO[]>(() =>
    isLiveMode ? [] : DEMO_TENANT_QUOTAS,
  );
  const [benchmarks, setBenchmarks] = useState<BenchmarkRunDTO[]>(() =>
    isLiveMode ? [] : DEMO_BENCHMARK_RUNS,
  );
  const [quotaViewMode, setQuotaViewMode] = useState<'table' | 'grid'>('table');
  const [benchViewMode, setBenchViewMode] = useState<'table' | 'grid'>('table');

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

  const quotaFilterDefs = useMemo(
    () => [
      { id: 'tenant', label: 'Tenant', accessor: (q: TenantResourceQuotaDTO) => q.tenantName ?? `Tenant #${q.tenantId}` },
      { id: 'pipelines', label: 'Max Pipelines', type: 'number' as const, accessor: (q: TenantResourceQuotaDTO) => q.maxConcurrentPipelines },
      { id: 'workers', label: 'Workers', type: 'number' as const, accessor: (q: TenantResourceQuotaDTO) => q.workerCount },
      { id: 'memory', label: 'Memory MB', type: 'number' as const, accessor: (q: TenantResourceQuotaDTO) => q.memoryLimitMb },
    ],
    [],
  );
  const quotaFilters = useTableFilters(quotas, quotaFilterDefs);

  const quotasTable = useTableState<
    TenantResourceQuotaDTO,
    'id' | 'tenant' | 'pipelines' | 'workers' | 'memory' | 'batch' | 'timeout'
  >({
    rows: quotaFilters.filteredRows,
    searchText: (q) =>
      `${q.id} ${q.tenantId} ${q.tenantName ?? ''} ${q.maxConcurrentPipelines} ${q.workerCount} ${q.memoryLimitMb}`,
    sortValue: (q, key) => {
      if (key === 'id') return q.id;
      if (key === 'tenant') return q.tenantName ?? String(q.tenantId);
      if (key === 'pipelines') return q.maxConcurrentPipelines;
      if (key === 'workers') return q.workerCount;
      if (key === 'memory') return q.memoryLimitMb;
      if (key === 'batch') return q.maxBatchSize;
      return q.executionTimeoutSeconds;
    },
    initialSort: 'tenant',
    initialDir: 'asc',
  });

  const benchmarkFilterDefs = useMemo(
    () => [
      { id: 'engine', label: 'Engine', accessor: (b: BenchmarkRunDTO) => b.engineLabel },
      { id: 'driver', label: 'Driver', accessor: (b: BenchmarkRunDTO) => b.driver },
      { id: 'compression', label: 'Compression', accessor: (b: BenchmarkRunDTO) => b.compression },
      { id: 'rowsPerSec', label: 'Rows/s', type: 'number' as const, accessor: (b: BenchmarkRunDTO) => b.rowsPerSec },
    ],
    [],
  );
  const benchmarkFilters = useTableFilters(benchmarks, benchmarkFilterDefs);

  const benchmarksTable = useTableState<
    BenchmarkRunDTO,
    'id' | 'engine' | 'config' | 'timing' | 'rowsPerSec' | 'peakMem' | 'fileSize'
  >({
    rows: benchmarkFilters.filteredRows,
    searchText: (b) =>
      `${b.id} ${b.engineLabel} ${b.suiteName} ${b.driver} ${b.compression} ${b.batchSize}`,
    sortValue: (b, key) => {
      if (key === 'id') return b.id;
      if (key === 'engine') return b.engineLabel;
      if (key === 'config') return `${b.driver} ${b.batchSize}`;
      if (key === 'timing') return b.extractMs + b.transformMs + b.loadMs;
      if (key === 'rowsPerSec') return b.rowsPerSec;
      if (key === 'peakMem') return b.peakMemoryMb;
      return b.fileSizeKb;
    },
    initialSort: 'rowsPerSec',
    initialDir: 'desc',
  });

  return (
    <div className="space-y-6 min-w-0 max-w-full">
      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Tenant Resource Quotas & Backpressure Limits"
            subtitle="Prevents any single tenant or pipeline from saturating shared worker memory, CPU, disk, or queue capacity."
            searchValue={quotasTable.search}
            onSearchChange={quotasTable.onSearchChange}
            searchPlaceholder="Search quotas..."
            tableFilter={{
              columns: quotaFilters.columns,
              rules: quotaFilters.rules,
              onChange: (next) => {
                quotaFilters.setRules(next);
                quotasTable.setPage(1);
              },
            }}
            viewMode={quotaViewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setQuotaViewMode(mode === 'grid' ? 'grid' : 'table')}
            actions={<Layers className="w-4 h-4 text-ink-subtle" />}
          />
        }
        footer={
          quotas.length > 0 ? (
            <TablePagination
              page={quotasTable.page}
              pageSize={quotasTable.pageSize}
              totalItems={quotasTable.filtered.length}
              onPageChange={quotasTable.setPage}
              onPageSizeChange={quotasTable.setPageSize}
              exportLabel="Export displayed quotas"
              onExport={() =>
                downloadTableCsv(
                  'tenant-quotas',
                  ['ID', 'Tenant', 'Pipelines', 'Nodes', 'Workers', 'CPU', 'Memory MB', 'Disk GB'],
                  quotasTable.pageRows.map((q) => [
                    q.id,
                    q.tenantName ?? `Tenant #${q.tenantId}`,
                    q.maxConcurrentPipelines,
                    q.maxConcurrentNodes,
                    q.workerCount,
                    q.cpuLimitCores,
                    q.memoryLimitMb,
                    q.tempDiskLimitGb,
                  ]),
                )
              }
            />
          ) : undefined
        }
      >
        {quotaViewMode === 'grid' ? (
          <TableEntityGrid>
            {quotasTable.pageRows.length === 0 ? (
              <p className="col-span-full px-5 py-10 text-center text-xs text-ink-muted">
                {quotas.length === 0 ? 'No tenant quotas configured.' : 'No quotas match this search.'}
              </p>
            ) : (
            quotasTable.pageRows.map((q) => (
              <TableEntityGridCard
                key={q.id}
                title={q.tenantName ?? `Tenant #${q.tenantId}`}
                subtitle={`#${q.id}`}
                meta={
                  <div className="space-y-1.5">
                    <TenantTag name={q.tenantName} tenantId={q.tenantId} />
                    <p className="text-ink-muted tabular-nums">
                      {q.maxConcurrentPipelines} pipelines · {q.workerCount} workers · {q.memoryLimitMb.toLocaleString()} MB
                    </p>
                  </div>
                }
              />
            )))}
          </TableEntityGrid>
        ) : (
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell
                className="w-[76px]"
                sortDir={quotasTable.sortKey === 'id' ? quotasTable.sortDir : null}
                onSort={() => quotasTable.toggleSort('id')}
              >
                ID
              </TableHeaderCell>
              <TableHeaderCell
                sortDir={quotasTable.sortKey === 'tenant' ? quotasTable.sortDir : null}
                onSort={() => quotasTable.toggleSort('tenant')}
              >
                Tenant
              </TableHeaderCell>
              <TableHeaderCell
                align="end"
                sortDir={quotasTable.sortKey === 'pipelines' ? quotasTable.sortDir : null}
                onSort={() => quotasTable.toggleSort('pipelines')}
              >
                Pipelines / Nodes
              </TableHeaderCell>
              <TableHeaderCell
                align="end"
                sortDir={quotasTable.sortKey === 'workers' ? quotasTable.sortDir : null}
                onSort={() => quotasTable.toggleSort('workers')}
              >
                Workers / CPU
              </TableHeaderCell>
              <TableHeaderCell
                align="end"
                sortDir={quotasTable.sortKey === 'memory' ? quotasTable.sortDir : null}
                onSort={() => quotasTable.toggleSort('memory')}
              >
                Memory / Disk
              </TableHeaderCell>
              <TableHeaderCell
                align="end"
                sortDir={quotasTable.sortKey === 'batch' ? quotasTable.sortDir : null}
                onSort={() => quotasTable.toggleSort('batch')}
              >
                Batch / Queue Cap
              </TableHeaderCell>
              <TableHeaderCell
                align="end"
                sortDir={quotasTable.sortKey === 'timeout' ? quotasTable.sortDir : null}
                onSort={() => quotasTable.toggleSort('timeout')}
              >
                Timeout / Retries
              </TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {quotas.length === 0 ? (
              <TableState colSpan={7}>No tenant quotas configured.</TableState>
            ) : quotasTable.pageRows.length === 0 ? (
              <TableState colSpan={7}>No quotas match this search.</TableState>
            ) : (
            quotasTable.pageRows.map((q) => (
              <TableRow key={q.id}>
                <TableIdCell id={q.id} />
                <TableCell className="whitespace-nowrap">
                  <TenantTag name={q.tenantName} tenantId={q.tenantId} />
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
            )))}
          </TableBody>
        </Table>
        )}
      </TableContainer>

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="ETL Performance Benchmarks"
            subtitle="Historical comparisons across drivers (ADBC vs PyODBC), engines (Polars, DuckDB, Pandas), batch sizes, concurrency, and Parquet compression."
            searchValue={benchmarksTable.search}
            onSearchChange={benchmarksTable.onSearchChange}
            searchPlaceholder="Search benchmarks..."
            tableFilter={{
              columns: benchmarkFilters.columns,
              rules: benchmarkFilters.rules,
              onChange: (next) => {
                benchmarkFilters.setRules(next);
                benchmarksTable.setPage(1);
              },
            }}
            viewMode={benchViewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setBenchViewMode(mode === 'grid' ? 'grid' : 'table')}
            actions={<Gauge className="w-4 h-4 text-ink-subtle" />}
          />
        }
        footer={
          benchmarks.length > 0 ? (
            <TablePagination
              page={benchmarksTable.page}
              pageSize={benchmarksTable.pageSize}
              totalItems={benchmarksTable.filtered.length}
              onPageChange={benchmarksTable.setPage}
              onPageSizeChange={benchmarksTable.setPageSize}
              exportLabel="Export displayed benchmarks"
              onExport={() =>
                downloadTableCsv(
                  'etl-benchmarks',
                  ['ID', 'Engine', 'Suite', 'Driver', 'Rows/s', 'Peak MB', 'File KB'],
                  benchmarksTable.pageRows.map((b) => [
                    b.id,
                    b.engineLabel,
                    b.suiteName,
                    b.driver,
                    b.rowsPerSec,
                    b.peakMemoryMb,
                    b.fileSizeKb,
                  ]),
                )
              }
            />
          ) : undefined
        }
      >
        {benchViewMode === 'grid' ? (
          <TableEntityGrid>
            {benchmarksTable.pageRows.length === 0 ? (
              <p className="col-span-full px-5 py-10 text-center text-xs text-ink-muted">
                {benchmarks.length === 0 ? 'No benchmark runs recorded.' : 'No benchmarks match this search.'}
              </p>
            ) : (
            benchmarksTable.pageRows.map((b) => (
              <TableEntityGridCard
                key={b.id}
                title={b.engineLabel}
                subtitle={`#${b.id} · ${b.suiteName}`}
                meta={<p className="text-ink-muted tabular-nums">{b.rowsPerSec.toLocaleString()} rows/s · {b.peakMemoryMb} MB</p>}
              />
            )))}
          </TableEntityGrid>
        ) : (
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell
                className="w-[76px]"
                sortDir={benchmarksTable.sortKey === 'id' ? benchmarksTable.sortDir : null}
                onSort={() => benchmarksTable.toggleSort('id')}
              >
                ID
              </TableHeaderCell>
              <TableHeaderCell
                sortDir={benchmarksTable.sortKey === 'engine' ? benchmarksTable.sortDir : null}
                onSort={() => benchmarksTable.toggleSort('engine')}
              >
                Engine / Suite
              </TableHeaderCell>
              <TableHeaderCell
                sortDir={benchmarksTable.sortKey === 'config' ? benchmarksTable.sortDir : null}
                onSort={() => benchmarksTable.toggleSort('config')}
              >
                Config
              </TableHeaderCell>
              <TableHeaderCell
                align="end"
                sortDir={benchmarksTable.sortKey === 'timing' ? benchmarksTable.sortDir : null}
                onSort={() => benchmarksTable.toggleSort('timing')}
              >
                Ext / Tr / Load (ms)
              </TableHeaderCell>
              <TableHeaderCell
                align="end"
                sortDir={benchmarksTable.sortKey === 'rowsPerSec' ? benchmarksTable.sortDir : null}
                onSort={() => benchmarksTable.toggleSort('rowsPerSec')}
              >
                Rows/s
              </TableHeaderCell>
              <TableHeaderCell
                align="end"
                sortDir={benchmarksTable.sortKey === 'peakMem' ? benchmarksTable.sortDir : null}
                onSort={() => benchmarksTable.toggleSort('peakMem')}
              >
                Peak Mem
              </TableHeaderCell>
              <TableHeaderCell
                align="end"
                sortDir={benchmarksTable.sortKey === 'fileSize' ? benchmarksTable.sortDir : null}
                onSort={() => benchmarksTable.toggleSort('fileSize')}
              >
                Size (KB)
              </TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {benchmarks.length === 0 ? (
              <TableState colSpan={7}>No benchmark runs recorded.</TableState>
            ) : benchmarksTable.pageRows.length === 0 ? (
              <TableState colSpan={7}>No benchmarks match this search.</TableState>
            ) : (
            benchmarksTable.pageRows.map((b) => (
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
            )))}
          </TableBody>
        </Table>
        )}
      </TableContainer>
    </div>
  );
}
