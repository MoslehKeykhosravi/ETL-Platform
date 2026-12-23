import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CalendarClock, CalendarRange, GitBranch, Layers, Play, Plus, RefreshCw, Workflow } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_CONNECTIONS, DEMO_PIPELINES, DEMO_TENANTS, DEMO_VERSIONS } from '../../shared/api/demo-seed';
import { EXTRACTION_STRATEGIES } from '../../server/domain/etl-logic';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime, formatNumber } from '../../shared/lib/format';
import type { PipelineTemplate } from '../../shared/lib/pipeline-phase3';
import type {
  ConnectionDTO,
  ExtractionStrategy,
  LoadStrategy,
  PipelineDTO,
  PipelineVersionDTO,
  TenantDTO,
} from '../../shared/types/platform';
import { useEntityTags } from '../../shared/lib/use-entity-tags';
import { Button } from '../../shared/ui/Button';
import { ConnectorIcon } from '../../shared/ui/ConnectorIcon';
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
  type SortDirection,
} from '../../shared/ui/DataTable';
import { Dialog, Drawer } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { SectionHero } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { TagFilterBar, TagList, TagPicker } from '../../shared/ui/TagManager';
import { BackfillModal } from './BackfillModal';
import { PipelineTemplatesDialog } from './PipelineTemplatesDialog';
import { VersionDiffViewer } from './VersionDiffViewer';
import { ScheduleModal } from '../designer/ScheduleModal';

