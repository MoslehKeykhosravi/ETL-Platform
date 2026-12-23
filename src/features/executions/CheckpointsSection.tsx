import { useCallback, useEffect, useState } from 'react';
import { Database, RotateCcw } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_CHECKPOINTS } from '../../shared/api/demo-seed-phase11';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime } from '../../shared/lib/format';
import { useTableState } from '../../shared/lib/use-table-state';
import type { ExtractionCheckpointDTO } from '../../shared/types/phase11';
import { Button } from '../../shared/ui/Button';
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
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { StatusLabel } from '../../shared/ui/StatusLabel';

export function CheckpointsSection() {
  const { isLiveMode, locale, notify, can, activeTenantId } = useApp();
  const canResume = can('execution:trigger');
  const [checkpoints, setCheckpoints] = useState<ExtractionCheckpointDTO[]>(() =>
    isLiveMode ? [] : DEMO_CHECKPOINTS,
  );
  const [busyId, setBusyId] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');

  const load = useCallback(async () => {
    if (!isLiveMode) {
      setCheckpoints(DEMO_CHECKPOINTS);
      return;
    }
    try {
      const tenantQuery = typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
      const res = await apiRequest<{ checkpoints: ExtractionCheckpointDTO[] }>(`/phase11/checkpoints${tenantQuery}`);
      setCheckpoints(res.checkpoints);
    } catch {
      setCheckpoints([]);
    }
  }, [isLiveMode, activeTenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const checkpointsTable = useTableState<
    ExtractionCheckpointDTO,
    'id' | 'node' | 'strategy' | 'rows' | 'status'
  >({
    rows: checkpoints,
    searchText: (cp) =>
      `${cp.id} ${cp.nodeId} ${cp.batchId} ${cp.pipelineId} ${cp.pipelineVersion} ${cp.idempotencyKey} ${cp.strategy} ${cp.status} ${cp.watermarkBefore ?? ''} ${cp.watermarkCurrent ?? ''}`,
    sortValue: (cp, key) => {
      if (key === 'id') return cp.id;
      if (key === 'node') return `${cp.nodeId} ${cp.batchId}`;
      if (key === 'strategy') return cp.strategy;
      if (key === 'rows') return cp.rowsProcessed;
      return cp.status;
    },
    initialSort: 'id',
    initialDir: 'desc',
  });

  const handleResume = async (cp: ExtractionCheckpointDTO) => {
    if (!isLiveMode) {
      notify(
        `Preview: would resume execution #${cp.executionId ?? '—'} from batch ${cp.batchId} without repeating committed rows.`,
        'info',
      );
      return;
    }
    if (!cp.executionId) return;
    setBusyId(cp.id);
    try {
      const res = await apiRequest<{ message: string }>(`/phase11/executions/${cp.executionId}/resume`, {
        method: 'POST',
      });
      notify(res.message, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to request resume.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <TableContainer
      toolbar={
        <TableToolbar
          className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
          title="Durable Extraction & Node Checkpoints"
          subtitle="Watermarks advance only after staging validation and destination verification complete. Failed runs resume from the last safe checkpoint without repeating committed batches."
          searchValue={checkpointsTable.search}
          onSearchChange={checkpointsTable.onSearchChange}
          searchPlaceholder="Search checkpoints..."
          viewMode={viewMode === 'grid' ? 'grid' : 'list'}
          onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
          actions={<Database className="w-4 h-4 text-ink-subtle" />}
        />
      }
      footer={
        checkpoints.length > 0 ? (
          <TablePagination
            page={checkpointsTable.page}
            pageSize={checkpointsTable.pageSize}
            totalItems={checkpointsTable.filtered.length}
            onPageChange={checkpointsTable.setPage}
            onPageSizeChange={checkpointsTable.setPageSize}
            exportLabel="Export displayed checkpoints"
            onExport={() =>
              downloadTableCsv(
                'extraction-checkpoints',
                ['ID', 'Node', 'Batch', 'Pipeline', 'Strategy', 'Rows', 'Status'],
                checkpointsTable.pageRows.map((cp) => [
                  cp.id,
                  cp.nodeId,
                  cp.batchId,
                  `p${cp.pipelineId} v${cp.pipelineVersion}`,
                  cp.strategy,
                  cp.rowsProcessed,
                  cp.status,
                ]),
              )
            }
          />
        ) : undefined
      }
    >
      {checkpoints.length === 0 ? (
        <EmptyState
          title="No execution checkpoints recorded"
          description="Durable extraction checkpoints appear here as pipelines execute."
          icon={Database}
        />
      ) : viewMode === 'grid' ? (
        <TableEntityGrid>
          {checkpointsTable.pageRows.length === 0 ? (
            <p className="col-span-full px-5 py-10 text-center text-xs text-ink-muted">
              No checkpoints match this search.
            </p>
          ) : (
          checkpointsTable.pageRows.map((cp) => (
            <TableEntityGridCard
              key={cp.id}
              title={`${cp.nodeId} · ${cp.batchId}`}
              subtitle={`#${cp.id} · p${cp.pipelineId} v${cp.pipelineVersion}`}
              status={<StatusLabel status={cp.status} />}
              meta={<p className="text-ink-muted tabular-nums">{cp.rowsProcessed.toLocaleString()} rows</p>}
            />
          )))}
        </TableEntityGrid>
      ) : (
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell
                className="w-[76px]"
                sortDir={checkpointsTable.sortKey === 'id' ? checkpointsTable.sortDir : null}
                onSort={() => checkpointsTable.toggleSort('id')}
              >
                ID
              </TableHeaderCell>
              <TableHeaderCell
                sortDir={checkpointsTable.sortKey === 'node' ? checkpointsTable.sortDir : null}
                onSort={() => checkpointsTable.toggleSort('node')}
              >
                Node / Batch
              </TableHeaderCell>
              <TableHeaderCell
                sortDir={checkpointsTable.sortKey === 'strategy' ? checkpointsTable.sortDir : null}
                onSort={() => checkpointsTable.toggleSort('strategy')}
              >
                Strategy &amp; Watermark
              </TableHeaderCell>
              <TableHeaderCell
                align="end"
                sortDir={checkpointsTable.sortKey === 'rows' ? checkpointsTable.sortDir : null}
                onSort={() => checkpointsTable.toggleSort('rows')}
              >
                Rows / Dedup
              </TableHeaderCell>
              <TableHeaderCell
                sortDir={checkpointsTable.sortKey === 'status' ? checkpointsTable.sortDir : null}
                onSort={() => checkpointsTable.toggleSort('status')}
              >
                Status
              </TableHeaderCell>
              {canResume && <TableHeaderCell align="end">Recovery</TableHeaderCell>}
            </tr>
          </TableHead>
          <TableBody>
            {checkpointsTable.pageRows.length === 0 ? (
              <TableState colSpan={canResume ? 6 : 5}>No checkpoints match this search.</TableState>
            ) : (
            checkpointsTable.pageRows.map((cp) => (
              <TableRow key={cp.id}>
                <TableIdCell id={cp.id} />
                <TableCell className="max-w-[240px]">
                  <p className="font-mono font-medium text-ink truncate">
                    {cp.nodeId} · {cp.batchId}
                  </p>
                  <p className="text-[11px] font-mono text-ink-muted truncate">
                    p{cp.pipelineId} v{cp.pipelineVersion} · {cp.idempotencyKey}
                  </p>
                </TableCell>
                <TableCell className="text-xs max-w-[260px]">
                  <p className="font-medium capitalize text-ink-secondary">
                    {cp.strategy.replace(/_/g, ' ')}
                    {cp.overlapMinutes > 0 && ` (${cp.overlapMinutes}m overlap)`}
                  </p>
                  <p className="font-mono text-[11px] text-ink-muted truncate" dir="ltr">
                    {cp.watermarkBefore ?? '—'} → {cp.watermarkCurrent ?? '—'}
                    {cp.watermarkCommitted ? ' · committed' : ' · pending'}
                  </p>
                </TableCell>
                <TableCell align="end" mono className="whitespace-nowrap">
                  <div className="text-ink">{cp.rowsProcessed.toLocaleString()}</div>
                  <div className="text-[11px] text-ink-muted">{cp.rowsDeduplicated.toLocaleString()} dedup</div>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <StatusLabel status={cp.status} />
                  <p className="font-mono text-[10px] text-ink-subtle mt-0.5">
                    {formatDateTime(cp.checkpointAt, locale)}
                  </p>
                </TableCell>
                {canResume && <TableCell align="end" className="whitespace-nowrap">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busyId === cp.id}
                    onClick={() => void handleResume(cp)}
                  >
                    <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.65} />
                    Resume
                  </Button>
                </TableCell>}
              </TableRow>
            )))}
          </TableBody>
        </Table>
      )}
    </TableContainer>
  );
}
