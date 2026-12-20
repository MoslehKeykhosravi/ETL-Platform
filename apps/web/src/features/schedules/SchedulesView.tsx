'use client';

import { useCallback, useEffect, useState } from 'react';
import { Pause, Play, RefreshCw } from 'lucide-react';
import type { AirflowDagSyncRow } from '@legacy/shared/lib/phase4-ops';
import { apiRequest } from '@/shared/api/client';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

interface AirflowResponse {
  configured: boolean;
  status: string;
  message: string;
  syncState: {
    lastSyncedAt: string;
    status: string;
    remoteDagCount: number;
    syncedCount: number;
  } | null;
  dags: AirflowDagSyncRow[];
}

export function SchedulesView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [data, setData] = useState<AirflowResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<AirflowResponse>('/airflow/dags');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Airflow DAG reconciliation.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  const syncNow = async () => {
    setBusy('sync');
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<AirflowResponse>('/airflow/sync', { method: 'POST' });
      setData(res);
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Airflow sync failed.');
    } finally {
      setBusy(null);
    }
  };

  const triggerDag = async (dagId: string) => {
    setBusy(`trigger:${dagId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ message: string }>(
        `/airflow/dags/${encodeURIComponent(dagId)}/trigger`,
        { method: 'POST' },
      );
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'DAG trigger failed.');
    } finally {
      setBusy(null);
    }
  };

  const togglePause = async (dagId: string, nextPaused: boolean) => {
    setBusy(`pause:${dagId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ message: string }>(
        `/airflow/dags/${encodeURIComponent(dagId)}/pause`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isPaused: nextPaused }),
        },
      );
      setNotice(res.message);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'DAG pause toggle failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Schedules & Airflow DAG Sync"
        description="Cron reconciliation between PostgreSQL pipelines and Apache Airflow REST API. Reports honest not_configured status when AIRFLOW_API_URL is unset."
        actions={
          firebaseUser ? (
            <>
              <Button onClick={() => void load()} disabled={loading}>
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
              <Button variant="primary" onClick={() => void syncNow()} disabled={busy === 'sync'}>
                Sync with Airflow
              </Button>
            </>
          ) : null
        }
      />

      {authLoading ? (
        <div className="text-sm text-slate-500">Checking authentication session…</div>
      ) : !firebaseUser ? (
        <AuthRequiredState />
      ) : (
        <>
          {error && <ErrorBanner message={error} />}
          {notice && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs font-medium text-indigo-800 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
              {notice}
            </div>
          )}
          {data && !data.configured && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              {data.message}
            </div>
          )}

          <Panel title={`Scheduled DAGs (${data?.dags.length ?? 0})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">DAG ID</th>
                    <th className="px-5 py-3 text-start">Pipeline</th>
                    <th className="px-5 py-3 text-start">Schedule (Cron)</th>
                    <th className="px-5 py-3 text-start">Sync Status</th>
                    <th className="px-5 py-3 text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {!data || data.dags.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading Airflow reconciliation…' : 'No scheduled pipelines registered yet.'}
                      </td>
                    </tr>
                  ) : (
                    data.dags.map((row) => (
                      <tr key={row.dagId}>
                        <td className="px-5 py-3 font-mono text-xs text-slate-900 dark:text-slate-100" dir="ltr">
                          {row.dagId}
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {row.pipelineName}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400" dir="ltr">
                          {row.expectedSchedule ?? 'manual'}
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={row.syncStatus} />
                        </td>
                        <td className="px-5 py-3 text-end">
                          <div className="inline-flex items-center gap-2">
                            <Button
                              size="sm"
                              onClick={() => void triggerDag(row.dagId)}
                              disabled={busy === `trigger:${row.dagId}`}
                            >
                              <Play className="h-3.5 w-3.5" />
                              Trigger
                            </Button>
                            <Button
                              size="sm"
                              onClick={() => void togglePause(row.dagId, row.syncStatus !== 'paused_in_airflow')}
                              disabled={busy === `pause:${row.dagId}`}
                            >
                              <Pause className="h-3.5 w-3.5" />
                              {row.syncStatus === 'paused_in_airflow' ? 'Resume' : 'Pause'}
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
        </>
      )}
    </div>
  );
}
