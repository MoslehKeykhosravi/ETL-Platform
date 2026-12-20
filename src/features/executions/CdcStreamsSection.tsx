import { useCallback, useEffect, useState } from 'react';
import { Activity, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_CDC_STREAMS, DEMO_CONNECTIONS, DEMO_PIPELINES } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime, formatNumber } from '../../shared/lib/format';
import type { CdcEngine, CdcStreamDTO } from '../../shared/lib/phase6-release';
import type { ConnectionDTO, PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

const ENGINE_LABEL: Record<CdcEngine, string> = {
  postgresql_logical: 'PostgreSQL Logical',
  sql_server_cdc: 'SQL Server CDC',
  mysql_binlog: 'MySQL Binlog',
};

export function CdcStreamsSection({ pipelines: parentPipelines }: { pipelines: PipelineDTO[] }) {
  const { isLiveMode, locale, notify } = useApp();
  const [streams, setStreams] = useState<CdcStreamDTO[]>(DEMO_CDC_STREAMS);
  const [connections, setConnections] = useState<ConnectionDTO[]>(DEMO_CONNECTIONS);
  const [workerConfigured, setWorkerConfigured] = useState(false);
  const [pollingId, setPollingId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const pipelines = parentPipelines.length > 0 ? parentPipelines : DEMO_PIPELINES;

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
      const [sRes, cRes] = await Promise.all([
        apiRequest<{ workerConfigured: boolean; streams: CdcStreamDTO[] }>('/cdc/streams'),
        apiRequest<{ connections: ConnectionDTO[] }>('/connections'),
      ]);
      setStreams(sRes.streams);
      setWorkerConfigured(sRes.workerConfigured);
      setConnections(cRes.connections);
    } catch {
      setStreams([]);
    }
  }, [isLiveMode]);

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

      <Panel
        title="CDC Log Reader Streams"
        subtitle="Atomic forward-only LSN offset tracking with hard-delete tombstone compaction."
        action={
          <Button variant="primary" onClick={() => setDialogOpen(true)}>
            <Plus className="w-4 h-4" />
            Register CDC Stream
          </Button>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="text-start font-medium px-5 py-3">Stream / Source Table</th>
                <th className="text-start font-medium px-3 py-3">Engine / Slot</th>
                <th className="text-start font-medium px-3 py-3">Committed LSN</th>
                <th className="text-end font-medium px-3 py-3">Lag</th>
                <th className="text-start font-medium px-3 py-3">Status</th>
                <th className="text-end font-medium px-5 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {streams.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-500">
                    No CDC log reader streams registered yet.
                  </td>
                </tr>
              ) : (
                streams.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3.5 min-w-[200px]">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100">{s.name}</p>
                      <p className="text-[11px] font-mono text-slate-500 break-all mt-0.5">{s.sourceTable}</p>
                      {s.lastError && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1">{s.lastError}</p>
                      )}
                    </td>
                    <td className="px-3 py-3.5">
                      <p className="text-xs text-slate-800 dark:text-slate-200">{ENGINE_LABEL[s.sourceEngine]}</p>
                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                        {s.slotOrInstance} · pk:{s.primaryKeyColumn}
                      </p>
                    </td>
                    <td className="px-3 py-3.5 font-mono text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {s.lastCommittedLsn ?? '—'}
                      {s.lastPolledAt && (
                        <p className="text-[10px] text-slate-400 font-sans mt-0.5">
                          {formatDateTime(s.lastPolledAt, locale)}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-3.5 text-end font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {s.lagSeconds !== null ? `${s.lagSeconds}s` : '—'}
                    </td>
                    <td className="px-3 py-3.5 whitespace-nowrap">
                      <StatusLabel status={s.status} />
                    </td>
                    <td className="px-5 py-3.5 text-end whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          variant="secondary"
                          onClick={() => handlePoll(s)}
                          disabled={pollingId === s.id}
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${pollingId === s.id ? 'animate-spin' : ''}`} />
                          Poll
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={() => handleDelete(s)}
                          aria-label={`Delete ${s.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-slate-500 hover:text-red-600" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      <Dialog
        open={dialogOpen}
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
