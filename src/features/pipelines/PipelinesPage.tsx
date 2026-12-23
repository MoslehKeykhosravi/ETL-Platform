import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CalendarClock, CalendarRange, GitBranch, Layers, Pencil, Play, Trash2, Workflow } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_CONNECTIONS, DEMO_PIPELINES, DEMO_TENANTS, DEMO_VERSIONS } from '../../shared/api/demo-seed';
import { EXTRACTION_STRATEGIES } from '../../server/domain/etl-logic';
import { validateScheduleConfig, type ScheduleMode } from '../../server/domain/schedule-logic';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime, formatNumber } from '../../shared/lib/format';
import type { PipelineScheduleDTO } from '../../shared/types/enterprise';
import type { PipelineTemplate } from '../../shared/lib/pipeline-phase3';
import type {
  ConnectionDTO,
  PipelineDTO,
  PipelineVersionDTO,
} from '../../shared/types/platform';
import { useEntityTags } from '../../shared/lib/use-entity-tags';
import { Button } from '../../shared/ui/Button';
import { ConnectorIcon } from '../../shared/ui/ConnectorIcon';
import {
  ActionIconButton,
  AddActionButton,
  EditSessionActions,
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
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { IconBadge } from '../../shared/ui/IconBadge';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { TagFilterBar } from '../../shared/ui/TagManager';
import { BackfillModal } from './BackfillModal';
import { CreatePipelineDialog } from './CreatePipelineDialog';
import { PipelineTemplatesDialog } from './PipelineTemplatesDialog';
import { VersionDiffViewer } from './VersionDiffViewer';
import { ScheduleModal } from '../designer/ScheduleModal';

export function PipelinesPage() {
  const {
    isLiveMode, locale, globalSearch, notify, navigate, openPipelineInDesigner, t,
    can, canAccessRoute, activeTenantId, accessibleTenants,
  } = useApp();
  const canCreate = can('pipeline:create');
  const canPublish = can('pipeline:publish');
  const canTrigger = can('execution:trigger');
  const canSchedule = can('schedule:write');
  const canDelete = can('pipeline:write');
  const canReadConnections = can('connection:read');
  const canDesign = canAccessRoute('designer');
  const tenants = isLiveMode
    ? accessibleTenants.filter((tenant) => activeTenantId === 'all' || tenant.id === activeTenantId)
    : DEMO_TENANTS;
  const [pipelines, setPipelines] = useState<PipelineDTO[]>([]);
  const [connections, setConnections] = useState<ConnectionDTO[]>([]);
  const [selected, setSelected] = useState<PipelineDTO | null>(null);
  const [detailMode, setDetailMode] = useState<'view' | 'edit'>('view');
  const [loadedSchedule, setLoadedSchedule] = useState<PipelineScheduleDTO | null>(null);
  const [scheduleDraft, setScheduleDraft] = useState({
    mode: 'manual' as ScheduleMode,
    enabled: false,
    cronExpression: '',
    timezone: 'Asia/Tehran',
    intervalMinutes: 60,
    runAtTime: '02:00',
  });
  const [versions, setVersions] = useState<PipelineVersionDTO[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [backfillTarget, setBackfillTarget] = useState<PipelineDTO | null>(null);
  const [scheduleTarget, setScheduleTarget] = useState<PipelineDTO | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [localSearch, setLocalSearch] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [sortKey, setSortKey] = useState<'id' | 'code' | 'name' | 'status' | 'version' | 'source' | 'strategy'>('id');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [createSeed, setCreateSeed] = useState<{ name?: string; description?: string; pipelineType?: string }>({});
  const [deleteTarget, setDeleteTarget] = useState<PipelineDTO | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = async () => {
    if (!isLiveMode) {
      setPipelines(DEMO_PIPELINES);
      setConnections(canReadConnections ? DEMO_CONNECTIONS : []);
      return;
    }
    try {
      const tenantQuery = typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
      const [pRes, cRes] = await Promise.all([
        apiRequest<{ pipelines: PipelineDTO[] }>(`/pipelines${tenantQuery}`),
        canReadConnections
          ? apiRequest<{ connections: ConnectionDTO[] }>(`/connections${tenantQuery}`).catch(() => null)
          : null,
      ]);
      setPipelines(pRes.pipelines);
      setConnections(cRes?.connections ?? []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load pipelines.', 'error');
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode, activeTenantId, canReadConnections]);

  const loadScheduleDraft = async (pipeline: PipelineDTO) => {
    if (!isLiveMode) {
      setLoadedSchedule(null);
      setScheduleDraft({
        mode: pipeline.scheduleCron ? 'cron' : 'manual',
        enabled: Boolean(pipeline.scheduleCron),
        cronExpression: pipeline.scheduleCron ?? '',
        timezone: 'Asia/Tehran',
        intervalMinutes: 60,
        runAtTime: '02:00',
      });
      return;
    }
    try {
      const res = await apiRequest<{ schedule: PipelineScheduleDTO | null }>(`/pipelines/${pipeline.id}/schedule`);
      const schedule = res.schedule;
      setLoadedSchedule(schedule);
      setScheduleDraft({
        mode: schedule?.mode ?? 'manual',
        enabled: schedule?.enabled ?? false,
        cronExpression: schedule?.cronExpression ?? pipeline.scheduleCron ?? '',
        timezone: schedule?.timezone ?? 'Asia/Tehran',
        intervalMinutes: schedule?.intervalMinutes ?? 60,
        runAtTime: schedule?.runAtTime ?? '02:00',
      });
    } catch {
      setLoadedSchedule(null);
      setScheduleDraft({
        mode: pipeline.scheduleCron ? 'cron' : 'manual',
        enabled: Boolean(pipeline.scheduleCron),
        cronExpression: pipeline.scheduleCron ?? '',
        timezone: 'Asia/Tehran',
        intervalMinutes: 60,
        runAtTime: '02:00',
      });
    }
  };

  const openDetails = async (pipeline: PipelineDTO) => {
    setSelected(pipeline);
    setDetailMode('view');
    setShowDiff(false);
    if (canSchedule && can('schedule:read')) void loadScheduleDraft(pipeline);
    if (!isLiveMode) {
      setVersions(DEMO_VERSIONS.filter((v) => v.pipelineId === pipeline.id));
      return;
    }
    try {
      const res = await apiRequest<{ versions: PipelineVersionDTO[] }>(
        `/pipeline-versions?pipelineId=${pipeline.id}`,
      );
      setVersions(res.versions);
    } catch {
      setVersions([]);
    }
  };

  const applyTemplate = (tpl: PipelineTemplate) => {
    setCreateSeed({
      name: tpl.name,
      description: tpl.summary,
      pipelineType: tpl.pipelineType,
    });
    setTemplatesOpen(false);
    setCreateOpen(true);
    notify(`Loaded template "${tpl.name}". Confirm the pipeline name and tenant to create it.`, 'info');
  };

  const handleRestoreVersion = async (versionNumber: number) => {
    if (!selected) return;
    if (!isLiveMode) {
      notify(
        `Preview mode: Sign in with Google to restore ${selected.code} from v${versionNumber} as a new immutable version.`,
        'warning',
      );
      return;
    }
    setRestoring(true);
    try {
      const res = await apiRequest<{ pipeline: PipelineDTO; version: PipelineVersionDTO }>(
        `/pipelines/${selected.id}/rollback`,
        {
          method: 'POST',
          body: JSON.stringify({
            sourceVersionNumber: versionNumber,
            changeSummary: `Restored from immutable version v${versionNumber} via diff viewer.`,
          }),
        },
      );
      notify(`Restored ${selected.code} as new version v${res.version.versionNumber}.`, 'success');
      await load();
      await openDetails(res.pipeline);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to restore version.', 'error');
    } finally {
      setRestoring(false);
    }
  };

  const handlePublish = async (pipeline: PipelineDTO) => {
    if (!isLiveMode) {
      notify('Sign in with Google to publish immutable pipeline versions.', 'warning');
      return;
    }
    try {
      await apiRequest(`/pipelines/${pipeline.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({ changeSummary: `Published from Control Plane UI` }),
      });
      notify(`Published new immutable version for ${pipeline.code}.`, 'success');
      await load();
      await openDetails(pipeline);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to publish.', 'error');
    }
  };

  const handleExecute = async (pipeline: PipelineDTO) => {
    if (!isLiveMode) {
      notify('Sign in with Google to run this pipeline on the Python worker.', 'warning');
      return;
    }
    try {
      const res = await apiRequest<{ workerDispatch: { message: string; dispatched: boolean } }>(
        `/pipelines/${pipeline.id}/execute`,
        { method: 'POST', body: JSON.stringify({ triggerType: 'manual' }) },
      );
      notify(res.workerDispatch.message, res.workerDispatch.dispatched ? 'success' : 'warning');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to start the pipeline run.', 'error');
    }
  };

  const handleSavePipelineEdit = async () => {
    if (!selected) return;
    const payload = {
      mode: scheduleDraft.mode,
      enabled: scheduleDraft.enabled,
      cronExpression: scheduleDraft.mode === 'cron' ? scheduleDraft.cronExpression || null : null,
      intervalMinutes: scheduleDraft.mode === 'interval' ? scheduleDraft.intervalMinutes : null,
      runAtTime: ['daily', 'weekly', 'monthly'].includes(scheduleDraft.mode) ? scheduleDraft.runAtTime : null,
      timezone: scheduleDraft.timezone,
      dayOfWeek: loadedSchedule?.dayOfWeek ?? null,
      dayOfMonth: loadedSchedule?.dayOfMonth ?? null,
      oneTimeAt: loadedSchedule?.oneTimeAt ?? null,
      startDate: loadedSchedule?.startDate ?? null,
      endDate: loadedSchedule?.endDate ?? null,
      retryCount: loadedSchedule?.retryCount ?? 2,
      retryDelaySeconds: loadedSchedule?.retryDelaySeconds ?? 60,
      maxConcurrentRuns: loadedSchedule?.maxConcurrentRuns ?? 1,
      timeoutSeconds: loadedSchedule?.timeoutSeconds ?? 3600,
      catchup: loadedSchedule?.catchup ?? false,
      backfillEnabled: loadedSchedule?.backfillEnabled ?? false,
    };
    const validation = validateScheduleConfig(payload);
    if (!validation.valid) {
      notify(validation.errors[0] ?? 'Invalid schedule configuration.', 'error');
      return;
    }
    if (!isLiveMode) {
      notify('Sign in to persist pipeline schedule changes.', 'warning');
      return;
    }
    try {
      await apiRequest(`/pipelines/${selected.id}/schedule`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      notify(`Updated schedule for ${selected.code}.`, 'success');
      setSelected(null);
      setDetailMode('view');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save pipeline changes.', 'error');
    }
  };

  const pipelineIds = useMemo(() => pipelines.map((p) => p.id), [pipelines]);
  const { availableTags, selectedTagId, setSelectedTagId, matchesTagFilter } = useEntityTags('pipeline', pipelineIds);

  const connectionById = useMemo(() => {
    const map = new Map<number, ConnectionDTO>();
    for (const c of connections) map.set(c.id, c);
    return map;
  }, [connections]);

  const toggleSort = (key: typeof sortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    }
  };

  const q = (localSearch || globalSearch).trim().toLowerCase();
  const filtered = pipelines
    .filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!matchesTagFilter(p.id)) return false;
      if (!q) return true;
      return (
        String(p.id).includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.sourceTable.toLowerCase().includes(q) ||
        p.destinationTable.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const dir = sortDir === 'desc' ? -1 : 1;
      if (sortKey === 'id') return (a.id - b.id) * dir;
      if (sortKey === 'code') return a.code.localeCompare(b.code) * dir;
      if (sortKey === 'version') return (a.currentVersion - b.currentVersion) * dir;
      if (sortKey === 'status') return a.status.localeCompare(b.status) * dir;
      if (sortKey === 'source') return `${a.sourceTable}${a.destinationTable}`.localeCompare(`${b.sourceTable}${b.destinationTable}`) * dir;
      if (sortKey === 'strategy') return `${a.extractionStrategy}${a.loadStrategy}`.localeCompare(`${b.extractionStrategy}${b.loadStrategy}`) * dir;
      return a.name.localeCompare(b.name) * dir;
    });
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const editingSchedule = canSchedule && detailMode === 'edit';
  const editAction = (pipeline: PipelineDTO) => (
    <>
      {canSchedule && (
        <ActionIconButton
          tone="accent"
          label={`Edit schedule for ${pipeline.name}`}
          onClick={() => void openDetails(pipeline).then(() => setDetailMode('edit'))}
        >
          <Pencil className="w-4 h-4" strokeWidth={1.7} />
        </ActionIconButton>
      )}
      {canDelete && (
        <ActionIconButton
          tone="danger"
          label={`Remove ${pipeline.name}`}
          onClick={() => setDeleteTarget(pipeline)}
        >
          <Trash2 className="w-4 h-4" strokeWidth={1.7} />
        </ActionIconButton>
      )}
    </>
  );

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (!isLiveMode) {
        setPipelines((prev) => prev.filter((pipeline) => pipeline.id !== deleteTarget.id));
      } else {
        await apiRequest(`/pipelines/${deleteTarget.id}`, { method: 'DELETE' });
        await load();
      }
      if (selected?.id === deleteTarget.id) setSelected(null);
      notify(`Deleted pipeline ${deleteTarget.name}.`, 'success');
      setDeleteTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete pipeline.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow={locale === 'fa' ? 'یکپارچه‌سازی داده' : 'PIPELINES'}
        title={t.nav.pipelines}
        description="Metadata-driven extraction, transformation, loading, and immutable versioning."
        countLabel={visibleCountLabel([{ count: pipelines.length, singular: 'pipeline' }])}
        icon={GitBranch}
      >
        <div className="flex flex-wrap items-center gap-4">
          {canDesign && <button
            type="button"
            onClick={() => navigate('designer')}
            title={locale === 'fa' ? 'باز کردن طراح پایپ‌لاین' : 'Open Pipeline Designer'}
            className="group inline-flex flex-col items-center gap-1.5 cursor-pointer"
          >
            <IconBadge
              icon={Workflow}
              tone="violet"
              size="lg"
              onDark
              interactive
              className="group-hover:ring-2 group-hover:ring-violet-300/70"
            />
            <span className="text-[11px] font-medium text-white/75 group-hover:text-white transition-colors">
              {t.nav.designer}
            </span>
          </button>}
          {canCreate && <button
            type="button"
            onClick={() => setTemplatesOpen(true)}
            title={t.phase3.templates}
            className="group inline-flex flex-col items-center gap-1.5 cursor-pointer"
          >
            <IconBadge
              icon={Layers}
              tone="cyan"
              size="lg"
              onDark
              interactive
              className="group-hover:ring-2 group-hover:ring-cyan-300/70"
            />
            <span className="text-[11px] font-medium text-white/75 group-hover:text-white transition-colors">
              {t.phase3.templates}
            </span>
          </button>}
        </div>
      </SectionHero>

      <TableContainer
        toolbar={
            <TableToolbar
              className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
              searchValue={localSearch}
              onSearchChange={(val) => {
                setLocalSearch(val);
                setPage(1);
              }}
              searchPlaceholder="Search pipelines by ID, name, code, or table..."
              viewMode={viewMode === 'grid' ? 'grid' : 'list'}
              onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
              filters={
                <div className="flex flex-wrap items-center gap-2.5">
                  <SegmentedTabs
                    ariaLabel="Filter pipelines by status"
                    value={statusFilter}
                    onChange={(val) => {
                      setStatusFilter(val);
                      setPage(1);
                    }}
                    options={[
                      { id: 'all', label: 'All', count: pipelines.length },
                      { id: 'draft', label: 'Draft', count: pipelines.filter((p) => p.status === 'draft').length },
                      { id: 'published', label: 'Published', count: pipelines.filter((p) => p.status === 'published').length },
                      { id: 'scheduled', label: 'Scheduled', count: pipelines.filter((p) => p.status === 'scheduled').length },
                    ]}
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
              actions={
                <>
                  {canCreate && <AddActionButton icon={GitBranch} label="New Pipeline" onClick={() => setCreateOpen(true)} />}
                  <RefreshIconButton label="Refresh pipelines" onClick={() => void load()} />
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
                  'pipelines',
                  ['ID', 'Code', 'Name', 'Source', 'Destination', 'Strategy', 'Status', 'Version'],
                  filtered.map((p) => [
                    p.id,
                    p.code,
                    p.name,
                    p.sourceTable,
                    p.destinationTable,
                    `${p.extractionStrategy} / ${p.loadStrategy}`,
                    p.status,
                    p.currentVersion,
                  ]),
                )
              }
              exportLabel="Export displayed pipelines"
            />
          ) : undefined
        }
      >
        {filtered.length === 0 ? (
          <EmptyState
            title="No pipelines found"
            description="Define a metadata-driven pipeline to configure source extraction, Parquet staging, and ClickHouse loading."
            icon={GitBranch}
            action={canCreate &&
              <AddActionButton icon={GitBranch} label="New Pipeline" onClick={() => setCreateOpen(true)} />
            }
          />
        ) : viewMode === 'grid' ? (
          <TableEntityGrid>
            {paged.map((p) => (
              <TableEntityGridCard
                key={p.id}
                selected={selected?.id === p.id}
                onClick={() => void openDetails(p)}
                title={p.name}
                subtitle={`#${p.id} · ${p.code}`}
                status={<StatusLabel status={p.status} />}
                meta={
                  <>
                    <p className="font-mono text-ink-secondary truncate">{p.sourceTable} → {p.destinationTable}</p>
                    <p className="text-ink-muted capitalize">
                      {p.extractionStrategy.replace(/_/g, ' ')} · {p.loadStrategy.replace(/_/g, ' ')} · v{p.currentVersion}
                    </p>
                  </>
                }
                actions={editAction(p)}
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
                <TableHeaderCell sortDir={sortKey === 'name' ? sortDir : null} onSort={() => toggleSort('name')}>
                  Pipeline
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'source' ? sortDir : null} onSort={() => toggleSort('source')}>
                  Source → Destination
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'strategy' ? sortDir : null} onSort={() => toggleSort('strategy')}>
                  Strategy
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'status' ? sortDir : null} onSort={() => toggleSort('status')}>
                  Status
                </TableHeaderCell>
                <TableHeaderCell
                  align="end"
                  sortDir={sortKey === 'version' ? sortDir : null}
                  onSort={() => toggleSort('version')}
                >
                  Version
                </TableHeaderCell>
                {(canSchedule || canDelete) && <TableHeaderCell align="end">Actions</TableHeaderCell>}
              </tr>
            </TableHead>
            <TableBody>
              {paged.map((p) => {
                const srcConn = p.sourceConnectionId ? connectionById.get(p.sourceConnectionId) : undefined;
                const dstConn = p.destinationConnectionId ? connectionById.get(p.destinationConnectionId) : undefined;
                return (
                  <TableRow key={p.id} interactive selected={selected?.id === p.id} onClick={() => openDetails(p)}>
                    <TableIdCell id={p.id} />
                    <TableCell mono className="whitespace-nowrap">
                      {p.code}
                    </TableCell>
                    <TableCell className="max-w-[240px]">
                      <div className="flex items-center gap-2 min-w-0">
                        <IconBadge icon={GitBranch} tone="violet" size="xs" title="Pipeline" />
                        <div className="min-w-0">
                          <p className="font-medium text-ink truncate" title={p.name}>{p.name}</p>
                          <p className="text-[11px] text-ink-muted mt-0.5 truncate">
                            {p.tenantName ?? `Tenant #${p.tenantId}`}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell mono className="text-ink-secondary max-w-[280px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <ConnectorIcon type={srcConn?.type ?? 'default'} className="w-4 h-4 rounded-md shrink-0" />
                        <span className="truncate" title={p.sourceTable}>{p.sourceTable}</span>
                        <ArrowRight className="w-3 h-3 text-ink-subtle shrink-0 rtl:rotate-180" />
                        <ConnectorIcon type={dstConn?.type ?? 'clickhouse'} className="w-4 h-4 rounded-md shrink-0" />
                        <span className="truncate" title={p.destinationTable}>{p.destinationTable}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs capitalize whitespace-nowrap">
                      {p.extractionStrategy.replace(/_/g, ' ')} · {p.loadStrategy.replace(/_/g, ' ')}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <StatusLabel status={p.status} />
                    </TableCell>
                    <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                      v{p.currentVersion}
                    </TableCell>
                    {(canSchedule || canDelete) && (
                      <TableCell align="end" className="whitespace-nowrap">
                        <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          {editAction(p)}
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
        open={Boolean(selected)}
        title={selected?.name ?? ''}
        description={selected ? `Pipeline ID: #${selected.id} · Code: ${selected.code} · v${selected.currentVersion}` : ''}
        onClose={() => {
          setSelected(null);
          setDetailMode('view');
        }}
        maxWidthClass="max-w-2xl"
        footer={
          selected ? (
            editingSchedule ? (
              <EditSessionActions
                onCancel={() => {
                  setSelected(null);
                  setDetailMode('view');
                }}
                onApply={() => void handleSavePipelineEdit()}
              />
            ) : (
              <Button
                variant="secondary"
                onClick={() => {
                  setSelected(null);
                  setDetailMode('view');
                }}
              >
                Close
              </Button>
            )
          ) : null
        }
      >
        {selected && (
          <div className="space-y-6">
            {!editingSchedule ? (
            <div className="flex flex-wrap items-center gap-2">
              {canTrigger && (
                <>
                  <Button variant="primary" size="sm" onClick={() => handleExecute(selected)}>
                    <Play className="w-3.5 h-3.5" />
                    {t.common.runNow}
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setBackfillTarget(selected)}>
                    <CalendarRange className="w-3.5 h-3.5" />
                    {t.phase3.backfill}
                  </Button>
                </>
              )}
              {canPublish && (
                <Button variant="secondary" size="sm" onClick={() => handlePublish(selected)}>
                  <GitBranch className="w-3.5 h-3.5" />
                  {t.common.publish}
                </Button>
              )}
              {canDesign && (
                <Button variant="secondary" size="sm" onClick={() => openPipelineInDesigner(selected.id)}>
                  <Workflow className="w-3.5 h-3.5" />
                  Designer
                </Button>
              )}
              {canSchedule && (
                <>
                  <Button variant="secondary" size="sm" onClick={() => setScheduleTarget(selected)}>
                    <CalendarClock className="w-3.5 h-3.5" />
                    Schedule
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setDetailMode('edit')}>
                    Edit Schedule
                  </Button>
                </>
              )}
            </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Schedule Mode" htmlFor="pipe-sch-mode">
                  <select
                    id="pipe-sch-mode"
                    className={inputClass}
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
                </Field>
                <Field label="Timezone" htmlFor="pipe-sch-tz">
                  <input
                    id="pipe-sch-tz"
                    className={inputClass}
                    value={scheduleDraft.timezone}
                    onChange={(e) => setScheduleDraft({ ...scheduleDraft, timezone: e.target.value })}
                  />
                </Field>
                {scheduleDraft.mode === 'cron' && (
                  <Field label="Cron Expression" htmlFor="pipe-sch-cron">
                    <input
                      id="pipe-sch-cron"
                      className={`${inputClass} font-mono`}
                      value={scheduleDraft.cronExpression}
                      onChange={(e) => setScheduleDraft({ ...scheduleDraft, cronExpression: e.target.value })}
                    />
                  </Field>
                )}
                {scheduleDraft.mode === 'interval' && (
                  <Field label="Interval (minutes)" htmlFor="pipe-sch-int">
                    <input
                      id="pipe-sch-int"
                      type="number"
                      min={1}
                      className={inputClass}
                      value={scheduleDraft.intervalMinutes}
                      onChange={(e) => setScheduleDraft({ ...scheduleDraft, intervalMinutes: Number(e.target.value) })}
                    />
                  </Field>
                )}
                {['daily', 'weekly', 'monthly'].includes(scheduleDraft.mode) && (
                  <Field label="Run Time" htmlFor="pipe-sch-time">
                    <input
                      id="pipe-sch-time"
                      type="time"
                      className={inputClass}
                      value={scheduleDraft.runAtTime}
                      onChange={(e) => setScheduleDraft({ ...scheduleDraft, runAtTime: e.target.value })}
                    />
                  </Field>
                )}
                <label className="flex items-center gap-2 text-xs text-ink-secondary sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={scheduleDraft.enabled}
                    onChange={(e) => setScheduleDraft({ ...scheduleDraft, enabled: e.target.checked })}
                  />
                  Schedule enabled
                </label>
              </div>
            )}

            {!editingSchedule && (
            <>
            <div className="space-y-2 text-[length:var(--gradian-fs-table-body)]">
              <h3 className="font-semibold text-ink">Execution Stages</h3>
              <div className="flex flex-wrap items-center gap-2 font-mono text-ink-secondary py-2 border-y border-line">
                <span>Source ({selected.sourceTable})</span>
                <ArrowRight className="w-3.5 h-3.5 text-ink-subtle rtl:rotate-180" strokeWidth={1.65} />
                <span>Parquet Landing</span>
                <ArrowRight className="w-3.5 h-3.5 text-ink-subtle rtl:rotate-180" strokeWidth={1.65} />
                <span>Polars Transform</span>
                <ArrowRight className="w-3.5 h-3.5 text-ink-subtle rtl:rotate-180" strokeWidth={1.65} />
                <span>ClickHouse ({selected.destinationTable})</span>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-4 text-[length:var(--gradian-fs-table-body)]">
              <div>
                <dt className="text-ink-muted">Extraction Strategy</dt>
                <dd className="font-medium text-ink mt-0.5 capitalize">
                  {selected.extractionStrategy.replace(/_/g, ' ')}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">Load Strategy</dt>
                <dd className="font-medium text-ink mt-0.5 capitalize">
                  {selected.loadStrategy.replace(/_/g, ' ')}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">Watermark / Primary Key</dt>
                <dd className="font-mono text-ink mt-0.5">
                  {selected.watermarkColumn ?? 'None'} / {selected.primaryKeyColumn ?? 'None'}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">Batch Size / Parallelism</dt>
                <dd className="font-mono tabular-nums text-ink mt-0.5">
                  {formatNumber(selected.batchSize, locale)} · {selected.parallelism} workers
                </dd>
              </div>
            </dl>

            <div className="rounded-[var(--gradian-radius-sm)] border border-line bg-surface-subtle p-3 text-[length:var(--gradian-fs-table-body)] space-y-1">
              <p className="font-medium text-ink">
                Strategy Recovery & Limitation
              </p>
              <p className="text-ink-muted">
                {EXTRACTION_STRATEGIES[selected.extractionStrategy]?.recoveryBehavior}
              </p>
              <p className="text-amber-700 dark:text-amber-400">
                Limitation: {EXTRACTION_STRATEGIES[selected.extractionStrategy]?.limitation}
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <h3 className="text-[length:var(--gradian-fs-table-body)] font-semibold text-ink">
                  Version History ({versions.length})
                </h3>
                {versions.length >= 2 && (
                  <Button size="sm" variant="ghost" onClick={() => setShowDiff((prev) => !prev)}>
                    <GitBranch className="w-3.5 h-3.5" strokeWidth={1.65} />
                    {showDiff ? 'Hide Diff' : t.phase3.compareVersions}
                  </Button>
                )}
              </div>

              {showDiff && (
                <div className="mb-3">
                  <VersionDiffViewer
                    versions={versions}
                    pipelineCode={selected.code}
                    onRestoreVersion={canPublish ? handleRestoreVersion : undefined}
                    restoring={restoring}
                    compact
                  />
                </div>
              )}

              <ul className="divide-y divide-line-subtle border border-line rounded-[var(--gradian-radius-sm)] overflow-hidden">
                {versions.length === 0 ? (
                  <li className="px-4 py-4 text-[length:var(--gradian-fs-table-body)] text-ink-muted">No version records found.</li>
                ) : (
                  versions.map((v) => (
                    <li key={v.id} className="px-4 py-3 text-[length:var(--gradian-fs-table-body)] bg-surface">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-medium text-ink">
                          v{v.versionNumber} · {v.lifecycleState}
                        </span>
                        <span className="text-ink-subtle text-[length:var(--gradian-fs-meta)]">
                          {formatDateTime(v.publishedAt ?? v.createdAt, locale)}
                        </span>
                      </div>
                      <p className="text-ink-muted mt-0.5">{v.changeSummary}</p>
                    </li>
                  ))
                )}
              </ul>
            </div>
            </>
            )}
          </div>
        )}
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        title="Remove pipeline"
        description={deleteTarget ? `Delete "${deleteTarget.name}" (${deleteTarget.code})? This removes its graph, versions, and schedule.` : ''}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" disabled={deleting} onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting ? 'Removing...' : 'Remove'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-secondary">
          Executions and checkpoints for this pipeline are deleted with it.
        </p>
      </Dialog>

      <CreatePipelineDialog
        open={canCreate && createOpen}
        initial={createSeed}
        onClose={() => {
          setCreateOpen(false);
          setCreateSeed({});
        }}
        onCreated={async (pipeline) => {
          await load();
          if (canDesign) openPipelineInDesigner(pipeline.id);
        }}
      />

      <PipelineTemplatesDialog
        open={canCreate && templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        onSelectTemplate={applyTemplate}
      />

      <BackfillModal
        open={canTrigger && Boolean(backfillTarget)}
        pipeline={backfillTarget}
        onClose={() => setBackfillTarget(null)}
        onQueued={() => void load()}
      />

      <ScheduleModal
        open={canSchedule && Boolean(scheduleTarget)}
        pipelineId={scheduleTarget?.id ?? null}
        pipelineName={scheduleTarget?.name ?? ''}
        onClose={() => setScheduleTarget(null)}
        onSaved={() => void load()}
      />
    </div>
  );
}
