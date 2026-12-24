import { useEffect, useMemo, useState } from 'react';
import { Activity, Ban, CalendarRange, ShieldAlert, TerminalSquare, Trash2 } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_EXECUTIONS, DEMO_PIPELINES } from '../../shared/api/demo-seed';
import { DEMO_NODE_EXECUTIONS } from '../../shared/api/demo-seed-enterprise';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime, formatDuration, formatNumber } from '../../shared/lib/format';
import { useEntityTags } from '../../shared/lib/use-entity-tags';
import type { NodeExecutionDTO } from '../../shared/types/enterprise';
import type { ExecutionDTO, PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { PipelineComponentIcon } from '../designer/component-icons';
import { PIPELINE_ROLE_TONES, SEMANTIC_TONES } from '../../shared/ui/semantic-colors';
import {
  ActionIconButton,
  RefreshIconButton,
  SegmentedTabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableEntityGrid,
  TableEntityGridCard,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TablePagination,
  TableRow,
  TableToolbar,
  type SortDirection,
} from '../../shared/ui/DataTable';
import { Dialog, Drawer } from '../../shared/ui/Dialog';
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { useTableFilters } from '../../shared/ui/TableFilter';
import { TagFilterBar } from '../../shared/ui/TagManager';
import { BackfillModal } from '../pipelines/BackfillModal';
import { CdcStreamsSection } from './CdcStreamsSection';
import { CheckpointsSection } from './CheckpointsSection';

export function ExecutionsPage() {
  const { isLiveMode, locale, globalSearch, navigate, notify, t, can, canAccessRoute, activeTenantId } = useApp();
  const canReadPipelines = can('pipeline:read');
  const canBackfill = canReadPipelines && can('execution:trigger');
  const canCancel = can('execution:cancel');
  const canViewCheckpoints = can('audit:read');
  const canViewLogs = canAccessRoute('monitoring');
  const [nodeExecs, setNodeExecs] = useState<NodeExecutionDTO[]>([]);
  const [activeTab, setActiveTab] = useState<'runs' | 'checkpoints' | 'cdc'>('runs');
  const [executions, setExecutions] = useState<ExecutionDTO[]>([]);
  const [pipelines, setPipelines] = useState<PipelineDTO[]>([]);
  const [localSearch, setLocalSearch] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [sortKey, setSortKey] = useState<'id' | 'code' | 'pipeline' | 'trigger' | 'status' | 'rowsExtracted' | 'rowsLoaded' | 'durationMs'>('id');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selected, setSelected] = useState<ExecutionDTO | null>(null);
  const [backfillOpen, setBackfillOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<ExecutionDTO | null>(null);
  const [cancelTarget, setCancelTarget] = useState<ExecutionDTO | null>(null);
  const [acting, setActing] = useState(false);

  const isQueued = (status: ExecutionDTO['status']) => status === 'queued' || status === 'pending';
  const isCancellable = (status: ExecutionDTO['status']) =>
    status === 'queued' || status === 'pending' || status === 'running' || status === 'retrying';

  const load = () => {
    if (!isLiveMode) {
      setExecutions(DEMO_EXECUTIONS);
      setPipelines(canReadPipelines ? DEMO_PIPELINES : []);
      return;
    }
    const tenantQuery = typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
    Promise.all([
      apiRequest<{ executions: ExecutionDTO[] }>(`/executions${tenantQuery}`),
      canReadPipelines
        ? apiRequest<{ pipelines: PipelineDTO[] }>(`/pipelines${tenantQuery}`).catch(() => null)
        : null,
    ])
      .then(([eRes, pRes]) => {
        setExecutions(eRes.executions);
        setPipelines(pRes?.pipelines ?? []);
      })
      .catch(() => {
        setExecutions([]);
        setPipelines([]);
      });
  };

  useEffect(() => {
    load();
  }, [isLiveMode, activeTenantId, canReadPipelines]);

  const executionIds = useMemo(() => executions.map((e) => e.id), [executions]);
  const { availableTags, selectedTagId, setSelectedTagId, matchesTagFilter } = useEntityTags(
    'execution',
    executionIds,
  );

  const confirmRemove = async () => {
    if (!removeTarget) return;
    setActing(true);
    try {
      if (!isLiveMode) {
        setExecutions((prev) => prev.filter((exe) => exe.id !== removeTarget.id));
      } else {
        await apiRequest(`/executions/${removeTarget.id}`, { method: 'DELETE' });
        load();
      }
      if (selected?.id === removeTarget.id) setSelected(null);
      notify(`Removed queued execution ${removeTarget.executionCode}.`, 'success');
      setRemoveTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove queued execution.', 'error');
    } finally {
      setActing(false);
    }
  };

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    setActing(true);
    try {
      if (!isLiveMode) {
        setExecutions((prev) =>
          prev.map((exe) => (exe.id === cancelTarget.id ? { ...exe, status: 'cancelled', currentStage: 'cancelled_by_user' } : exe)),
        );
      } else {
        await apiRequest(`/executions/${cancelTarget.id}/cancel`, { method: 'POST' });
        load();
      }
      notify(`Cancelled execution ${cancelTarget.executionCode}.`, 'success');
      setCancelTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to cancel execution.', 'error');
    } finally {
      setActing(false);
    }
  };

  const toggleSort = (key: typeof sortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('desc');
    } else {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    }
  };

  const executionFilterDefs = useMemo(
    () => [
      { id: 'id', label: 'ID', type: 'number' as const, accessor: (e: ExecutionDTO) => e.id },
      { id: 'code', label: 'Code', type: 'text' as const, accessor: (e: ExecutionDTO) => e.executionCode },
      {
        id: 'pipeline',
        label: 'Pipeline',
        type: 'text' as const,
        accessor: (e: ExecutionDTO) => e.pipelineName ?? e.pipelineCode ?? `Pipeline #${e.pipelineId}`,
      },
      { id: 'trigger', label: 'Trigger', type: 'select' as const, accessor: (e: ExecutionDTO) => e.triggerType },
      { id: 'status', label: 'Status', type: 'select' as const, accessor: (e: ExecutionDTO) => e.status },
      { id: 'stage', label: 'Stage', type: 'text' as const, accessor: (e: ExecutionDTO) => e.currentStage.replace(/_/g, ' ') },
    ],
    [],
  );
  const executionFilters = useTableFilters(executions, executionFilterDefs);

  const q = (localSearch || globalSearch).trim().toLowerCase();
  const filtered = executionFilters.filteredRows
    .filter((e) => {
      if (!matchesTagFilter(e.id)) return false;
      if (!q) return true;
      return (
        String(e.id).includes(q) ||
        e.executionCode.toLowerCase().includes(q) ||
        (e.pipelineCode ?? '').toLowerCase().includes(q) ||
        (e.pipelineName ?? '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const dir = sortDir === 'desc' ? -1 : 1;
      if (sortKey === 'id') return (a.id - b.id) * dir;
      if (sortKey === 'pipeline') return (a.pipelineName ?? a.pipelineCode ?? '').localeCompare(b.pipelineName ?? b.pipelineCode ?? '') * dir;
      if (sortKey === 'trigger') return a.triggerType.localeCompare(b.triggerType) * dir;
      if (sortKey === 'status') return a.status.localeCompare(b.status) * dir;
      if (sortKey === 'rowsExtracted') return (a.rowsExtracted - b.rowsExtracted) * dir;
      if (sortKey === 'rowsLoaded') return (a.rowsLoaded - b.rowsLoaded) * dir;
      if (sortKey === 'durationMs') return ((a.durationMs ?? 0) - (b.durationMs ?? 0)) * dir;
      return a.executionCode.localeCompare(b.executionCode) * dir;
    });
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow={locale === 'fa' ? 'عملیات اجرا' : 'OPERATIONS'}
        title={t.nav.executions}
        description="Persisted execution instances, checkpoints, row reconciliation, and CDC log readers."
        countLabel={visibleCountLabel([{ count: executions.length, singular: 'run' }])}
        icon={Activity}
        actions={canBackfill &&
          <Button size="sm" variant="primary" onClick={() => setBackfillOpen(true)}>
            <CalendarRange className="w-3.5 h-3.5" />
            Historical Backfill
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          ariaLabel="Execution views"
          value={activeTab}
          onChange={(tab) => setActiveTab(tab)}
          options={[
            { id: 'runs', label: 'Execution Runs', count: executions.length },
            ...(canViewCheckpoints ? [{ id: 'checkpoints' as const, label: 'Checkpoints & Recovery' }] : []),
            { id: 'cdc', label: 'CDC Log Readers' },
          ]}
        />
      </div>

      {activeTab === 'checkpoints' && canViewCheckpoints ? (
        <CheckpointsSection />
      ) : activeTab === 'cdc' ? (
        <CdcStreamsSection pipelines={pipelines} />
      ) : (
        <div className="space-y-4 min-w-0 max-w-full">
          <TableContainer
            toolbar={
                <TableToolbar
                  className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                  searchValue={localSearch}
                  onSearchChange={(val) => {
                    setLocalSearch(val);
                    setPage(1);
                  }}
                  searchPlaceholder="Search executions by ID, code, or pipeline..."
                  tableFilter={{
                    columns: executionFilters.columns,
                    rules: executionFilters.rules,
                    onChange: (next) => {
                      executionFilters.setRules(next);
                      setPage(1);
                    },
                  }}
                  viewMode={viewMode === 'grid' ? 'grid' : 'list'}
                  onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
                  filters={
                    availableTags.length > 0 ? (
                      <TagFilterBar
                        tags={availableTags}
                        selectedTagId={selectedTagId}
                        onSelect={(id) => {
                          setSelectedTagId(id);
                          setPage(1);
                        }}
                      />
                    ) : undefined
                  }
                  actions={
                    <>
                      {canBackfill && <Button size="sm" variant="secondary" onClick={() => setBackfillOpen(true)}>
                        <CalendarRange className="w-3.5 h-3.5" />
                        Backfill
                      </Button>}
                      <RefreshIconButton label="Refresh executions" onClick={load} />
                    </>
                  }
                />
            }
            footer={
              filtered.length > 0 ? (
                <TablePagination
                  page={page}
                  pageSize={pageSize}
                  totalItems={filtered.length}
                  onPageChange={setPage}
                  onPageSizeChange={(n) => {
                    setPageSize(n);
                    setPage(1);
                  }}
                  onExport={() =>
                    downloadTableCsv(
                      'executions',
                      ['ID', 'Code', 'Pipeline', 'Trigger', 'Status', 'Extracted', 'Loaded', 'Duration'],
                      filtered.map((exe) => [
                        exe.id,
                        exe.executionCode,
                        exe.pipelineName ?? exe.pipelineCode ?? '',
                        exe.triggerType,
                        exe.status,
                        exe.rowsExtracted,
                        exe.rowsLoaded,
                        exe.durationMs,
                      ]),
                    )
                  }
                  exportLabel="Export displayed executions"
                />
              ) : undefined
            }
          >
            {filtered.length === 0 ? (
              <EmptyState
                title={executions.length === 0 && !q && executionFilters.activeCount === 0 && !selectedTagId ? 'No executions yet' : t.common.noResults}
                description="Execution records will appear here once pipelines are triggered or backfilled."
                icon={Activity}
              />
            ) : viewMode === 'grid' ? (
              <TableEntityGrid>
                {paged.map((exe) => (
                  <TableEntityGridCard
                    key={exe.id}
                    selected={selected?.id === exe.id}
                    onClick={() => {
                      setSelected(exe);
                      if (!isLiveMode) {
                        setNodeExecs(DEMO_NODE_EXECUTIONS);
                      } else {
                        apiRequest<{ nodes: NodeExecutionDTO[] }>(`/executions/${exe.id}/nodes`)
                          .then((res) => setNodeExecs(res.nodes))
                          .catch(() => setNodeExecs([]));
                      }
                    }}
                    title={exe.executionCode}
                    subtitle={`#${exe.id} · ${exe.pipelineName ?? exe.pipelineCode ?? `#${exe.pipelineId}`}`}
                    status={<StatusLabel status={exe.status} />}
                    meta={
                      <p className="text-ink-muted tabular-nums">
                        {formatNumber(exe.rowsLoaded, locale)} loaded · {formatDuration(exe.durationMs)}
                      </p>
                    }
                    actions={canCancel && (isQueued(exe.status) || isCancellable(exe.status)) ? (
                      <>
                        {isQueued(exe.status) && (
                          <ActionIconButton
                            tone="danger"
                            label={`Remove queued execution ${exe.executionCode}`}
                            onClick={() => setRemoveTarget(exe)}
                          >
                            <Trash2 className="w-4 h-4" strokeWidth={1.7} />
                          </ActionIconButton>
                        )}
                        {isCancellable(exe.status) && !isQueued(exe.status) && (
                          <ActionIconButton
                            tone="danger"
                            label={`Cancel execution ${exe.executionCode}`}
                            onClick={() => setCancelTarget(exe)}
                          >
                            <Ban className="w-4 h-4" strokeWidth={1.7} />
                          </ActionIconButton>
                        )}
                      </>
                    ) : undefined}
                  />
                ))}
              </TableEntityGrid>
            ) : (
              <Table>
                <TableHead>
                  <tr>
                    <TableHeaderCell sortDir={sortKey === 'id' ? sortDir : null} onSort={() => toggleSort('id')} className="w-[76px]">
                      ID
                    </TableHeaderCell>
                    <TableHeaderCell sortDir={sortKey === 'code' ? sortDir : null} onSort={() => toggleSort('code')}>
                      Code
                    </TableHeaderCell>
                    <TableHeaderCell sortDir={sortKey === 'pipeline' ? sortDir : null} onSort={() => toggleSort('pipeline')}>
                      Pipeline / Stage
                    </TableHeaderCell>
                    <TableHeaderCell sortDir={sortKey === 'trigger' ? sortDir : null} onSort={() => toggleSort('trigger')}>
                      Trigger
                    </TableHeaderCell>
                    <TableHeaderCell sortDir={sortKey === 'status' ? sortDir : null} onSort={() => toggleSort('status')}>
                      Status
                    </TableHeaderCell>
                    <TableHeaderCell
                      align="end"
                      sortDir={sortKey === 'rowsExtracted' ? sortDir : null}
                      onSort={() => toggleSort('rowsExtracted')}
                    >
                      Extracted
                    </TableHeaderCell>
                    <TableHeaderCell
                      align="end"
                      sortDir={sortKey === 'rowsLoaded' ? sortDir : null}
                      onSort={() => toggleSort('rowsLoaded')}
                    >
                      Loaded
                    </TableHeaderCell>
                    <TableHeaderCell
                      align="end"
                      sortDir={sortKey === 'durationMs' ? sortDir : null}
                      onSort={() => toggleSort('durationMs')}
                    >
                      Duration
                    </TableHeaderCell>
                    {canCancel && (
                      <TableHeaderCell align="end" className="sticky end-0 bg-surface-muted z-[1]">
                        Actions
                      </TableHeaderCell>
                    )}
                  </tr>
                </TableHead>
                <TableBody>
                  {paged.map((exe) => {
                    return (
                      <TableRow
                        key={exe.id}
                        interactive
                        selected={selected?.id === exe.id}
                        onClick={() => {
                          setSelected(exe);
                          if (!isLiveMode) {
                            setNodeExecs(DEMO_NODE_EXECUTIONS);
                          } else {
                            apiRequest<{ nodes: NodeExecutionDTO[] }>(`/executions/${exe.id}/nodes`)
                              .then((res) => setNodeExecs(res.nodes))
                              .catch(() => setNodeExecs([]));
                          }
                        }}
                      >
                        <TableIdCell id={exe.id} />
                        <TableCell mono className="text-ink whitespace-nowrap max-w-[180px] truncate">
                          <span title={exe.executionCode}>{exe.executionCode}</span>
                        </TableCell>
                        <TableCell className="max-w-[240px]">
                          <p className="text-xs font-medium text-ink truncate" title={exe.pipelineName ?? exe.pipelineCode ?? ''}>
                            {exe.pipelineName ?? exe.pipelineCode}
                          </p>
                          <p className="text-[11px] text-ink-muted font-mono mt-0.5 truncate">{exe.currentStage}</p>
                        </TableCell>
                        <TableCell className="text-xs text-ink-muted whitespace-nowrap">
                          {exe.triggerType} · {exe.workerId ?? 'unassigned'}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <StatusLabel status={exe.status} />
                        </TableCell>
                        <TableCell align="end" mono className="whitespace-nowrap">
                          {formatNumber(exe.rowsExtracted, locale)}
                        </TableCell>
                        <TableCell align="end" mono className="whitespace-nowrap">
                          {formatNumber(exe.rowsLoaded, locale)}
                        </TableCell>
                        <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                          {formatDuration(exe.durationMs)}
                        </TableCell>
                        {canCancel && (
                          <TableCell align="end" className="whitespace-nowrap sticky end-0 bg-surface z-[1]">
                            <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                              {isQueued(exe.status) && (
                                <ActionIconButton
                                  tone="danger"
                                  label={`Remove queued execution ${exe.executionCode}`}
                                  onClick={() => setRemoveTarget(exe)}
                                >
                                  <Trash2 className="w-4 h-4" strokeWidth={1.7} />
                                </ActionIconButton>
                              )}
                              {isCancellable(exe.status) && !isQueued(exe.status) && (
                                <ActionIconButton
                                  tone="danger"
                                  label={`Cancel execution ${exe.executionCode}`}
                                  onClick={() => setCancelTarget(exe)}
                                >
                                  <Ban className="w-4 h-4" strokeWidth={1.7} />
                                </ActionIconButton>
                              )}
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </TableContainer>
        </div>
      )}

      <Drawer
        open={Boolean(selected)}
        title={selected?.executionCode ?? ''}
        subtitle={selected?.pipelineName}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <div className="space-y-5 text-xs">
            <StatusLabel status={selected.status} />
            <dl className="grid grid-cols-2 gap-4">
              <div>
                <dt className="text-slate-500">Started</dt>
                <dd className="font-mono mt-0.5 text-slate-900 dark:text-slate-100">
                  {formatDateTime(selected.startedAt, locale)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Duration</dt>
                <dd className="font-mono mt-0.5 text-slate-900 dark:text-slate-100">
                  {formatDuration(selected.durationMs)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Watermark Before</dt>
                <dd className="font-mono mt-0.5 text-slate-900 dark:text-slate-100">
                  {selected.watermarkBefore ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Watermark After</dt>
                <dd className="font-mono mt-0.5 text-slate-900 dark:text-slate-100">
                  {selected.watermarkAfter ?? 'Uncommitted'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Extracted / Loaded / Rejected</dt>
                <dd className="font-mono tabular-nums mt-0.5 text-slate-900 dark:text-slate-100">
                  {formatNumber(selected.rowsExtracted, locale)} / {formatNumber(selected.rowsLoaded, locale)} /{' '}
                  {formatNumber(selected.rowsRejected, locale)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Retries / Worker</dt>
                <dd className="font-mono mt-0.5 text-slate-900 dark:text-slate-100">
                  {selected.retryNumber} · {selected.workerId ?? 'Awaiting worker'}
                </dd>
              </div>
            </dl>
            {selected.errorMessage && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 text-red-700 dark:text-red-300">
                <p className="font-medium">Failure Detail</p>
                <p className="mt-1 font-mono text-[11px]">{selected.errorMessage}</p>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {canCancel && isQueued(selected.status) && (
                <Button size="sm" variant="danger" onClick={() => setRemoveTarget(selected)}>
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove queued run
                </Button>
              )}
              {canCancel && isCancellable(selected.status) && !isQueued(selected.status) && (
                <Button size="sm" variant="danger" onClick={() => setCancelTarget(selected)}>
                  <Ban className="w-3.5 h-3.5" />
                  Cancel run
                </Button>
              )}
              {canAccessRoute('quarantine') && <Button size="sm" variant="secondary" onClick={() => navigate('quarantine')}>
                <ShieldAlert className="w-3.5 h-3.5" />
                Inspect Quarantined Rows
              </Button>}
              {canViewLogs && <Button size="sm" variant="secondary" onClick={() => navigate('monitoring')}>
                <TerminalSquare className="w-3.5 h-3.5" />
                Open Filtered Logs
              </Button>}
            </div>

            {nodeExecs.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                  Node-Level Execution Timeline
                </h3>
                <ol className="space-y-0">
                  {nodeExecs.map((ne, index) => {
                    const tone = SEMANTIC_TONES[PIPELINE_ROLE_TONES[ne.category] ?? 'slate'];
                    return (
                    <li
                      key={ne.id}
                      onClick={canViewLogs ? () => navigate('monitoring') : undefined}
                      className={`flex items-start gap-3 ${canViewLogs ? 'cursor-pointer' : ''}`}
                    >
                      <div className="flex flex-col items-center shrink-0">
                        <span className={`rounded-full ${tone.iconCircle} p-0.5`}>
                          <PipelineComponentIcon componentId={ne.componentId} category={ne.category} size="sm" />
                        </span>
                        {index < nodeExecs.length - 1 && (
                          <span className="w-px flex-1 min-h-[16px] bg-line mt-1" aria-hidden="true" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0 rounded-2xl border border-line bg-surface-subtle/50 p-2.5 hover:border-violet-400 space-y-1 mb-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-ink">{ne.nodeLabel}</span>
                        <StatusLabel status={ne.status} />
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                        <span>in: {formatNumber(ne.inputRows, locale)}</span>
                        <span>out: {formatNumber(ne.outputRows, locale)}</span>
                        <span className={ne.rejectedRows > 0 ? 'text-red-600' : ''}>
                          rej: {formatNumber(ne.rejectedRows, locale)}
                        </span>
                        <span>{formatDuration(ne.durationMs)}</span>
                        {ne.throughputRowsPerSec && <span>{formatNumber(ne.throughputRowsPerSec, locale)} r/s</span>}
                      </div>
                      {ne.warningMessage && (
                        <p className="text-[10px] text-amber-700 dark:text-amber-400">{ne.warningMessage}</p>
                      )}
                      {ne.errorMessage && (
                        <p className="text-[10px] text-red-700 dark:text-red-400">{ne.errorMessage}</p>
                      )}
                      </div>
                    </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </div>
        )}
      </Drawer>

      <BackfillModal
        open={canBackfill && backfillOpen}
        pipeline={null}
        pipelines={pipelines}
        onClose={() => setBackfillOpen(false)}
        onQueued={() => load()}
      />

      <Dialog
        open={Boolean(removeTarget)}
        title="Remove queued execution"
        description={removeTarget ? `Remove ${removeTarget.executionCode}?` : ''}
        onClose={() => {
          if (!acting) setRemoveTarget(null);
        }}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" disabled={acting} onClick={() => setRemoveTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={acting} onClick={() => void confirmRemove()}>
              {acting ? 'Removing...' : 'Remove'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-secondary">
          This drops the queued run before the Python worker starts it.
        </p>
      </Dialog>

      <Dialog
        open={Boolean(cancelTarget)}
        title="Cancel execution"
        description={cancelTarget ? `Cancel ${cancelTarget.executionCode}?` : ''}
        onClose={() => {
          if (!acting) setCancelTarget(null);
        }}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" disabled={acting} onClick={() => setCancelTarget(null)}>
              Keep running
            </Button>
            <Button variant="danger" disabled={acting} onClick={() => void confirmCancel()}>
              {acting ? 'Cancelling...' : 'Cancel run'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-secondary">
          The run is marked cancelled so the worker can stop it.
        </p>
      </Dialog>
    </div>
  );
}
