'use client';

import { useCallback, useEffect, useState } from 'react';
import { Ban, RefreshCw, RotateCcw } from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import type { ExecutionDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

const CANCELLABLE_STATUSES = new Set(['queued', 'running', 'waiting_for_worker', 'pending']);
const RETRYABLE_STATUSES = new Set(['failed', 'cancelled', 'timed_out']);

export function ExecutionsView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [executions, setExecutions] = useState<ExecutionDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ executions: ExecutionDto[] }>('/executions');
      setExecutions(data.executions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load executions.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCancel = async (ex: ExecutionDto) => {
    setBusyId(ex.id);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/executions/${ex.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled via Control Plane UI' }),
      });
      setNotice(`Cancelled ${ex.executionCode}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel execution.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRetry = async (ex: ExecutionDto) => {
    setBusyId(ex.id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ execution: ExecutionDto; workerDispatch: string }>(
        `/executions/${ex.id}/retry`,
        { method: 'POST' },
      );
      setNotice(
        `Queued retry ${res.execution.executionCode} (${res.workerDispatch.replaceAll('_', ' ')}).`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to retry execution.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Pipeline Executions"
        description="Operational run ledger with cancel and retry controls backed by /api/v1/executions. Heavy data processing executes solely inside the external Python Data Plane (/etl_engine)."
        actions={
          firebaseUser ? (
            <Button onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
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
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
              {notice}
            </div>
          )}
          <Panel title={`Execution History (${executions.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Run Code</th>
                    <th className="px-5 py-3 text-start">Stage</th>
                    <th className="px-5 py-3 text-start">Status</th>
                    <th className="px-5 py-3 text-end">Extracted</th>
                    <th className="px-5 py-3 text-end">Loaded</th>
                    <th className="px-5 py-3 text-end">Rejected</th>
                    <th className="px-5 py-3 text-start">Triggered By</th>
                    <th className="px-5 py-3 text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {executions.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading executions…' : 'No executions queued yet.'}
                      </td>
                    </tr>
                  ) : (
                    executions.map((ex) => {
                      const statusKey = ex.status.toLowerCase();
                      const canCancel = CANCELLABLE_STATUSES.has(statusKey);
                      const canRetry = RETRYABLE_STATUSES.has(statusKey);
                      const isBusy = busyId === ex.id;

                      return (
                        <tr key={ex.id}>
                          <td className="px-5 py-3 font-mono text-xs text-slate-900 dark:text-slate-100">
                            {ex.executionCode}
                          </td>
                          <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                            {ex.currentStage}
                          </td>
                          <td className="px-5 py-3">
                            <StatusLabel status={ex.status} />
                          </td>
                          <td className="px-5 py-3 text-end font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                            {Number(ex.rowsExtracted).toLocaleString()}
                          </td>
                          <td className="px-5 py-3 text-end font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                            {Number(ex.rowsLoaded).toLocaleString()}
                          </td>
                          <td className="px-5 py-3 text-end font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                            {Number(ex.rowsRejected).toLocaleString()}
                          </td>
                          <td className="px-5 py-3 text-xs text-slate-500">{ex.triggerUser}</td>
                          <td className="px-5 py-3 text-end">
                            <div className="inline-flex items-center gap-1.5">
                              {canCancel && (
                                <Button
                                  size="sm"
                                  variant="danger"
                                  disabled={isBusy}
                                  onClick={() => void handleCancel(ex)}
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                  Cancel
                                </Button>
                              )}
                              {canRetry && (
                                <Button
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => void handleRetry(ex)}
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Retry
                                </Button>
                              )}
                              {!canCancel && !canRetry && (
                                <span className="text-xs text-slate-400">—</span>
                              )}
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
        </>
      )}
    </div>
  );
}
