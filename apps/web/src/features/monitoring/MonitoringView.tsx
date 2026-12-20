'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import type { LogEntryDto, WorkerDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { SELECT_CLASS } from '@/shared/ui/formStyles';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function MonitoringView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [logs, setLogs] = useState<LogEntryDto[]>([]);
  const [workers, setWorkers] = useState<WorkerDto[]>([]);
  const [level, setLevel] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const qs = level ? `?level=${encodeURIComponent(level)}` : '';
      const [lRes, wRes] = await Promise.all([
        apiRequest<{ logs: LogEntryDto[] }>(`/logs${qs}`),
        apiRequest<{ workers: WorkerDto[] }>('/workers'),
      ]);
      setLogs(lRes.logs);
      setWorkers(wRes.workers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load monitoring data.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, level]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Monitoring & Logs"
        description="Structured PostgreSQL application logs and active Python worker heartbeats via /api/v1/logs and /api/v1/workers."
        actions={
          firebaseUser ? (
            <>
              <select
                value={level}
                onChange={(e) => setLevel(e.target.value)}
                aria-label="Filter log level"
                className={`${SELECT_CLASS} w-36`}
              >
                <option value="">All levels</option>
                <option value="INFO">INFO</option>
                <option value="WARNING">WARNING</option>
                <option value="ERROR">ERROR</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
              <Button onClick={() => void load()} disabled={loading}>
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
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

          <Panel title={`Registered Workers (${workers.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Worker ID</th>
                    <th className="px-5 py-3 text-start">Host / Queue</th>
                    <th className="px-5 py-3 text-end">Active Jobs</th>
                    <th className="px-5 py-3 text-end">CPU</th>
                    <th className="px-5 py-3 text-start">Last Heartbeat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {workers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-6 text-center text-xs text-slate-500">
                        No worker heartbeats recorded.
                      </td>
                    </tr>
                  ) : (
                    workers.map((w) => (
                      <tr key={w.workerId}>
                        <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {w.workerId}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {w.hostname} / {w.queue}
                        </td>
                        <td className="px-5 py-3 text-end font-mono text-xs tabular-nums">
                          {w.activeJobs}
                        </td>
                        <td className="px-5 py-3 text-end font-mono text-xs tabular-nums">
                          {w.cpuPercent.toFixed(1)}%
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-500">
                          {new Date(w.lastHeartbeatAt).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title={`Application Logs (${logs.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Time</th>
                    <th className="px-5 py-3 text-start">Level</th>
                    <th className="px-5 py-3 text-start">Module</th>
                    <th className="px-5 py-3 text-start">Event</th>
                    <th className="px-5 py-3 text-start">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {logs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading logs…' : 'No application logs found.'}
                      </td>
                    </tr>
                  ) : (
                    logs.map((entry) => (
                      <tr key={entry.id}>
                        <td className="px-5 py-3 font-mono text-xs text-slate-500">
                          {new Date(entry.timestamp).toLocaleString()}
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={entry.logLevel} />
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {entry.moduleName}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {entry.eventCode}
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-700 dark:text-slate-300">
                          {entry.message}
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
