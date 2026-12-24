import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, GitBranch, Pencil, Play, RefreshCw, Trash2 } from 'lucide-react';
import {
  COMMON_TIMEZONES,
  estimateNextRunAt,
  formatScheduleRuntime,
  formatScheduleType,
  validateScheduleConfig,
  type ScheduleMode,
} from '../../server/domain/schedule-logic';
import { PLATFORM_TIMEZONE } from '../../shared/config/platform-defaults';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime } from '../../shared/lib/format';
import type { AirflowDagSyncRow } from '../../shared/lib/phase4-ops';
import { useEntityTags } from '../../shared/lib/use-entity-tags';
import type { PipelineScheduleDTO } from '../../shared/types/enterprise';
import type { ExecutionDTO, PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import {
  ActionIconButton,
  EditSessionActions,
  RefreshIconButton,
  type SortDirection,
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
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, inputClass } from '../../shared/ui/FormPrimitives';
import { IconBadge } from '../../shared/ui/IconBadge';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { useTableFilters } from '../../shared/ui/TableFilter';
import { TagFilterBar } from '../../shared/ui/TagManager';

interface AirflowDagsResponse {
  configured: boolean;
  status: 'ok' | 'error' | 'not_configured';
  message: string;
  dags: AirflowDagSyncRow[];
}

type SchedulePipeline = Pick<PipelineDTO, 'id' | 'name' | 'code' | 'lastExecutedAt' | 'lastExecutionStatus'>;

export function SchedulesPage() {
  const { infrastructure, locale, notify, activeTenantId, globalSearch, t, can } = useApp();
  const canReadPipelines = can('pipeline:read');
  const canReadExecutions = can('execution:read');
  const canWrite = can('schedule:write');
  const canRemoveQueued = can('execution:cancel');
  const [pipelines, setPipelines] = useState<SchedulePipeline[]>([]);
  const [dags, setDags] = useState<AirflowDagSyncRow[]>([]);
  const [schedules, setSchedules] = useState<PipelineScheduleDTO[]>([]);
  const [executions, setExecutions] = useState<ExecutionDTO[]>([]);
  const [airflowConfigured, setAirflowConfigured] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [triggeringDagId, setTriggeringDagId] = useState<string | null>(null);
  const [localSearch, setLocalSearch] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [detailTarget, setDetailTarget] = useState<{
    pipeline: SchedulePipeline;
    schedule: PipelineScheduleDTO | null;
    dag: AirflowDagSyncRow | null;
  } | null>(null);
  const [requestedMode, setDetailMode] = useState<'view' | 'edit'>('view');
  const detailMode = canWrite ? requestedMode : 'view';
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [deleteScheduleTarget, setDeleteScheduleTarget] = useState<PipelineScheduleDTO | null>(null);
  const [deleteExecutionTarget, setDeleteExecutionTarget] = useState<ExecutionDTO | null>(null);
  const [removing, setRemoving] = useState(false);
  const [sortKey, setSortKey] = useState<'id' | 'code' | 'name' | 'type' | 'runtime' | 'status' | 'lastRun' | 'nextRun'>('id');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [scheduleDraft, setScheduleDraft] = useState({
    mode: 'manual' as ScheduleMode,
    enabled: false,
    cronExpression: '0 2 * * *',
    intervalMinutes: 15,
    runAtTime: '02:00',
    dayOfWeek: 1,
    dayOfMonth: 1,
    oneTimeAt: '',
    timezone: PLATFORM_TIMEZONE as string,
    startDate: '',
    endDate: '',
    retryCount: 2,
    retryDelaySeconds: 60,
    maxConcurrentRuns: 1,
    timeoutSeconds: 3600,
    catchup: false,
    backfillEnabled: false,
  });

  const airflow = infrastructure.find((i) => i.id === 'airflow');

  const load = useCallback(async () => {
    try {
      const tenantQuery = typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
      const [pipeRes, dagRes, schRes, exeRes] = await Promise.all([
        canReadPipelines
          ? apiRequest<{ pipelines: PipelineDTO[] }>(`/pipelines${tenantQuery}`).catch(() => null)
          : null,
        apiRequest<AirflowDagsResponse>(`/airflow/dags${tenantQuery}`).catch(() => ({
          configured: false,
          status: 'not_configured' as const,
          message: '',
          dags: [],
        })),
        apiRequest<{ schedules: PipelineScheduleDTO[] }>(`/schedules${tenantQuery}`),
        canReadExecutions
          ? apiRequest<{ executions: ExecutionDTO[] }>(`/executions${tenantQuery}`).catch(() => ({ executions: [] }))
          : Promise.resolve({ executions: [] as ExecutionDTO[] }),
      ]);
      // Schedule readers may not have access to the full pipeline directory.
      setPipelines(pipeRes?.pipelines ?? schRes.schedules.map((schedule) => ({
        id: schedule.pipelineId,
        name: schedule.pipelineName ?? `Pipeline #${schedule.pipelineId}`,
        code: schedule.pipelineCode ?? `#${schedule.pipelineId}`,
        lastExecutedAt: schedule.lastRunAt ?? null,
        lastExecutionStatus: schedule.lastRunStatus ?? null,
      })));
      setDags(dagRes.dags);
      setSchedules(schRes.schedules);
      setExecutions(exeRes.executions);
      setAirflowConfigured(dagRes.configured);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load schedules.', 'error');
    }
  }, [activeTenantId, canReadExecutions, canReadPipelines, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const scheduleIds = useMemo(() => schedules.map((s) => s.id), [schedules]);
  const { availableTags, selectedTagId, setSelectedTagId, matchesTagFilter } = useEntityTags(
    'schedule',
    scheduleIds,
  );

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

  const latestExecutionByPipeline = useMemo(() => {
    const map = new Map<number, ExecutionDTO>();
    for (const exe of executions) {
      const prev = map.get(exe.pipelineId);
      if (!prev || exe.startedAt.localeCompare(prev.startedAt) > 0) {
        map.set(exe.pipelineId, exe);
      }
    }
    return map;
  }, [executions]);

  const getRuntimeLabel = useCallback(
    (pipelineId: number, schedule: PipelineScheduleDTO | null) => {
      const latestExe = latestExecutionByPipeline.get(pipelineId) ?? null;
      if (!schedule || schedule.mode === 'manual' || latestExe?.triggerType === 'manual') {
        return 'On demand';
      }
      return formatScheduleRuntime(schedule);
    },
    [latestExecutionByPipeline],
  );

  const combinedEntries = useMemo(() => {
    const map = new Map<number, { pipeline: SchedulePipeline; schedule: PipelineScheduleDTO | null; dag: AirflowDagSyncRow | null }>();
    for (const p of pipelines) {
      const sch = schedules.find((s) => s.pipelineId === p.id) ?? null;
      const dag = dags.find((d) => d.pipelineId === p.id) ?? null;
      map.set(p.id, { pipeline: p, schedule: sch, dag });
    }
    // Ensure saved schedule rows always appear even if the pipeline directory is missing an entry.
    for (const sch of schedules) {
      if (!map.has(sch.pipelineId)) {
        const dag = dags.find((d) => d.pipelineId === sch.pipelineId) ?? null;
        map.set(sch.pipelineId, {
          pipeline: {
            id: sch.pipelineId,
            name: sch.pipelineName ?? `Pipeline #${sch.pipelineId}`,
            code: sch.pipelineCode ?? `#${sch.pipelineId}`,
            lastExecutedAt: sch.lastRunAt ?? null,
            lastExecutionStatus: sch.lastRunStatus ?? null,
          },
          schedule: sch,
          dag,
        });
      }
    }
    return Array.from(map.values());
  }, [pipelines, schedules, dags]);

  const scheduleFilterDefs = useMemo(
    () => [
      { id: 'id', label: 'ID', type: 'number' as const, accessor: (e: (typeof combinedEntries)[number]) => e.schedule?.id ?? e.pipeline.id },
      { id: 'code', label: 'Code', type: 'text' as const, accessor: (e: (typeof combinedEntries)[number]) => e.pipeline.code },
      { id: 'name', label: 'Pipeline', type: 'text' as const, accessor: (e: (typeof combinedEntries)[number]) => e.pipeline.name },
      {
        id: 'type',
        label: 'Type',
        type: 'select' as const,
        accessor: (e: (typeof combinedEntries)[number]) => (e.schedule ? formatScheduleType(e.schedule) : 'Manual Only'),
      },
      {
        id: 'runtime',
        label: 'Runtime',
        type: 'text' as const,
        accessor: (e: (typeof combinedEntries)[number]) => getRuntimeLabel(e.pipeline.id, e.schedule),
      },
      {
        id: 'status',
        label: 'Status',
        type: 'select' as const,
        accessor: (e: (typeof combinedEntries)[number]) =>
          e.schedule ? (e.schedule.enabled ? 'enabled' : 'disabled') : 'unscheduled',
      },
    ],
    [getRuntimeLabel],
  );
  const scheduleFilters = useTableFilters(combinedEntries, scheduleFilterDefs);

  const rows = useMemo(() => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    return scheduleFilters.filteredRows
      .filter(({ pipeline, schedule }) => {
        if (selectedTagId !== null && (!schedule || !matchesTagFilter(schedule.id))) return false;
        if (!q) return true;
        return (
          String(schedule?.id ?? pipeline.id).includes(q) ||
          pipeline.name.toLowerCase().includes(q) ||
          pipeline.code.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const dir = sortDir === 'desc' ? -1 : 1;
        if (sortKey === 'id') return ((a.schedule?.id ?? a.pipeline.id) - (b.schedule?.id ?? b.pipeline.id)) * dir;
        if (sortKey === 'code') return a.pipeline.code.localeCompare(b.pipeline.code) * dir;
        if (sortKey === 'name') return a.pipeline.name.localeCompare(b.pipeline.name) * dir;
        if (sortKey === 'type') {
          const left = a.schedule ? formatScheduleType(a.schedule) : 'Manual Only';
          const right = b.schedule ? formatScheduleType(b.schedule) : 'Manual Only';
          return left.localeCompare(right) * dir;
        }
        if (sortKey === 'runtime') {
          const left = getRuntimeLabel(a.pipeline.id, a.schedule);
          const right = getRuntimeLabel(b.pipeline.id, b.schedule);
          return left.localeCompare(right) * dir;
        }
        if (sortKey === 'status') {
          const left = a.schedule ? (a.schedule.enabled ? 'enabled' : 'disabled') : 'unscheduled';
          const right = b.schedule ? (b.schedule.enabled ? 'enabled' : 'disabled') : 'unscheduled';
          return left.localeCompare(right) * dir;
        }
        if (sortKey === 'lastRun') {
          return ((a.schedule?.lastRunAt ?? a.pipeline.lastExecutedAt ?? '').localeCompare(b.schedule?.lastRunAt ?? b.pipeline.lastExecutedAt ?? '')) * dir;
        }
        const leftNext = a.schedule ? estimateNextRunAt(a.schedule) ?? '' : '';
        const rightNext = b.schedule ? estimateNextRunAt(b.schedule) ?? '' : '';
        return leftNext.localeCompare(rightNext) * dir;
      });
  }, [scheduleFilters.filteredRows, localSearch, globalSearch, selectedTagId, matchesTagFilter, sortKey, sortDir, getRuntimeLabel]);

  const toggleSort = (key: typeof sortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    }
  };

  const openScheduleView = (
    pipeline: SchedulePipeline,
    schedule: PipelineScheduleDTO | null,
    dag: AirflowDagSyncRow | null,
  ) => {
    setDetailTarget({ pipeline, schedule, dag });
    setDetailMode('view');
  };

  const openScheduleEdit = (
    pipeline: SchedulePipeline,
    schedule: PipelineScheduleDTO | null,
    dag: AirflowDagSyncRow | null,
  ) => {
    setDetailTarget({ pipeline, schedule, dag });
    setDetailMode('edit');
    setScheduleDraft({
      mode: schedule?.mode ?? 'manual',
      enabled: schedule?.enabled ?? false,
      cronExpression: schedule?.cronExpression ?? '0 2 * * *',
      intervalMinutes: schedule?.intervalMinutes ?? 15,
      runAtTime: schedule?.runAtTime ?? '02:00',
      dayOfWeek: schedule?.dayOfWeek ?? 1,
      dayOfMonth: schedule?.dayOfMonth ?? 1,
      oneTimeAt: schedule?.oneTimeAt ?? '',
      timezone: schedule?.timezone || PLATFORM_TIMEZONE,
      startDate: schedule?.startDate ?? '',
      endDate: schedule?.endDate ?? '',
      retryCount: schedule?.retryCount ?? 2,
      retryDelaySeconds: schedule?.retryDelaySeconds ?? 60,
      maxConcurrentRuns: schedule?.maxConcurrentRuns ?? 1,
      timeoutSeconds: schedule?.timeoutSeconds ?? 3600,
      catchup: schedule?.catchup ?? false,
      backfillEnabled: schedule?.backfillEnabled ?? false,
    });
  };

  const closeScheduleDetail = () => {
    setDetailTarget(null);
    setDetailMode('view');
  };

  const handleSaveSchedule = async () => {
    if (!detailTarget) return;
    const payload = {
      mode: scheduleDraft.mode,
      enabled: scheduleDraft.enabled,
      cronExpression: scheduleDraft.mode === 'cron' ? scheduleDraft.cronExpression || null : null,
      intervalMinutes: scheduleDraft.mode === 'interval' ? scheduleDraft.intervalMinutes : null,
      runAtTime: ['daily', 'weekly', 'monthly'].includes(scheduleDraft.mode) ? scheduleDraft.runAtTime : null,
      dayOfWeek: scheduleDraft.mode === 'weekly' ? scheduleDraft.dayOfWeek : null,
      dayOfMonth: scheduleDraft.mode === 'monthly' ? scheduleDraft.dayOfMonth : null,
      oneTimeAt: scheduleDraft.mode === 'one_time' ? scheduleDraft.oneTimeAt || null : null,
      timezone: scheduleDraft.timezone,
      startDate: scheduleDraft.startDate || null,
      endDate: scheduleDraft.endDate || null,
      retryCount: scheduleDraft.retryCount,
      retryDelaySeconds: scheduleDraft.retryDelaySeconds,
      maxConcurrentRuns: scheduleDraft.maxConcurrentRuns,
      timeoutSeconds: scheduleDraft.timeoutSeconds,
      catchup: scheduleDraft.catchup,
      backfillEnabled: scheduleDraft.backfillEnabled,
    };
    const validation = validateScheduleConfig(payload);
    if (!validation.valid) {
      notify(validation.errors[0] ?? 'Invalid schedule configuration.', 'error');
      return;
    }
    setSavingSchedule(true);
    try {
      await apiRequest(`/pipelines/${detailTarget.pipeline.id}/schedule`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      notify(`Schedule saved for "${detailTarget.pipeline.name}".`, 'success');
      closeScheduleDetail();
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save schedule.', 'error');
    } finally {
      setSavingSchedule(false);
    }
  };

  const queuedExecutions = useMemo(
    () => executions.filter((exe) => exe.status === 'queued' || exe.status === 'pending'),
    [executions],
  );

  const confirmDeleteSchedule = async () => {
    if (!deleteScheduleTarget) return;
    setRemoving(true);
    try {
      await apiRequest(`/schedules/${deleteScheduleTarget.id}`, { method: 'DELETE' });
      notify(`Removed schedule for "${deleteScheduleTarget.pipelineName ?? deleteScheduleTarget.pipelineId}".`, 'success');
      setDeleteScheduleTarget(null);
      closeScheduleDetail();
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove schedule.', 'error');
    } finally {
      setRemoving(false);
    }
  };

  const confirmDeleteExecution = async () => {
    if (!deleteExecutionTarget) return;
    setRemoving(true);
    try {
      await apiRequest(`/executions/${deleteExecutionTarget.id}`, { method: 'DELETE' });
      notify(`Removed queued execution ${deleteExecutionTarget.executionCode}.`, 'success');
      setDeleteExecutionTarget(null);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove queued execution.', 'error');
    } finally {
      setRemoving(false);
    }
  };

  const paged = rows.slice((page - 1) * pageSize, page * pageSize);

  const allScheduledCount = combinedEntries.filter((e) => e.schedule !== null).length;

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <SectionHero
        eyebrow="ORCHESTRATION"
        title={t.nav.schedules}
        description="Readable pipeline execution policies with inline status toggles synced to PostgreSQL and Airflow."
        countLabel={visibleCountLabel([{ count: allScheduledCount, singular: 'policy', plural: 'policies' }])}
        icon={CalendarClock}
      />

      {!airflowConfigured && airflow?.status !== 'connected' && (
        <div className="rounded-[var(--gradian-radius-popover)] border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
          Apache Airflow is not yet connected (configure <span className="font-mono">AIRFLOW_API_URL</span>). Schedules are saved in PostgreSQL and will reconcile automatically once Airflow is connected.
        </div>
      )}

      {queuedExecutions.length > 0 && (
        <div className="rounded-[var(--gradian-radius-card)] border border-line bg-surface p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-ink">Queued executions</h3>
              <p className="text-xs text-ink-muted mt-0.5">
                Manual and scheduled runs waiting for the Python worker. Remove a queued run to drop it from the queue.
              </p>
            </div>
            <span className="text-xs font-medium text-ink-muted tabular-nums">{queuedExecutions.length}</span>
          </div>
          <div className="divide-y divide-line-subtle rounded-xl border border-line overflow-hidden">
            {queuedExecutions.map((exe) => (
              <div key={exe.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 bg-surface">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ink truncate">
                    {exe.pipelineName ?? exe.pipelineCode ?? `Pipeline #${exe.pipelineId}`}
                  </p>
                  <p className="text-[11px] font-mono text-ink-muted truncate">
                    {exe.executionCode} · {exe.triggerType === 'manual' ? 'On demand' : exe.triggerType} · {exe.currentStage.replace(/_/g, ' ')}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusLabel status={exe.status} />
                  {canRemoveQueued && (
                    <ActionIconButton
                      tone="danger"
                      label={`Remove queued execution ${exe.executionCode}`}
                      onClick={() => setDeleteExecutionTarget(exe)}
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.7} />
                    </ActionIconButton>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <TableContainer
        toolbar={
            <TableToolbar
              className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
              searchValue={localSearch}
              onSearchChange={(val) => {
                setLocalSearch(val);
                setPage(1);
              }}
              searchPlaceholder="Search schedules by ID, pipeline name, or code..."
              tableFilter={{
                columns: scheduleFilters.columns,
                rules: scheduleFilters.rules,
                onChange: (next) => {
                  scheduleFilters.setRules(next);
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
                  {canWrite && (
                    <Button size="sm" variant="secondary" onClick={handleSync} disabled={syncing}>
                      <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                      {syncing ? 'Syncing...' : 'Sync Airflow'}
                    </Button>
                  )}
                  <RefreshIconButton label="Refresh schedules" onClick={() => void load()} />
                </>
              }
            />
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
              onExport={() =>
                downloadTableCsv(
                  'schedules',
                  ['ID', 'Code', 'Pipeline', 'Type', 'Runtime', 'Status', 'Next Run'],
                  rows.map(({ pipeline: p, schedule: sch }) => [
                    sch?.id ?? '',
                    p.code,
                    p.name,
                    sch ? formatScheduleType(sch) : 'Manual Only',
                    getRuntimeLabel(p.id, sch),
                    sch ? (sch.enabled ? 'enabled' : 'disabled') : 'unscheduled',
                    sch ? estimateNextRunAt(sch) ?? '' : '',
                  ]),
                )
              }
              exportLabel="Export displayed schedules"
            />
          ) : undefined
        }
      >
        {rows.length === 0 ? (
          <EmptyState
            title={combinedEntries.length === 0 ? 'No schedule policies yet' : 'No schedule policies found'}
            description="No pipelines matched your current search or filter criteria."
            icon={CalendarClock}
          />
        ) : viewMode === 'grid' ? (
          <TableEntityGrid>
            {paged.map(({ pipeline: p, schedule: sch, dag }) => (
              <TableEntityGridCard
                key={p.id}
                selected={detailTarget?.pipeline.id === p.id}
                onClick={() => openScheduleView(p, sch, dag)}
                title={p.name}
                subtitle={`#${sch?.id ?? p.id} · ${p.code}`}
                status={<StatusLabel status={sch ? (sch.enabled ? 'enabled' : 'disabled') : 'unscheduled'} />}
                meta={
                  <>
                    <p className="text-ink-secondary">{sch ? formatScheduleType(sch) : 'Manual Only'}</p>
                    <p className="text-ink-muted">{getRuntimeLabel(p.id, sch)}</p>
                  </>
                }
                actions={canWrite &&
                  <>
                    <ActionIconButton label={`Edit ${p.name}`} onClick={() => openScheduleEdit(p, sch, dag)}>
                      <Pencil className="w-4 h-4" strokeWidth={1.7} />
                    </ActionIconButton>
                    {sch && (
                      <ActionIconButton
                        tone="danger"
                        label={`Remove schedule for ${p.name}`}
                        onClick={() => setDeleteScheduleTarget(sch)}
                      >
                        <Trash2 className="w-4 h-4" strokeWidth={1.7} />
                      </ActionIconButton>
                    )}
                  </>
                }
              />
            ))}
          </TableEntityGrid>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell className="w-[76px]" sortDir={sortKey === 'id' ? sortDir : null} onSort={() => toggleSort('id')}>ID</TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'code' ? sortDir : null} onSort={() => toggleSort('code')}>Code</TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'name' ? sortDir : null} onSort={() => toggleSort('name')}>Pipeline Name</TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'type' ? sortDir : null} onSort={() => toggleSort('type')}>Schedule Type</TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'runtime' ? sortDir : null} onSort={() => toggleSort('runtime')}>Runtime</TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'status' ? sortDir : null} onSort={() => toggleSort('status')}>Status</TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'lastRun' ? sortDir : null} onSort={() => toggleSort('lastRun')}>Last Run</TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'nextRun' ? sortDir : null} onSort={() => toggleSort('nextRun')}>Next Run</TableHeaderCell>
                {canWrite && (
                  <TableHeaderCell className="sticky end-0 bg-surface-muted z-[1]">Actions</TableHeaderCell>
                )}
              </tr>
            </TableHead>
            <TableBody>
              {paged.map(({ pipeline: p, schedule: sch, dag }) => {
                const typeLabel = sch ? formatScheduleType(sch) : 'Manual Only';
                const runtimeLabel = getRuntimeLabel(p.id, sch);
                const nextRunIso = sch ? estimateNextRunAt(sch) : null;
                const lastRunAt = sch?.lastRunAt ?? p.lastExecutedAt ?? null;
                const lastRunStatus = sch?.lastRunStatus ?? p.lastExecutionStatus ?? null;
                const isBusy = togglingId === sch?.id;

                return (
                  <TableRow
                    key={p.id}
                    interactive
                    selected={detailTarget?.pipeline.id === p.id}
                    onClick={() => openScheduleView(p, sch, dag)}
                  >
                    <TableIdCell id={sch?.id ?? p.id} />
                    <TableCell mono className="whitespace-nowrap">
                      {p.code}
                    </TableCell>
                    <TableCell className="max-w-[240px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <IconBadge icon={GitBranch} tone="violet" size="xs" title="Pipeline" />
                        <p className="font-medium text-ink truncate" title={p.name}>{p.name}</p>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs font-medium text-ink whitespace-nowrap">
                      {typeLabel}
                    </TableCell>
                    <TableCell className="text-xs text-ink-muted whitespace-nowrap">
                      {runtimeLabel}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div onClick={canWrite ? (e) => e.stopPropagation() : undefined}>
                        {sch && !canWrite ? (
                          <StatusLabel status={sch.enabled ? 'enabled' : 'disabled'} />
                        ) : sch ? (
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
                    {canWrite && (
                      <TableCell className="whitespace-nowrap sticky end-0 bg-surface z-[1]">
                        <div className="inline-flex items-center justify-center gap-1" onClick={(e) => e.stopPropagation()}>
                          <ActionIconButton
                            label={sch ? `Edit ${p.name}` : `Configure schedule for ${p.name}`}
                            onClick={() => openScheduleEdit(p, sch, dag)}
                          >
                            <Pencil className="w-4 h-4" strokeWidth={1.7} />
                          </ActionIconButton>
                          {sch && (
                            <ActionIconButton
                              tone="danger"
                              label={`Remove schedule for ${p.name}`}
                              onClick={() => setDeleteScheduleTarget(sch)}
                            >
                              <Trash2 className="w-4 h-4" strokeWidth={1.7} />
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

      <Dialog
        open={Boolean(detailTarget)}
        title={detailTarget ? detailTarget.pipeline.name : ''}
        description="Schedule policy and Airflow orchestration details"
        onClose={closeScheduleDetail}
        maxWidthClass="max-w-lg"
        footer={
          detailTarget ? (
            detailMode === 'edit' ? (
              <EditSessionActions saving={savingSchedule} onCancel={closeScheduleDetail} form="schedule-edit-form" />
            ) : (
              <div className="flex items-center justify-end gap-2">
                {can('execution:trigger') && detailTarget.dag?.dagId ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={triggeringDagId === detailTarget.dag.dagId}
                    onClick={() => void handleTrigger(detailTarget.dag!.dagId)}
                  >
                    <Play className="w-3.5 h-3.5" />
                    Trigger DAG
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={closeScheduleDetail}>
                  Close
                </Button>
                {canWrite && <Button
                  variant="secondary"
                  onClick={() => openScheduleEdit(detailTarget.pipeline, detailTarget.schedule, detailTarget.dag)}
                >
                  Edit Schedule
                </Button>}
                {canWrite && detailTarget.schedule && (
                  <Button
                    variant="danger"
                    onClick={() => setDeleteScheduleTarget(detailTarget.schedule)}
                  >
                    Remove Schedule
                  </Button>
                )}
              </div>
            )
          ) : null
        }
      >
        {detailTarget && (
          <form
            id="schedule-edit-form"
            className="space-y-4 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              if (detailMode === 'edit') void handleSaveSchedule();
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-line p-3">
                <p className="text-ink-muted">Schedule Type</p>
                {detailMode === 'edit' ? (
                  <select
                    className={`${inputClass} mt-1`}
                    value={scheduleDraft.mode}
                    onChange={(e) => setScheduleDraft({ ...scheduleDraft, mode: e.target.value as ScheduleMode })}
                  >
                    <option value="manual">Manual</option>
                    <option value="interval">Interval</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="cron">Cron</option>
                    <option value="one_time">One-time</option>
                  </select>
                ) : (
                  <p className="mt-1 font-medium text-ink">
                    {detailTarget.schedule ? formatScheduleType(detailTarget.schedule) : 'Manual Only'}
                  </p>
                )}
              </div>
              <div className="rounded-lg border border-line p-3">
                <p className="text-ink-muted">Runtime</p>
                {detailMode === 'edit' ? (
                  scheduleDraft.mode === 'interval' ? (
                    <input
                      type="number"
                      min={1}
                      className={`${inputClass} mt-1 font-mono`}
                      value={scheduleDraft.intervalMinutes}
                      onChange={(e) => setScheduleDraft({ ...scheduleDraft, intervalMinutes: Number(e.target.value) })}
                    />
                  ) : ['daily', 'weekly', 'monthly'].includes(scheduleDraft.mode) ? (
                    <input
                      type="time"
                      className={`${inputClass} mt-1 font-mono`}
                      value={scheduleDraft.runAtTime}
                      onChange={(e) => setScheduleDraft({ ...scheduleDraft, runAtTime: e.target.value })}
                    />
                  ) : scheduleDraft.mode === 'one_time' ? (
                    <input
                      type="datetime-local"
                      className={`${inputClass} mt-1 font-mono`}
                      value={scheduleDraft.oneTimeAt}
                      onChange={(e) => setScheduleDraft({ ...scheduleDraft, oneTimeAt: e.target.value })}
                    />
                  ) : (
                    <p className="mt-1 font-medium text-ink">{scheduleDraft.mode === 'cron' ? 'Custom cron' : 'On demand'}</p>
                  )
                ) : (
                  <p className="mt-1 font-medium text-ink">
                    {getRuntimeLabel(detailTarget.pipeline.id, detailTarget.schedule)}
                  </p>
                )}
              </div>
              {detailMode !== 'edit' && (
                <>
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
                </>
              )}
              <div className="rounded-lg border border-line p-3">
                <p className="text-ink-muted">Cron Expression</p>
                {detailMode === 'edit' ? (
                  <input
                    className={`${inputClass} mt-1 font-mono`}
                    value={scheduleDraft.cronExpression}
                    onChange={(e) => setScheduleDraft({ ...scheduleDraft, cronExpression: e.target.value })}
                    disabled={scheduleDraft.mode !== 'cron'}
                  />
                ) : (
                  <p className="mt-1 font-mono text-ink">
                    {detailTarget.schedule?.cronExpression ?? '—'}
                  </p>
                )}
              </div>
              <div className="rounded-lg border border-line p-3">
                <p className="text-ink-muted">Timezone</p>
                {detailMode === 'edit' ? (
                  <select
                    className={`${inputClass} mt-1`}
                    value={scheduleDraft.timezone}
                    onChange={(e) => setScheduleDraft({ ...scheduleDraft, timezone: e.target.value })}
                  >
                    {!(COMMON_TIMEZONES as readonly string[]).includes(scheduleDraft.timezone) && (
                      <option value={scheduleDraft.timezone}>{scheduleDraft.timezone}</option>
                    )}
                    {COMMON_TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>{tz}</option>
                    ))}
                  </select>
                ) : (
                  <p className="mt-1 font-mono text-ink">
                    {detailTarget.schedule?.timezone ?? 'UTC'}
                  </p>
                )}
              </div>
              {detailMode === 'edit' && (
                <>
                  <div className="rounded-lg border border-line p-3">
                    <p className="text-ink-muted">Retry Count</p>
                    <input
                      type="number"
                      min={0}
                      className={`${inputClass} mt-1 font-mono`}
                      value={scheduleDraft.retryCount}
                      onChange={(e) => setScheduleDraft({ ...scheduleDraft, retryCount: Number(e.target.value) })}
                    />
                  </div>
                  <div className="rounded-lg border border-line p-3">
                    <p className="text-ink-muted">Timeout (seconds)</p>
                    <input
                      type="number"
                      min={10}
                      className={`${inputClass} mt-1 font-mono`}
                      value={scheduleDraft.timeoutSeconds}
                      onChange={(e) => setScheduleDraft({ ...scheduleDraft, timeoutSeconds: Number(e.target.value) })}
                    />
                  </div>
                  <label className="col-span-2 inline-flex items-center gap-2 text-ink-secondary">
                    <input
                      type="checkbox"
                      checked={scheduleDraft.enabled}
                      onChange={(e) => setScheduleDraft({ ...scheduleDraft, enabled: e.target.checked })}
                    />
                    Schedule enabled
                  </label>
                </>
              )}
            </div>

          </form>
        )}
      </Dialog>

      <Dialog
        open={Boolean(deleteScheduleTarget)}
        title="Remove schedule"
        description={
          deleteScheduleTarget
            ? `Remove the schedule for "${deleteScheduleTarget.pipelineName ?? `pipeline #${deleteScheduleTarget.pipelineId}`}"? The pipeline stays available for manual runs.`
            : ''
        }
        onClose={() => {
          if (!removing) setDeleteScheduleTarget(null);
        }}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" disabled={removing} onClick={() => setDeleteScheduleTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={removing} onClick={() => void confirmDeleteSchedule()}>
              {removing ? 'Removing...' : 'Remove'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-secondary">
          This deletes the saved schedule policy. Existing execution history is kept.
        </p>
      </Dialog>

      <Dialog
        open={Boolean(deleteExecutionTarget)}
        title="Remove queued execution"
        description={
          deleteExecutionTarget
            ? `Remove ${deleteExecutionTarget.executionCode} for "${deleteExecutionTarget.pipelineName ?? deleteExecutionTarget.pipelineCode ?? `pipeline #${deleteExecutionTarget.pipelineId}`}"?`
            : ''
        }
        onClose={() => {
          if (!removing) setDeleteExecutionTarget(null);
        }}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" disabled={removing} onClick={() => setDeleteExecutionTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={removing} onClick={() => void confirmDeleteExecution()}>
              {removing ? 'Removing...' : 'Remove'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-secondary">
          The queued run is dropped before the Python worker starts it. You can trigger the pipeline again later.
        </p>
      </Dialog>
    </div>
  );
}
