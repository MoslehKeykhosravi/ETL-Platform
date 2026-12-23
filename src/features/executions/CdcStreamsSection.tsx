import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw, Trash2 } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_CDC_STREAMS, DEMO_CONNECTIONS, DEMO_PIPELINES } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime, formatNumber } from '../../shared/lib/format';
import { useTableState } from '../../shared/lib/use-table-state';
import type { CdcEngine, CdcStreamDTO } from '../../shared/lib/phase6-release';
import type { ConnectionDTO, PipelineDTO } from '../../shared/types/platform';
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
  ActionIconButton,
  AddActionButton,
  RefreshIconButton,
  TablePagination,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

const ENGINE_LABEL: Record<CdcEngine, string> = {
  postgresql_logical: 'PostgreSQL Logical',
  sql_server_cdc: 'SQL Server CDC',
  mysql_binlog: 'MySQL Binlog',
};

export function CdcStreamsSection({ pipelines: parentPipelines }: { pipelines: PipelineDTO[] }) {
  const { isLiveMode, locale, notify, can, activeTenantId } = useApp();
  const canPoll = can('execution:trigger');
  const canManage = can('pipeline:write');
  const canRegister = canManage && can('connection:read') && can('pipeline:read');
  const [streams, setStreams] = useState<CdcStreamDTO[]>(() =>
    isLiveMode ? [] : DEMO_CDC_STREAMS,
  );
  const [connections, setConnections] = useState<ConnectionDTO[]>(() =>
    isLiveMode ? [] : DEMO_CONNECTIONS,
  );
  const [workerConfigured, setWorkerConfigured] = useState(false);
  const [pollingId, setPollingId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const pipelines = isLiveMode ? parentPipelines : parentPipelines.length > 0 ? parentPipelines : DEMO_PIPELINES;

  const [form, setForm] = useState({
    name: '',
    pipelineId: String(pipelines[0]?.id ?? 1),
    connectionId: String(DEMO_CONNECTIONS[0]?.id ?? 1),
    sourceEngine: 'postgresql_logical' as CdcEngine,
    sourceTable: '',
    slotOrInstance: '',
    primaryKeyColumn: 'id',
    initialLsn: '',
  });

  const load = useCallback(async () => {
    if (!isLiveMode) {
      setStreams(DEMO_CDC_STREAMS);
      setConnections(DEMO_CONNECTIONS);
      setWorkerConfigured(false);
      return;
    }
    try {
      const tenantQuery = typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
      const [sRes, cRes] = await Promise.all([
        apiRequest<{ workerConfigured: boolean; streams: CdcStreamDTO[] }>(`/cdc/streams${tenantQuery}`),
        canRegister
          ? apiRequest<{ connections: ConnectionDTO[] }>(`/connections${tenantQuery}`).catch(() => null)
          : null,
      ]);
      setStreams(sRes.streams);
      setWorkerConfigured(sRes.workerConfigured);
      setConnections(cRes?.connections ?? []);
    } catch {
      setStreams([]);
    }
  }, [isLiveMode, activeTenantId, canRegister]);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePoll = async (stream: CdcStreamDTO) => {
    if (!isLiveMode) {
      notify(
        `Preview mode: Sign in to trigger live CDC polling for "${stream.name}" (requires ETL_WORKER_API_URL).`,
        'warning',
      );
      return;
    }
    setPollingId(stream.id);
    try {
      const res = await apiRequest<{ configured: boolean; status: string; message: string; stream: CdcStreamDTO | null }>(
        `/cdc/streams/${stream.id}/poll`,
        { method: 'POST' },
      );
      if (res.stream) {
        setStreams((prev) => prev.map((s) => (s.id === stream.id ? res.stream! : s)));
      }
      notify(res.message, res.configured ? 'info' : 'warning');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to poll CDC stream.', 'error');
    } finally {
      setPollingId(null);
    }
  };

  const handleDelete = async (stream: CdcStreamDTO) => {
    if (!isLiveMode) {
      setStreams((prev) => prev.filter((s) => s.id !== stream.id));
      notify('Removed sample stream from preview.', 'info');
      return;
    }
    try {
      await apiRequest(`/cdc/streams/${stream.id}`, { method: 'DELETE' });
      setStreams((prev) => prev.filter((s) => s.id !== stream.id));
      notify(`Deleted CDC stream "${stream.name}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete CDC stream.', 'error');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(form.slotOrInstance.trim())) {
      setFormError('Replication slot or capture instance must use letters, numbers, and underscores only.');
      return;
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(form.primaryKeyColumn.trim())) {
      setFormError('Primary key column must be a valid SQL identifier.');
      return;
    }
    const chosenPipe = pipelines.find((p) => String(p.id) === form.pipelineId) ?? pipelines[0];
    const payload = {
      name: form.name.trim(),
      pipelineId: String(chosenPipe?.id ?? form.pipelineId),
      pipelineName: chosenPipe?.name ?? 'Pipeline',
      connectionId: form.connectionId,
      sourceEngine: form.sourceEngine,
      sourceTable: form.sourceTable.trim(),
      slotOrInstance: form.slotOrInstance.trim(),
      primaryKeyColumn: form.primaryKeyColumn.trim(),
      initialLsn: form.initialLsn.trim() || undefined,
    };

    if (!isLiveMode) {
      const demoItem: CdcStreamDTO = {
        id: `cdc_preview_${Date.now()}`,
        ...payload,
        lastCommittedLsn: payload.initialLsn ?? null,
        lagSeconds: null,
        status: 'not_configured',
        eventsProcessed: 0,
        lastPolledAt: null,
        lastError: 'Preview mode — sign in to persist CDC stream registration in PostgreSQL.',
        createdAt: new Date().toISOString(),
      };
      setStreams((prev) => [demoItem, ...prev]);
      setDialogOpen(false);
      setForm({ ...form, name: '', sourceTable: '', slotOrInstance: '', initialLsn: '' });
      notify('Registered sample CDC stream in preview.', 'info');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ stream: CdcStreamDTO }>('/cdc/streams', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setStreams((prev) => [res.stream, ...prev]);
      setDialogOpen(false);
      setForm({ ...form, name: '', sourceTable: '', slotOrInstance: '', initialLsn: '' });
      notify(`Registered CDC stream "${res.stream.name}".`, 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to register CDC stream.');
    } finally {
      setSaving(false);
    }
  };

  const healthyCount = streams.filter((s) => s.status === 'healthy').length;
  const warningCount = streams.filter((s) => s.status === 'warning' || s.status === 'critical').length;
  const unconfiguredCount = streams.filter((s) => s.status === 'not_configured').length;
  const totalEvents = streams.reduce((acc, s) => acc + s.eventsProcessed, 0);

  const streamsTable = useTableState<CdcStreamDTO, 'id' | 'name' | 'engine' | 'lsn' | 'lag' | 'status'>({
    rows: streams,
    searchText: (s) =>
      `${s.id} ${s.name} ${s.sourceTable} ${s.sourceEngine} ${s.slotOrInstance} ${s.primaryKeyColumn} ${s.status} ${s.lastCommittedLsn ?? ''} ${s.lastError ?? ''}`,
    sortValue: (s, key) => {
      if (key === 'id') return s.id;
      if (key === 'name') return s.name;
      if (key === 'engine') return s.sourceEngine;
      if (key === 'lsn') return s.lastCommittedLsn ?? '';
      if (key === 'lag') return s.lagSeconds ?? -1;
      return s.status;
    },
    initialSort: 'name',
    initialDir: 'asc',
  });

  const actionCol = canPoll || canManage;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Panel>
          <div className="p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Healthy Streams</p>
            <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {healthyCount}
            </p>
          </div>
        </Panel>
        <Panel>
          <div className="p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Lag Warnings / Critical</p>
            <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {warningCount}
            </p>
          </div>
        </Panel>
        <Panel>
          <div className="p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Awaiting Worker</p>
            <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {unconfiguredCount}
            </p>
          </div>
        </Panel>
        <Panel>
          <div className="p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Events Compacted</p>
            <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {formatNumber(totalEvents, locale)}
            </p>
          </div>
        </Panel>
      </div>

      {!workerConfigured && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
          <Activity className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Live WAL and transaction-log polling runs inside the decoupled Python Data Plane (
            <code className="font-mono">etl_engine/app/cdc/log_reader.py</code>). Set{' '}
            <code className="font-mono">ETL_WORKER_API_URL</code> to advance LSN offsets against live databases.
          </span>
        </div>
      )}

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="CDC Log Reader Streams"
            subtitle="Atomic forward-only LSN offset tracking with hard-delete tombstone compaction."
            searchValue={streamsTable.search}
            onSearchChange={streamsTable.onSearchChange}
            searchPlaceholder="Search CDC streams..."
            viewMode={viewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
            actions={
              <>
                {canRegister && (
                  <AddActionButton icon={Activity} label="Register CDC Stream" onClick={() => {
                    setForm((prev) => ({
                      ...prev,
                      pipelineId: String(pipelines[0]?.id ?? ''),
                      connectionId: String(connections[0]?.id ?? ''),
                    }));
                    setDialogOpen(true);
                  }} />
                )}
                <RefreshIconButton label="Refresh CDC streams" onClick={() => void load()} />
              </>
            }
          />
        }
        footer={
          streams.length > 0 ? (
            <TablePagination
              page={streamsTable.page}
              pageSize={streamsTable.pageSize}
              totalItems={streamsTable.filtered.length}
              onPageChange={streamsTable.setPage}
              onPageSizeChange={streamsTable.setPageSize}
              exportLabel="Export displayed CDC streams"
              onExport={() =>
                downloadTableCsv(
                  'cdc-streams',
                  ['ID', 'Name', 'Source Table', 'Engine', 'LSN', 'Lag', 'Status'],
                  streamsTable.pageRows.map((s) => [
                    s.id,
                    s.name,
                    s.sourceTable,
                    s.sourceEngine,
                    s.lastCommittedLsn,
                    s.lagSeconds ?? '',
                    s.status,
                  ]),
                )
              }
            />
          ) : undefined
        }
      >
        {streams.length === 0 ? (
          <EmptyState
            title="No CDC log reader streams registered"
            description="Register a WAL or transaction log capture stream to track forward-only LSN offsets."
            icon={Activity}
          />
        ) : viewMode === 'grid' ? (
          <TableEntityGrid>
            {streamsTable.pageRows.length === 0 ? (
              <p className="col-span-full px-5 py-10 text-center text-xs text-ink-muted">
                No CDC streams match this search.
              </p>
            ) : (
            streamsTable.pageRows.map((s) => (
              <TableEntityGridCard
                key={s.id}
                title={s.name}
                subtitle={`${s.id} · ${s.sourceTable}`}
                status={<StatusLabel status={s.status} />}
                meta={<p className="font-mono text-ink-muted">{s.sourceEngine} · {s.lastCommittedLsn}</p>}
              />
            )))}
          </TableEntityGrid>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell
                  className="w-[120px]"
                  sortDir={streamsTable.sortKey === 'id' ? streamsTable.sortDir : null}
                  onSort={() => streamsTable.toggleSort('id')}
                >
                  ID
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={streamsTable.sortKey === 'name' ? streamsTable.sortDir : null}
                  onSort={() => streamsTable.toggleSort('name')}
                >
                  Stream / Source Table
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={streamsTable.sortKey === 'engine' ? streamsTable.sortDir : null}
                  onSort={() => streamsTable.toggleSort('engine')}
                >
                  Engine / Slot
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={streamsTable.sortKey === 'lsn' ? streamsTable.sortDir : null}
                  onSort={() => streamsTable.toggleSort('lsn')}
                >
                  Committed LSN
                </TableHeaderCell>
                <TableHeaderCell
                  align="end"
                  sortDir={streamsTable.sortKey === 'lag' ? streamsTable.sortDir : null}
                  onSort={() => streamsTable.toggleSort('lag')}
                >
                  Lag
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={streamsTable.sortKey === 'status' ? streamsTable.sortDir : null}
                  onSort={() => streamsTable.toggleSort('status')}
                >
                  Status
                </TableHeaderCell>
                {actionCol && <TableHeaderCell align="end">Actions</TableHeaderCell>}
              </tr>
            </TableHead>
            <TableBody>
              {streamsTable.pageRows.length === 0 ? (
                <TableState colSpan={actionCol ? 7 : 6}>No CDC streams match this search.</TableState>
              ) : (
              streamsTable.pageRows.map((s) => (
                <TableRow key={s.id}>
                  <TableIdCell id={s.id} prefix="" className="w-[120px] max-w-[140px] truncate" />
                  <TableCell className="max-w-[240px]">
                    <p className="font-medium text-ink truncate" title={s.name}>{s.name}</p>
                    <p className="text-[11px] font-mono text-ink-muted truncate mt-0.5" title={s.sourceTable}>{s.sourceTable}</p>
                    {s.lastError && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1 line-clamp-2">{s.lastError}</p>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <p className="text-ink-secondary text-xs">{ENGINE_LABEL[s.sourceEngine]}</p>
                    <p className="text-[11px] font-mono text-ink-muted mt-0.5">
                      {s.slotOrInstance} · pk:{s.primaryKeyColumn}
                    </p>
                  </TableCell>
                  <TableCell mono className="text-ink-secondary whitespace-nowrap">
                    {s.lastCommittedLsn ?? '—'}
                    {s.lastPolledAt && (
                      <p className="text-[10px] text-ink-subtle font-sans mt-0.5">
                        {formatDateTime(s.lastPolledAt, locale)}
                      </p>
                    )}
                  </TableCell>
                  <TableCell align="end" mono className="text-ink-secondary whitespace-nowrap">
                    {s.lagSeconds !== null ? `${s.lagSeconds}s` : '—'}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <StatusLabel status={s.status} />
                  </TableCell>
                  {(canPoll || canManage) && <TableCell align="end" className="whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {canPoll && <ActionIconButton
                        label={pollingId === s.id ? 'Polling stream' : `Poll ${s.name}`}
                        disabled={pollingId === s.id}
                        onClick={() => handlePoll(s)}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${pollingId === s.id ? 'animate-spin' : ''}`} strokeWidth={1.65} />
                      </ActionIconButton>}
                      {canManage && <ActionIconButton
                        tone="danger"
                        label={`Remove ${s.name}`}
                        onClick={() => handleDelete(s)}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.65} />
                      </ActionIconButton>}
                    </div>
                  </TableCell>}
                </TableRow>
              )))}
            </TableBody>
          </Table>
        )}
      </TableContainer>

      <Dialog
        open={canRegister && dialogOpen}
        title="Register CDC Log Reader"
        description="Configure a log-based replication slot or SQL Server capture instance."
        onClose={() => setDialogOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {formError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {formError}
            </div>
          )}
          <Field label="Stream Name">
            <input
              required
              className={inputClass}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Orders WAL Replication"
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Source Engine">
              <select
                className={inputClass}
                value={form.sourceEngine}
                onChange={(e) => setForm({ ...form, sourceEngine: e.target.value as CdcEngine })}
              >
                <option value="postgresql_logical">PostgreSQL Logical (wal2json)</option>
                <option value="sql_server_cdc">SQL Server CDC</option>
                <option value="mysql_binlog">MySQL Binlog</option>
              </select>
            </Field>
            <Field label="Pipeline">
              <select
                className={inputClass}
                value={form.pipelineId}
                onChange={(e) => setForm({ ...form, pipelineId: e.target.value })}
              >
                {pipelines.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Source Connection">
              <select
                className={inputClass}
                value={form.connectionId}
                onChange={(e) => setForm({ ...form, connectionId: e.target.value })}
              >
                {connections.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Primary Key Column">
              <input
                required
                className={`${inputClass} font-mono`}
                value={form.primaryKeyColumn}
                onChange={(e) => setForm({ ...form, primaryKeyColumn: e.target.value })}
                placeholder="order_id"
              />
            </Field>
          </div>
          <Field label="Source Table (FQN)">
            <input
              required
              className={`${inputClass} font-mono`}
              value={form.sourceTable}
              onChange={(e) => setForm({ ...form, sourceTable: e.target.value })}
              placeholder="clinical_ops.public.lab_samples"
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Slot / Capture Instance">
              <input
                required
                className={`${inputClass} font-mono`}
                value={form.slotOrInstance}
                onChange={(e) => setForm({ ...form, slotOrInstance: e.target.value })}
                placeholder="meridian_samples_slot"
              />
            </Field>
            <Field label="Initial LSN (optional)">
              <input
                className={`${inputClass} font-mono`}
                value={form.initialLsn}
                onChange={(e) => setForm({ ...form, initialLsn: e.target.value })}
                placeholder="0/18A2B040 or 0x0001"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Registering...' : 'Register Stream'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
