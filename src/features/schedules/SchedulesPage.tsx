import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, Eye, Play, RefreshCw } from 'lucide-react';
import {
  estimateNextRunAt,
  formatScheduleRuntime,
  formatScheduleType,
} from '../../server/domain/schedule-logic';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type { AirflowDagSyncRow } from '../../shared/lib/phase4-ops';
import { useEntityTags } from '../../shared/lib/use-entity-tags';
import type { PipelineScheduleDTO } from '../../shared/types/enterprise';
import type { PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import {
  ActionIconButton,
  SegmentedTabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TablePagination,
  TableRow,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { SectionHero } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { TagFilterBar, TagList, TagPicker } from '../../shared/ui/TagManager';
import { ScheduleModal } from '../designer/ScheduleModal';

interface AirflowDagsResponse {
  configured: boolean;
  status: 'ok' | 'error' | 'not_configured';
  message: string;
  dags: AirflowDagSyncRow[];
}

export function SchedulesPage() {
  const { infrastructure, locale, notify, activeTenantId, globalSearch, t } = useApp();
  const [pipelines, setPipelines] = useState<PipelineDTO[]>([]);
  const [dags, setDags] = useState<AirflowDagSyncRow[]>([]);
  const [schedules, setSchedules] = useState<PipelineScheduleDTO[]>([]);
  const [airflowConfigured, setAirflowConfigured] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [triggeringDagId, setTriggeringDagId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'disabled' | 'unscheduled'>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [detailTarget, setDetailTarget] = useState<{
    pipeline: PipelineDTO;
    schedule: PipelineScheduleDTO | null;
    dag: AirflowDagSyncRow | null;
  } | null>(null);
  const [editScheduleTarget, setEditScheduleTarget] = useState<{
    pipelineId: number;
    pipelineName: string;
    schedule: PipelineScheduleDTO | null;
  } | null>(null);

  const airflow = infrastructure.find((i) => i.id === 'airflow');

  const load = useCallback(async () => {
    try {
      const tenantQuery = typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
      const [pipeRes, dagRes, schRes] = await Promise.all([
        apiRequest<{ pipelines: PipelineDTO[] }>(`/pipelines${tenantQuery}`),
        apiRequest<AirflowDagsResponse>('/airflow/dags').catch(() => ({
          configured: false,
          status: 'not_configured' as const,
          message: '',
          dags: [],
        })),
        apiRequest<{ schedules: PipelineScheduleDTO[] }>(`/schedules${tenantQuery}`).catch(() => ({
          schedules: [],
        })),
      ]);
      setPipelines(pipeRes.pipelines);
      setDags(dagRes.dags);
      setSchedules(schRes.schedules);
      setAirflowConfigured(dagRes.configured);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load schedules.', 'error');
    }
  }, [activeTenantId, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const scheduleIds = useMemo(() => schedules.map((s) => s.id), [schedules]);
  const {
    availableTags,
    selectedTagId,
    setSelectedTagId,
    getTagsFor,
    matchesTagFilter,
    createTag,
    assignTag,
    unassignTag,
  } = useEntityTags('schedule', scheduleIds);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await apiRequest<AirflowDagsResponse>('/airflow/sync', { method: 'POST' });
      setDags(res.dags);
      setAirflowConfigured(res.configured);
      notify(res.message, res.status === 'ok' ? 'success' : 'warning');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Airflow sync failed.', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleEnabled = async (schedule: PipelineScheduleDTO) => {
    const nextEnabled = !schedule.enabled;
    setTogglingId(schedule.id);
    try {
      const res = await apiRequest<{ schedule: PipelineScheduleDTO; airflowNotice?: string }>(
        `/schedules/${schedule.id}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ enabled: nextEnabled }),
        },
      );
      setSchedules((prev) => prev.map((s) => (s.id === schedule.id ? res.schedule : s)));
      notify(
        res.airflowNotice
          ? `Schedule ${nextEnabled ? 'enabled' : 'disabled'}. ${res.airflowNotice}`
          : `Schedule ${nextEnabled ? 'enabled' : 'disabled'}.`,
        res.airflowNotice ? 'warning' : 'success',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update schedule status.', 'error');
    } finally {
      setTogglingId(null);
    }
  };

  const handleTrigger = async (dagId: string) => {
    setTriggeringDagId(dagId);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        `/airflow/dags/${encodeURIComponent(dagId)}/trigger`,
        { method: 'POST' },
      );
      notify(res.message, res.ok ? 'success' : 'warning');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to trigger DAG.', 'error');
    } finally {
      setTriggeringDagId(null);
    }
  };

  const rows = useMemo(() => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    return pipelines
      .map((p) => {
        const sch = schedules.find((s) => s.pipelineId === p.id) ?? null;
        const dag = dags.find((d) => d.pipelineId === p.id) ?? null;
        return { pipeline: p, schedule: sch, dag };
      })
      .filter(({ pipeline, schedule }) => {
        if (statusFilter === 'enabled' && (!schedule || !schedule.enabled)) return false;
        if (statusFilter === 'disabled' && (!schedule || schedule.enabled)) return false;
        if (statusFilter === 'unscheduled' && schedule !== null) return false;
        if (selectedTagId !== null && (!schedule || !matchesTagFilter(schedule.id))) return false;
        if (!q) return true;
        return (
          String(schedule?.id ?? pipeline.id).includes(q) ||
          pipeline.name.toLowerCase().includes(q) ||
          pipeline.code.toLowerCase().includes(q)
        );
      });
  }, [pipelines, schedules, dags, statusFilter, localSearch, globalSearch, selectedTagId, matchesTagFilter]);

  const paged = rows.slice((page - 1) * pageSize, page * pageSize);

  const enabledCount = pipelines.filter((p) => schedules.some((s) => s.pipelineId === p.id && s.enabled)).length;
  const disabledCount = pipelines.filter((p) => schedules.some((s) => s.pipelineId === p.id && !s.enabled)).length;
  const unscheduledCount = pipelines.filter((p) => !schedules.some((s) => s.pipelineId === p.id)).length;

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <SectionHero
        eyebrow="ORCHESTRATION"
        title={t.nav.schedules}
        description="Readable pipeline execution policies with inline status toggles synced to PostgreSQL and Airflow."
        countLabel={`${pipelines.length} policies`}
        icon={CalendarClock}
      />

      {!airflowConfigured && airflow?.status !== 'connected' && (
        <div className="rounded-[var(--gradian-radius-popover)] border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
          Apache Airflow is not yet connected (configure <span className="font-mono">AIRFLOW_API_URL</span>). Schedules are saved in PostgreSQL and will reconcile automatically once Airflow is connected.
        </div>
      )}

      <TableContainer
        toolbar={
          <div className="flex flex-col gap-3">
            <TableToolbar
              className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
              searchValue={localSearch}
              onSearchChange={(val) => {
                setLocalSearch(val);
                setPage(1);
              }}
              searchPlaceholder="Search schedules by ID, pipeline name, or code..."
              filters={
                <SegmentedTabs
                  ariaLabel="Filter schedules by status"
                  value={statusFilter}
                  onChange={(val) => {
                    setStatusFilter(val);
                    setPage(1);
                  }}
                  options={[
                    { id: 'all', label: 'All', count: pipelines.length },
                    { id: 'enabled', label: 'Enabled', count: enabledCount },
                    { id: 'disabled', label: 'Disabled', count: disabledCount },
                    { id: 'unscheduled', label: 'Unscheduled', count: unscheduledCount },
                  ]}
                />
              }
              actions={
                <>
                  <Button size="sm" variant="secondary" onClick={() => void load()}>
                    <RefreshCw className="w-3.5 h-3.5" />
                    Refresh
                  </Button>
                  <Button size="sm" variant="primary" onClick={handleSync} disabled={syncing}>
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    {syncing ? 'Syncing...' : 'Sync Airflow'}
                  </Button>
                </>
              }
            />
            <TagFilterBar
              tags={availableTags}
              selectedTagId={selectedTagId}
              onSelect={(id) => {
                setSelectedTagId(id);
                setPage(1);
              }}
            />
          </div>
        }
        footer={
          rows.length > 0 ? (
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalItems={rows.length}
              onPageChange={setPage}
              onPageSizeChange={(n) => {
                setPageSize(n);
                setPage(1);
              }}
            />
          ) : undefined
        }
      >
        {rows.length === 0 ? (
          <EmptyState
            title="No schedule policies found"
            description="No pipelines matched your current search or filter criteria."
            icon={CalendarClock}
          />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell className="w-[76px]">ID</TableHeaderCell>
                <TableHeaderCell>Pipeline Name</TableHeaderCell>
                <TableHeaderCell>Schedule Type</TableHeaderCell>
                <TableHeaderCell>Runtime</TableHeaderCell>
                <TableHeaderCell>Tags</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Last Run</TableHeaderCell>
                <TableHeaderCell>Next Run</TableHeaderCell>
                <TableHeaderCell align="end">Actions</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {paged.map(({ pipeline: p, schedule: sch, dag }) => {
                const typeLabel = sch ? formatScheduleType(sch) : 'Manual Only';
                const runtimeLabel = sch ? formatScheduleRuntime(sch) : 'On demand';
                const nextRunIso = sch ? estimateNextRunAt(sch) : null;
                const lastRunAt = sch?.lastRunAt ?? p.lastExecutedAt ?? null;
                const lastRunStatus = sch?.lastRunStatus ?? p.lastExecutionStatus ?? null;
                const isBusy = togglingId === sch?.id;
                const rowTags = sch ? getTagsFor(sch.id) : [];

                return (
                  <TableRow
                    key={p.id}
                    interactive
                    selected={detailTarget?.pipeline.id === p.id}
                    onClick={() => setDetailTarget({ pipeline: p, schedule: sch, dag })}
                  >
                    <TableIdCell id={sch?.id ?? null} />
                    <TableCell className="max-w-[240px]">
                      <p className="font-medium text-ink truncate" title={p.name}>{p.name}</p>
                      <p className="text-[11px] font-mono text-ink-muted truncate">{p.code}</p>
                    </TableCell>
                    <TableCell className="text-xs font-medium text-ink whitespace-nowrap">
                      {typeLabel}
                    </TableCell>
                    <TableCell className="text-xs text-ink-muted whitespace-nowrap">
                      {runtimeLabel}
                    </TableCell>
                    <TableCell className="min-w-[130px]">
                      {sch ? (
                        <div className="flex items-center gap-1 flex-wrap" onClick={(e) => e.stopPropagation()}>
                          <TagList
                            tags={rowTags}
                            maxVisible={2}
                            emptyLabel=""
                            onRemove={(tag) => void unassignTag(tag.id, 'schedule', sch.id)}
                          />
                          <TagPicker
                            entityType="schedule"
                            entityId={sch.id}
                            availableTags={availableTags}
                            assignedTags={rowTags}
                            onAssign={assignTag}
                            onUnassign={unassignTag}
                            onCreateTag={createTag}
                            align="start"
                          />
                        </div>
                      ) : (
                        <span className="text-[11px] text-ink-subtle">—</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div onClick={(e) => e.stopPropagation()}>
                        {sch ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleEnabled(sch)}
                            className={`inline-flex items-center gap-2 rounded-md px-2.5 py-1 text-[11px] font-medium border transition-colors cursor-pointer ${
                              sch.enabled
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                                : 'border-line bg-surface-muted text-ink-muted'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                sch.enabled ? 'bg-emerald-500' : 'bg-slate-400'
                              }`}
                            />
                            {sch.enabled ? 'Enabled' : 'Disabled'}
                          </button>
                        ) : (
                          <span className="text-[11px] text-ink-subtle">Unscheduled</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap">
                      {lastRunAt ? (
                        <div className="space-y-0.5">
                          <span className="tabular-nums text-ink-secondary block">
                            {formatDateTime(lastRunAt, locale)}
                          </span>
                          {lastRunStatus && <StatusLabel status={lastRunStatus} />}
                        </div>
                      ) : (
                        <span className="text-ink-subtle">—</span>
                      )}
                    </TableCell>
                    <TableCell mono className="text-ink-muted whitespace-nowrap">
                      {nextRunIso ? formatDateTime(nextRunIso, locale) : '—'}
                    </TableCell>
                    <TableCell align="end" className="whitespace-nowrap">
                      <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <ActionIconButton
                          label={`Inspect ${p.name}`}
                          onClick={() => setDetailTarget({ pipeline: p, schedule: sch, dag })}
                        >
                          <Eye className="w-4 h-4" strokeWidth={1.7} />
                        </ActionIconButton>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setEditScheduleTarget({
                              pipelineId: p.id,
                              pipelineName: p.name,
                              schedule: sch,
                            })
                          }
                        >
                          <CalendarClock className="w-3.5 h-3.5" />
                          {sch ? 'Edit' : 'Schedule'}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableContainer>

      <Dialog
        open={Boolean(detailTarget)}
        title={detailTarget ? detailTarget.pipeline.name : ''}
        description="Schedule policy and Airflow orchestration details"
        onClose={() => setDetailTarget(null)}
        maxWidthClass="max-w-lg"
      >
        {detailTarget && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-line p-3">
                <p className="text-ink-muted">Schedule Type</p>
                <p className="mt-1 font-medium text-ink">
                  {detailTarget.schedule ? formatScheduleType(detailTarget.schedule) : 'Manual Only'}
                </p>
              </div>
              <div className="rounded-lg border border-line p-3">
                <p className="text-ink-muted">Runtime</p>
                <p className="mt-1 font-medium text-ink">
                  {detailTarget.schedule ? formatScheduleRuntime(detailTarget.schedule) : 'On demand'}
                </p>
              </div>
              <div className="rounded-lg border border-line p-3">
                <p className="text-ink-muted">Airflow DAG ID</p>
                <p className="mt-1 font-mono text-ink break-all">
                  {detailTarget.dag?.dagId ?? detailTarget.schedule?.airflowDagId ?? 'Not synced'}
                </p>
              </div>
              <div className="rounded-lg border border-line p-3">
                <p className="text-ink-muted">Sync Status</p>
                <div className="mt-1">
                  <StatusLabel status={detailTarget.dag?.syncStatus ?? 'not_configured'} />
                </div>
              </div>
              <div className="rounded-lg border border-line p-3">
                <p className="text-ink-muted">Cron Expression</p>
                <p className="mt-1 font-mono text-ink">
                  {detailTarget.schedule?.cronExpression ?? '—'}
                </p>
              </div>
              <div className="rounded-lg border border-line p-3">
                <p className="text-ink-muted">Timezone</p>
                <p className="mt-1 font-mono text-ink">
                  {detailTarget.schedule?.timezone ?? 'UTC'}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-line-subtle">
              {detailTarget.dag?.dagId ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={triggeringDagId === detailTarget.dag.dagId}
                  onClick={() => void handleTrigger(detailTarget.dag!.dagId)}
                >
                  <Play className="w-3.5 h-3.5" />
                  Trigger DAG
                </Button>
              ) : (
                <span className="text-[11px] text-ink-subtle">Configure Airflow to trigger DAGs directly.</span>
              )}
              <Button variant="secondary" onClick={() => setDetailTarget(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      <ScheduleModal
        open={Boolean(editScheduleTarget)}
        pipelineId={editScheduleTarget?.pipelineId ?? null}
        pipelineName={editScheduleTarget?.pipelineName ?? ''}
        initialSchedule={editScheduleTarget?.schedule ?? null}
        onClose={() => setEditScheduleTarget(null)}
        onSaved={() => {
          void load();
        }}
      />
    </div>
  );
}