export function PipelinesPage() {
  const { isLiveMode, locale, globalSearch, notify, navigate, t } = useApp();
  const [pipelines, setPipelines] = useState<PipelineDTO[]>([]);
  const [tenants, setTenants] = useState<TenantDTO[]>([]);
  const [connections, setConnections] = useState<ConnectionDTO[]>([]);
  const [selected, setSelected] = useState<PipelineDTO | null>(null);
  const [versions, setVersions] = useState<PipelineVersionDTO[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [backfillTarget, setBackfillTarget] = useState<PipelineDTO | null>(null);
  const [scheduleTarget, setScheduleTarget] = useState<PipelineDTO | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [localSearch, setLocalSearch] = useState('');
  const [sortKey, setSortKey] = useState<'id' | 'name' | 'status' | 'version'>('id');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [form, setForm] = useState({
    tenantId: 1,
    name: '',
    description: '',
    pipelineType: 'incremental',
    tags: [] as string[],
    sourceConnectionId: '',
    sourceTable: '',
    destinationConnectionId: '',
    destinationTable: '',
    extractionStrategy: 'watermark' as ExtractionStrategy,
    watermarkColumn: 'ModifiedAt',
    primaryKeyColumn: 'ID',
    loadStrategy: 'upsert' as LoadStrategy,
    batchSize: 50000,
    parallelism: 2,
    scheduleCron: '0 */2 * * *',
  });

  const load = async () => {
    if (!isLiveMode) {
      setPipelines(DEMO_PIPELINES);
      setTenants(DEMO_TENANTS);
      setConnections(DEMO_CONNECTIONS);
      return;
    }
    try {
      const [pRes, tRes, cRes] = await Promise.all([
        apiRequest<{ pipelines: PipelineDTO[] }>('/pipelines'),
        apiRequest<{ tenants: TenantDTO[] }>('/tenants'),
        apiRequest<{ connections: ConnectionDTO[] }>('/connections'),
      ]);
      setPipelines(pRes.pipelines);
      setTenants(tRes.tenants);
      setConnections(cRes.connections);
      if (tRes.tenants[0]) setForm((prev) => ({ ...prev, tenantId: tRes.tenants[0].id }));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load pipelines.', 'error');
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode]);

  const openDetails = async (pipeline: PipelineDTO) => {
    setSelected(pipeline);
    setShowDiff(false);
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
    setForm((prev) => ({
      ...prev,
      name: tpl.name,
      description: tpl.summary,
      pipelineType: tpl.pipelineType,
      tags: tpl.tags,
      sourceTable: tpl.sourceHint,
      destinationTable: tpl.destinationHint,
      extractionStrategy: tpl.extractionStrategy,
      watermarkColumn: tpl.watermarkColumn,
      primaryKeyColumn: tpl.primaryKeyColumn,
      loadStrategy: tpl.loadStrategy,
      batchSize: tpl.batchSize,
      parallelism: tpl.parallelism,
      scheduleCron: tpl.scheduleCron,
    }));
    setTemplatesOpen(false);
    setCreateOpen(true);
    notify(`Loaded template "${tpl.name}". Select tenant and connections; pipeline code is generated automatically.`, 'info');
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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLiveMode) {
      notify('Sign in with Google to persist pipeline definitions in PostgreSQL.', 'warning');
      return;
    }
    try {
      const res = await apiRequest<{ pipeline: PipelineDTO }>('/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          tenantId: Number(form.tenantId),
          sourceConnectionId: form.sourceConnectionId ? Number(form.sourceConnectionId) : null,
          destinationConnectionId: form.destinationConnectionId ? Number(form.destinationConnectionId) : null,
          batchSize: Number(form.batchSize),
          parallelism: Number(form.parallelism),
          scheduleCron: form.scheduleCron || null,
        }),
      });
      notify(`Pipeline "${res.pipeline.name}" (${res.pipeline.code}) saved as Draft v1.`, 'success');
      setCreateOpen(false);
      setForm({ ...form, name: '', sourceTable: '', destinationTable: '' });
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create pipeline.', 'error');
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
      notify('Sign in with Google to queue an execution request in PostgreSQL.', 'warning');
      return;
    }
    try {
      const res = await apiRequest<{ workerDispatch: { message: string; status: string } }>(
        `/pipelines/${pipeline.id}/execute`,
        { method: 'POST', body: JSON.stringify({ triggerType: 'manual' }) },
      );
      notify(res.workerDispatch.message, res.workerDispatch.status === 'queued' ? 'success' : 'warning');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to queue execution.', 'error');
    }
  };

  const pipelineIds = useMemo(() => pipelines.map((p) => p.id), [pipelines]);
  const {
    availableTags,
    selectedTagId,
    setSelectedTagId,
    getTagsFor,
    matchesTagFilter,
    createTag,
    assignTag,
    unassignTag,
  } = useEntityTags('pipeline', pipelineIds);

  const connectionById = useMemo(() => {
    const map = new Map<number, ConnectionDTO>();
    for (const c of connections) map.set(c.id, c);
    return map;
  }, [connections]);

  const toggleSort = (key: 'id' | 'name' | 'status' | 'version') => {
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
      if (sortKey === 'version') return (a.currentVersion - b.currentVersion) * dir;
      if (sortKey === 'status') return a.status.localeCompare(b.status) * dir;
      return a.name.localeCompare(b.name) * dir;
    });
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const activeStrategyDoc = EXTRACTION_STRATEGIES[form.extractionStrategy];

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow={locale === 'fa' ? 'یکپارچه‌سازی داده' : 'PIPELINES'}
        title={t.nav.pipelines}
        description="Metadata-driven extraction, transformation, loading, and immutable versioning."
        countLabel={`${formatNumber(pipelines.length, locale)} pipelines`}
        icon={GitBranch}
        actions={
          <>
            <Button
              size="sm"
              className="bg-white/10 hover:bg-white/18 text-white border border-white/15"
              onClick={() => navigate('designer')}
            >
              <Workflow className="w-3.5 h-3.5" />
              Open Designer
            </Button>
            <Button
              size="sm"
              className="bg-white/10 hover:bg-white/18 text-white border border-white/15"
              onClick={() => setTemplatesOpen(true)}
            >
              <Layers className="w-3.5 h-3.5" />
              {t.phase3.templates}
            </Button>
          </>
        }
      />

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
              searchPlaceholder="Search pipelines by ID, name, code, or table..."
              filters={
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
              }
              actions={
                <>
                  <Button size="sm" variant="secondary" onClick={() => void load()}>
                    <RefreshCw className="w-3.5 h-3.5" />
                    Refresh
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
                    <Plus className="w-3.5 h-3.5" />
                    New Pipeline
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
            />
          ) : undefined
        }
      >
        {filtered.length === 0 ? (
          <EmptyState
            title="No pipelines found"
            description="Define a metadata-driven pipeline to configure source extraction, Parquet staging, and ClickHouse loading."
            icon={GitBranch}
            action={
              <Button variant="primary" onClick={() => setCreateOpen(true)}>
                Create Pipeline
              </Button>
            }
          />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell sortDir={sortKey === 'id' ? sortDir : null} onSort={() => toggleSort('id')} className="w-[76px]">
                  ID
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'name' ? sortDir : null} onSort={() => toggleSort('name')}>
                  Pipeline
                </TableHeaderCell>
                <TableHeaderCell>Source → Destination</TableHeaderCell>
                <TableHeaderCell>Strategy</TableHeaderCell>
                <TableHeaderCell>Tags</TableHeaderCell>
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
                <TableHeaderCell align="end">Actions</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {paged.map((p) => {
                const srcConn = p.sourceConnectionId ? connectionById.get(p.sourceConnectionId) : undefined;
                const dstConn = p.destinationConnectionId ? connectionById.get(p.destinationConnectionId) : undefined;
                const rowTags = getTagsFor(p.id);
                return (
                  <TableRow key={p.id} interactive selected={selected?.id === p.id} onClick={() => openDetails(p)}>
                    <TableIdCell id={p.id} />
                    <TableCell className="max-w-[240px]">
                      <p className="font-medium text-ink truncate" title={p.name}>{p.name}</p>
                      <p className="text-[11px] text-ink-muted font-mono mt-0.5 truncate">
                        {p.code} · {p.tenantName ?? `Tenant #${p.tenantId}`}
                      </p>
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
                    <TableCell className="min-w-[140px]">
                      <div className="flex items-center gap-1 flex-wrap" onClick={(e) => e.stopPropagation()}>
                        <TagList
                          tags={rowTags}
                          maxVisible={2}
                          emptyLabel=""
                          onRemove={(tag) => void unassignTag(tag.id, 'pipeline', p.id)}
                        />
                        <TagPicker
                          entityType="pipeline"
                          entityId={p.id}
                          availableTags={availableTags}
                          assignedTags={rowTags}
                          onAssign={assignTag}
                          onUnassign={unassignTag}
                          onCreateTag={createTag}
                          align="start"
                        />
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <StatusLabel status={p.status} />
                    </TableCell>
                    <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                      v{p.currentVersion}
                    </TableCell>
                    <TableCell align="end" className="whitespace-nowrap">
                      <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <ActionIconButton label="Open in visual designer" onClick={() => navigate('designer')}>
                          <Workflow className="w-4 h-4" strokeWidth={1.7} />
                        </ActionIconButton>
                        <ActionIconButton label="Configure schedule" onClick={() => setScheduleTarget(p)}>
                          <CalendarClock className="w-4 h-4" strokeWidth={1.7} />
                        </ActionIconButton>
                        <Button size="sm" variant="ghost" onClick={() => setBackfillTarget(p)}>
                          <CalendarRange className="w-3.5 h-3.5" />
                          {t.phase3.backfill}
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => handleExecute(p)}>
                          <Play className="w-3.5 h-3.5" />
                          Queue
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

      <Drawer
        open={Boolean(selected)}
        title={selected?.name ?? ''}
        subtitle={selected ? `${selected.code} · v${selected.currentVersion}` : undefined}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="sm" onClick={() => handleExecute(selected)}>
                <Play className="w-3.5 h-3.5" />
                {t.common.runNow}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setBackfillTarget(selected)}>
                <CalendarRange className="w-3.5 h-3.5" />
                {t.phase3.backfill}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => handlePublish(selected)}>
                <GitBranch className="w-3.5 h-3.5" />
                {t.common.publish}
              </Button>
            </div>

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
                    onRestoreVersion={handleRestoreVersion}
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
          </div>
        )}
      </Drawer>

      <Dialog
        open={createOpen}
        title="Create Metadata-Driven Pipeline"
        description="Define extraction strategy, watermark handling, and destination semantics."
        onClose={() => setCreateOpen(false)}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Tenant" htmlFor="p-tenant">
              <select
                id="p-tenant"
                className={inputClass}
                value={form.tenantId}
                onChange={(e) => setForm({ ...form, tenantId: Number(e.target.value) })}
              >
                {tenants.map((ten) => (
                  <option key={ten.id} value={ten.id}>
                    {ten.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Pipeline Name" htmlFor="p-name">
              <input
                id="p-name"
                required
                className={inputClass}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="ERP Orders Incremental Sync"
              />
            </Field>
            <Field label="Schedule (5-field Cron)" htmlFor="p-cron">
              <input
                id="p-cron"
                className={inputClass}
                value={form.scheduleCron}
                onChange={(e) => setForm({ ...form, scheduleCron: e.target.value })}
                placeholder="0 */2 * * *"
              />
            </Field>
            <Field label="Source Connection" htmlFor="p-src-conn">
              <select
                id="p-src-conn"
                className={inputClass}
                value={form.sourceConnectionId}
                onChange={(e) => setForm({ ...form, sourceConnectionId: e.target.value })}
              >
                <option value="">Select source...</option>
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.type})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Source Table / View" htmlFor="p-src-tbl">
              <input
                id="p-src-tbl"
                required
                className={inputClass}
                value={form.sourceTable}
                onChange={(e) => setForm({ ...form, sourceTable: e.target.value })}
                placeholder="ERP_PROD.dbo.SalesOrders"
              />
            </Field>
            <Field label="Destination Connection" htmlFor="p-dst-conn">
              <select
                id="p-dst-conn"
                className={inputClass}
                value={form.destinationConnectionId}
                onChange={(e) => setForm({ ...form, destinationConnectionId: e.target.value })}
              >
                <option value="">Select destination...</option>
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.type})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Destination Table" htmlFor="p-dst-tbl">
              <input
                id="p-dst-tbl"
                required
                className={inputClass}
                value={form.destinationTable}
                onChange={(e) => setForm({ ...form, destinationTable: e.target.value })}
                placeholder="analytics_dw.fact_sales_orders"
              />
            </Field>
            <Field label="Extraction Strategy" htmlFor="p-ext">
              <select
                id="p-ext"
                className={inputClass}
                value={form.extractionStrategy}
                onChange={(e) =>
                  setForm({ ...form, extractionStrategy: e.target.value as ExtractionStrategy })
                }
              >
                {Object.values(EXTRACTION_STRATEGIES).map((st) => (
                  <option key={st.strategy} value={st.strategy}>
                    {st.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Load Strategy" htmlFor="p-load">
              <select
                id="p-load"
                className={inputClass}
                value={form.loadStrategy}
                onChange={(e) => setForm({ ...form, loadStrategy: e.target.value as LoadStrategy })}
              >
                <option value="append">Append</option>
                <option value="upsert">Upsert</option>
                <option value="merge">Merge</option>
                <option value="partition_replace">Partition Replace</option>
                <option value="time_window_replace">Time-Window Replace</option>
                <option value="truncate_reload">Truncate & Reload</option>
                <option value="scd1">SCD Type 1</option>
                <option value="scd2">SCD Type 2</option>
              </select>
            </Field>
            <Field label="Watermark Column" htmlFor="p-wm">
              <input
                id="p-wm"
                className={inputClass}
                value={form.watermarkColumn}
                onChange={(e) => setForm({ ...form, watermarkColumn: e.target.value })}
              />
            </Field>
            <Field label="Primary Key Column" htmlFor="p-pk">
              <input
                id="p-pk"
                className={inputClass}
                value={form.primaryKeyColumn}
                onChange={(e) => setForm({ ...form, primaryKeyColumn: e.target.value })}
              />
            </Field>
          </div>
          {activeStrategyDoc && (
            <p className="text-[length:var(--gradian-fs-table-body)] text-ink-muted bg-surface-subtle border border-line rounded-[var(--gradian-radius-sm)] p-3">
              {activeStrategyDoc.recoveryBehavior} Limitation: {activeStrategyDoc.limitation}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="primary" type="submit">
              Save Pipeline
            </Button>
          </div>
        </form>
      </Dialog>

      <PipelineTemplatesDialog
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        onSelectTemplate={applyTemplate}
      />

      <BackfillModal
        open={Boolean(backfillTarget)}
        pipeline={backfillTarget}
        onClose={() => setBackfillTarget(null)}
        onQueued={() => void load()}
      />

      <ScheduleModal
        open={Boolean(scheduleTarget)}
        pipelineId={scheduleTarget?.id ?? null}
        pipelineName={scheduleTarget?.name ?? ''}
        onClose={() => setScheduleTarget(null)}
        onSaved={() => void load()}
      />
    </div>
  );
}
