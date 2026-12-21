import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Pause, Play, RefreshCw } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_AIRFLOW_DAGS, DEMO_PIPELINES } from '../../shared/api/demo-seed';
import { DEMO_SCHEDULES } from '../../shared/api/demo-seed-enterprise';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type { AirflowDagSyncRow } from '../../shared/lib/phase4-ops';
import type { PipelineScheduleDTO } from '../../shared/types/enterprise';
import type { PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { ScheduleModal } from '../designer/ScheduleModal';

interface AirflowSyncState {
  lastSyncedAt: string | null;
  status: 'synced' | 'error' | 'not_configured';
  message: string;
  remoteDagCount: number;
  syncedCount: number;
  missingCount: number;
  mismatchCount: number;
  pausedCount: number;
}

interface AirflowDagsResponse {
  configured: boolean;
  status: 'ok' | 'error' | 'not_configured';
  message: string;
  syncState: AirflowSyncState | null;
  dags: AirflowDagSyncRow[];
}

export function SchedulesPage() {
  const { isLiveMode, infrastructure, locale, notify, t } = useApp();
  const [pipelines, setPipelines] = useState<PipelineDTO[]>(DEMO_PIPELINES);
  const [dags, setDags] = useState<AirflowDagSyncRow[]>(DEMO_AIRFLOW_DAGS);
  const [syncState, setSyncState] = useState<AirflowSyncState | null>(null);
  const [airflowConfigured, setAirflowConfigured] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [busyDagId, setBusyDagId] = useState<string | null>(null);
  const [schedules, setSchedules] = useState<PipelineScheduleDTO[]>(DEMO_SCHEDULES);
  const [editScheduleTarget, setEditScheduleTarget] = useState<{
    pipelineId: number;
    pipelineName: string;
    schedule: PipelineScheduleDTO | null;
  } | null>(null);

  const airflow = infrastructure.find((i) => i.id === 'airflow');

  const load = useCallback(async () => {
    if (!isLiveMode) {
      setPipelines(DEMO_PIPELINES);
      setDags(DEMO_AIRFLOW_DAGS);
      setSchedules(DEMO_SCHEDULES);
      setSyncState(null);
      setAirflowConfigured(false);
      return;
    }
    try {
      const [pipeRes, dagRes, schRes] = await Promise.all([
        apiRequest<{ pipelines: PipelineDTO[] }>('/pipelines'),
        apiRequest<AirflowDagsResponse>('/airflow/dags'),
        apiRequest<{ schedules: PipelineScheduleDTO[] }>('/schedules').catch(() => ({ schedules: [] })),
      ]);
      setPipelines(pipeRes.pipelines);
      setDags(dagRes.dags);
      setSchedules(schRes.schedules);
      setSyncState(dagRes.syncState);
      setAirflowConfigured(dagRes.configured);
    } catch {
      setPipelines([]);
      setDags([]);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSync = async () => {
    if (!isLiveMode) {
      notify('Preview mode: Sign in with Google to run live Apache Airflow DAG sync.', 'warning');
      return;
    }
    setSyncing(true);
    try {
      const res = await apiRequest<AirflowDagsResponse>('/airflow/sync', { method: 'POST' });
      setDags(res.dags);
      setSyncState(res.syncState);
      setAirflowConfigured(res.configured);
      notify(res.message, res.status === 'ok' ? 'success' : 'warning');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Airflow sync failed.', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleTrigger = async (dagId: string) => {
    if (!isLiveMode) {
      notify(`Preview mode: Configure AIRFLOW_API_URL to trigger ${dagId}.`, 'warning');
      return;
    }
    setBusyDagId(dagId);
    try {
      const res = await apiRequest<{ ok: boolean; configured: boolean; message: string }>(
        `/airflow/dags/${encodeURIComponent(dagId)}/trigger`,
        { method: 'POST' },
      );
      notify(res.message, res.ok ? 'success' : 'warning');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to trigger Airflow DAG.', 'error');
    } finally {
      setBusyDagId(null);
    }
  };

  const handleTogglePause = async (dag: AirflowDagSyncRow) => {
    const nextPaused = !(dag.isPaused ?? false);
    if (!isLiveMode) {
      notify(
        `Preview mode: Configure AIRFLOW_API_URL to ${nextPaused ? 'pause' : 'resume'} ${dag.dagId}.`,
        'warning',
      );
      return;
    }
    setBusyDagId(dag.dagId);
    try {
      const res = await apiRequest<{ ok: boolean; configured: boolean; message: string }>(
        `/airflow/dags/${encodeURIComponent(dag.dagId)}/pause`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isPaused: nextPaused }),
        },
      );
      notify(res.message, res.ok ? 'success' : 'warning');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update DAG state.', 'error');
    } finally {
      setBusyDagId(null);
    }
  };

  const pipelineById = new Map(pipelines.map((p) => [p.id, p]));
  const syncedCount = dags.filter((d) => d.syncStatus === 'synced').length;
  const missingCount = dags.filter((d) => d.syncStatus === 'missing_in_airflow').length;
  const mismatchCount = dags.filter((d) => d.syncStatus === 'schedule_mismatch').length;
  const pausedCount = dags.filter((d) => d.syncStatus === 'paused_in_airflow').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t.nav.schedules}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Cron schedules, backfill windows, and live Apache Airflow DAG reconciliation.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <StatusLabel status={airflowConfigured ? 'connected' : airflow?.status ?? 'not_configured'} />
          <Button variant="primary" onClick={handleSync} disabled={syncing}>
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing...' : 'Sync Airflow DAGs'}
          </Button>
        </div>
      </div>

      {!airflowConfigured && airflow?.status !== 'connected' && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
          Apache Airflow is not yet connected (configure <span className="font-mono">AIRFLOW_API_URL</span> and optional <span className="font-mono">AIRFLOW_API_TOKEN</span> or <span className="font-mono">AIRFLOW_API_USER</span>/<span className="font-mono">AIRFLOW_API_PASSWORD</span>). DAG triggers and pause actions report honest unconfigured status until linked.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Last Sync</p>
          <p className="text-xs font-medium text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
            {syncState?.lastSyncedAt ? formatDateTime(syncState.lastSyncedAt, locale) : 'Never synced'}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Synced DAGs</p>
          <p className="text-lg font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
            {syncedCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Missing in Airflow</p>
          <p className="text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
            {missingCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Schedule Mismatch</p>
          <p className="text-lg font-semibold text-amber-700 dark:text-amber-400 tabular-nums mt-0.5">
            {mismatchCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Paused</p>
          <p className="text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
            {pausedCount}
          </p>
        </div>
      </div>

      <Panel title="Airflow DAG Reconciliation">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="text-start font-medium px-5 py-3">Pipeline</th>
                <th className="text-start font-medium px-3 py-3">Airflow DAG ID</th>
                <th className="text-start font-medium px-3 py-3">Expected / Remote Cron</th>
                <th className="text-start font-medium px-3 py-3">Sync Status</th>
                <th className="text-start font-medium px-3 py-3">Last Outcome</th>
                <th className="text-end font-medium px-5 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {dags.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-500">
                    No scheduled pipelines configured yet.
                  </td>
                </tr>
              ) : (
                dags.map((dag) => {
                  const pipe = pipelineById.get(dag.pipelineId);
                  const isBusy = busyDagId === dag.dagId;
                  return (
                    <tr key={dag.dagId}>
                      <td className="px-5 py-3.5">
                        <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          {dag.pipelineName}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">{dag.pipelineCode}</p>
                      </td>
                      <td className="px-3 py-3.5 font-mono text-xs text-slate-700 dark:text-slate-300">
                        {dag.dagId}
                      </td>
                      <td className="px-3 py-3.5 font-mono text-xs text-slate-700 dark:text-slate-300">
                        <div>{dag.expectedSchedule ?? '—'}</div>
                        {dag.remoteSchedule && dag.remoteSchedule !== dag.expectedSchedule && (
                          <div className="text-[11px] text-amber-600 dark:text-amber-400">
                            remote: {dag.remoteSchedule}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3.5">
                        <StatusLabel status={dag.syncStatus} />
                      </td>
                      <td className="px-3 py-3.5">
                        <StatusLabel status={dag.lastRunState ?? pipe?.lastExecutionStatus ?? 'untested'} />
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => handleTrigger(dag.dagId)}
                          >
                            <Play className="w-3 h-3" />
                            Trigger
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => handleTogglePause(dag)}
                          >
                            {dag.isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                            {dag.isPaused ? 'Resume' : 'Pause'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Pipeline Schedule Policies">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="text-start font-medium px-5 py-3">Pipeline</th>
                <th className="text-start font-medium px-3 py-3">Mode / Cron</th>
                <th className="text-start font-medium px-3 py-3">Timezone</th>
                <th className="text-start font-medium px-3 py-3">Retries / Concurrency</th>
                <th className="text-start font-medium px-3 py-3">Status</th>
                <th className="text-end font-medium px-5 py-3">Configure</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {pipelines.map((p) => {
                const sch = schedules.find((s) => s.pipelineId === p.id) ?? null;
                return (
                  <tr key={p.id}>
                    <td className="px-5 py-3">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100">{p.name}</p>
                      <p className="text-[11px] font-mono text-slate-500">{p.code}</p>
                    </td>
                    <td className="px-3 py-3 text-xs">
                      <span className="capitalize font-medium">{sch?.mode.replace(/_/g, ' ') ?? 'manual'}</span>
                      <span className="ms-2 font-mono text-slate-500" dir="ltr">
                        {sch?.cronExpression ?? p.scheduleCron ?? '—'}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {sch?.timezone ?? 'UTC'}
                    </td>
                    <td className="px-3 py-3 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                      {sch ? `${sch.retryCount} retries · max ${sch.maxConcurrentRuns}` : '—'}
                    </td>
                    <td className="px-3 py-3">
                      <StatusLabel status={sch?.enabled ? 'active' : 'disabled'} />
                    </td>
                    <td className="px-5 py-3 text-end">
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
                        {sch ? 'Edit' : 'Set Schedule'}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <ScheduleModal
        open={Boolean(editScheduleTarget)}
        pipelineId={editScheduleTarget?.pipelineId ?? null}
        pipelineName={editScheduleTarget?.pipelineName ?? ''}
        initialSchedule={editScheduleTarget?.schedule ?? null}
        onClose={() => setEditScheduleTarget(null)}
        onSaved={(saved) => {
          setSchedules((prev) => {
            const idx = prev.findIndex((s) => s.pipelineId === saved.pipelineId);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = saved;
              return next;
            }
            return [saved, ...prev];
          });
        }}
      />
    </div>
  );
}
