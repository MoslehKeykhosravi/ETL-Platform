import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarRange, Layers } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { buildBackfillWindows, type BackfillGranularity } from '../../shared/lib/pipeline-phase3';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { useTableState } from '../../shared/lib/use-table-state';
import type { PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TablePagination,
  TableRow,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';

interface BackfillModalProps {
  open: boolean;
  pipeline: PipelineDTO | null;
  pipelines?: PipelineDTO[];
  onClose: () => void;
  onQueued?: () => void;
}

function defaultDateRange() {
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end.getTime());
  start.setUTCDate(start.getUTCDate() - 7);
  return {
    start: start.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
  };
}

export function BackfillModal({
  open,
  pipeline,
  pipelines = [],
  onClose,
  onQueued,
}: BackfillModalProps) {
  const { isLiveMode, notify, t } = useApp();
  const defaults = useMemo(() => defaultDateRange(), []);
  const [selectedPipelineId, setSelectedPipelineId] = useState<number>(pipeline?.id ?? pipelines[0]?.id ?? 0);
  const [windowStart, setWindowStart] = useState(defaults.start);
  const [windowEnd, setWindowEnd] = useState(defaults.end);
  const [granularity, setGranularity] = useState<BackfillGranularity>('daily');
  const [partitionColumn, setPartitionColumn] = useState(pipeline?.watermarkColumn ?? '');
  const [replaceExistingWindow, setReplaceExistingWindow] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const activePipeline = useMemo(() => {
    if (pipeline) return pipeline;
    return pipelines.find((p) => p.id === selectedPipelineId) ?? null;
  }, [pipeline, pipelines, selectedPipelineId]);

  useEffect(() => {
    if (open) {
      const target = pipeline ?? pipelines[0] ?? null;
      if (target) {
        setSelectedPipelineId(target.id);
        setPartitionColumn(target.watermarkColumn ?? '');
      }
    }
  }, [open, pipeline, pipelines]);

  const plan = useMemo(
    () =>
      buildBackfillWindows({
        windowStart: `${windowStart}T00:00:00Z`,
        windowEnd: `${windowEnd}T00:00:00Z`,
        granularity,
      }),
    [windowStart, windowEnd, granularity],
  );

  const chunkTable = useTableState<
    (typeof plan.chunks)[number],
    'id' | 'start' | 'end' | 'partition'
  >({
    rows: plan.valid ? plan.chunks : [],
    searchText: (chunk) => `${chunk.index} ${chunk.windowStart} ${chunk.windowEnd} ${chunk.partitionKey}`,
    sortValue: (chunk, key) => {
      if (key === 'id') return chunk.index;
      if (key === 'start') return chunk.windowStart;
      if (key === 'end') return chunk.windowEnd;
      return chunk.partitionKey;
    },
    initialSort: 'id',
    pageSize: 8,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePipeline) {
      notify('Select a pipeline to backfill.', 'warning');
      return;
    }
    if (!plan.valid) {
      notify(plan.error ?? 'Invalid backfill window.', 'error');
      return;
    }
    if (!isLiveMode) {
      notify(
        `Preview mode: validated ${plan.chunks.length} backfill window(s) for ${activePipeline.code}. Sign in with Google to persist them in PostgreSQL.`,
        'warning',
      );
      onClose();
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ count: number; dispatchedCount: number; message: string }>(
        `/pipelines/${activePipeline.id}/backfill`,
        {
          method: 'POST',
          body: JSON.stringify({
            windowStart: `${windowStart}T00:00:00Z`,
            windowEnd: `${windowEnd}T00:00:00Z`,
            granularity,
            partitionColumn: partitionColumn.trim() || undefined,
            replaceExistingWindow,
          }),
        },
      );
      notify(res.message, res.dispatchedCount > 0 ? 'success' : 'warning');
      onQueued?.();
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to queue backfill.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      title="Historical Time-Window Backfill"
      description={
        activePipeline
          ? `Queue deterministic half-open [start, end) reload windows for ${activePipeline.code}.`
          : 'Select a pipeline and date range to generate reload partitions.'
      }
      onClose={onClose}
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {!pipeline && pipelines.length > 0 && (
          <Field label="Target Pipeline" htmlFor="bf-pipeline">
            <select
              id="bf-pipeline"
              className={inputClass}
              value={selectedPipelineId}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                setSelectedPipelineId(nextId);
                const found = pipelines.find((p) => p.id === nextId);
                if (found) setPartitionColumn(found.watermarkColumn ?? '');
              }}
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
            </select>
          </Field>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Window Start (UTC, inclusive)" htmlFor="bf-start">
            <input
              id="bf-start"
              type="date"
              required
              className={inputClass}
              value={windowStart}
              onChange={(e) => setWindowStart(e.target.value)}
            />
          </Field>
          <Field label="Window End (UTC, exclusive)" htmlFor="bf-end">
            <input
              id="bf-end"
              type="date"
              required
              className={inputClass}
              value={windowEnd}
              onChange={(e) => setWindowEnd(e.target.value)}
            />
          </Field>
          <Field label="Chunk Granularity" htmlFor="bf-granularity">
            <select
              id="bf-granularity"
              className={inputClass}
              value={granularity}
              onChange={(e) => setGranularity(e.target.value as BackfillGranularity)}
            >
              <option value="single">Single window</option>
              <option value="daily">Daily chunks</option>
              <option value="weekly">Weekly chunks</option>
              <option value="monthly">Monthly chunks</option>
            </select>
          </Field>
          <Field label="Partition / Time Column" htmlFor="bf-part-col">
            <input
              id="bf-part-col"
              className={inputClass}
              value={partitionColumn}
              onChange={(e) => setPartitionColumn(e.target.value)}
              placeholder="PostingDate / ModifiedAt"
            />
          </Field>
        </div>

        <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={replaceExistingWindow}
            onChange={(e) => setReplaceExistingWindow(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-violet-600 focus:ring-violet-500"
          />
          <span className="space-y-0.5">
            <span className="block font-medium text-slate-900 dark:text-slate-100">
              Atomically replace existing window (time_window_replace)
            </span>
            <span className="block text-slate-500 dark:text-slate-400">
              {replaceExistingWindow
                ? 'Uses staging tables and ClickHouse REPLACE PARTITION to swap each window without duplicate rows.'
                : 'Appends rows directly into the destination table. May create duplicates if windows overlap.'}
            </span>
          </span>
        </label>

        {!plan.valid ? (
          <div className="flex items-center gap-2 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-3 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{plan.error}</span>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 dark:text-slate-100">
                <Layers className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                Generated Backfill Plan ({plan.chunks.length} window{plan.chunks.length === 1 ? '' : 's'})
              </span>
              <span className="font-mono text-[11px]">
                {replaceExistingWindow ? 'time_window_replace' : 'append'}
              </span>
            </div>
            <TableContainer
              toolbar={
                <TableToolbar
                  className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                  searchValue={chunkTable.search}
                  onSearchChange={chunkTable.onSearchChange}
                  searchPlaceholder="Search backfill windows..."
                />
              }
              footer={
                <TablePagination
                  page={chunkTable.page}
                  pageSize={chunkTable.pageSize}
                  totalItems={chunkTable.filtered.length}
                  onPageChange={chunkTable.setPage}
                  onPageSizeChange={chunkTable.setPageSize}
                  exportLabel="Export displayed backfill plan"
                  onExport={() =>
                    downloadTableCsv(
                      'backfill-plan',
                      ['ID', 'Window Start', 'Window End', 'Partition'],
                      chunkTable.pageRows.map((chunk) => [
                        chunk.index,
                        chunk.windowStart,
                        chunk.windowEnd,
                        chunk.partitionKey,
                      ]),
                    )
                  }
                />
              }
            >
              <Table>
                <TableHead>
                  <tr>
                    <TableHeaderCell
                      className="w-[72px]"
                      sortDir={chunkTable.sortKey === 'id' ? chunkTable.sortDir : null}
                      onSort={() => chunkTable.toggleSort('id')}
                    >
                      ID
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={chunkTable.sortKey === 'start' ? chunkTable.sortDir : null}
                      onSort={() => chunkTable.toggleSort('start')}
                    >
                      Window Start
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={chunkTable.sortKey === 'end' ? chunkTable.sortDir : null}
                      onSort={() => chunkTable.toggleSort('end')}
                    >
                      Window End
                    </TableHeaderCell>
                    <TableHeaderCell
                      align="end"
                      sortDir={chunkTable.sortKey === 'partition' ? chunkTable.sortDir : null}
                      onSort={() => chunkTable.toggleSort('partition')}
                    >
                      Partition
                    </TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {chunkTable.pageRows.length === 0 ? (
                    <TableState colSpan={4}>No backfill windows match this search.</TableState>
                  ) : (
                    chunkTable.pageRows.map((chunk) => (
                      <TableRow key={chunk.index}>
                        <TableIdCell id={chunk.index} />
                        <TableCell mono className="whitespace-nowrap">
                          <span dir="ltr">{chunk.windowStart}</span>
                        </TableCell>
                        <TableCell mono className="whitespace-nowrap">
                          <span dir="ltr">{chunk.windowEnd}</span>
                        </TableCell>
                        <TableCell mono align="end" className="text-violet-700 dark:text-violet-300 whitespace-nowrap">
                          {chunk.partitionKey}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" type="submit" disabled={!plan.valid || submitting || !activePipeline}>
            <CalendarRange className="w-3.5 h-3.5" />
            {submitting
              ? 'Queuing...'
              : `Queue ${plan.valid ? plan.chunks.length : 0} Backfill Window${plan.chunks.length === 1 ? '' : 's'}`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
