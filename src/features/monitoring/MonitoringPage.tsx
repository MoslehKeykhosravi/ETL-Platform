import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Copy,
  Download,
  Pause,
  Play,
  Search,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_LOGS } from '../../shared/api/demo-seed';
import { DEMO_RUNTIME_NOTIFICATIONS } from '../../shared/api/demo-seed-enterprise';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type { RuntimeNotificationDTO } from '../../shared/types/enterprise';
import type { LogEntryDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { inputClass } from '../../shared/ui/FormPrimitives';
import { Panel, PanelHeader } from '../../shared/ui/Panel';
import { DatasetObservabilitySection } from './DatasetObservabilitySection';

const LEVEL_COLOR: Record<string, string> = {
  DEBUG: 'text-slate-500',
  INFO: 'text-sky-700 dark:text-sky-400',
  WARNING: 'text-amber-700 dark:text-amber-400',
  ERROR: 'text-red-700 dark:text-red-400',
  CRITICAL: 'text-red-800 dark:text-red-300 font-semibold',
};

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function MonitoringPage() {
  const { isLiveMode, locale, globalSearch, notify, t } = useApp();
  const [tab, setTab] = useState<'logs' | 'observability' | 'updates'>('logs');
  const [logs, setLogs] = useState<LogEntryDTO[]>(DEMO_LOGS);
  const [notifications, setNotifications] = useState<RuntimeNotificationDTO[]>(DEMO_RUNTIME_NOTIFICATIONS);
  const [level, setLevel] = useState('ALL');
  const [search, setSearch] = useState('');
  const [liveUpdates, setLiveUpdates] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  const loadLogs = async () => {
    if (!isLiveMode) {
      setLogs(DEMO_LOGS);
      setNotifications(DEMO_RUNTIME_NOTIFICATIONS);
      return;
    }
    try {
      const [lRes, nRes] = await Promise.all([
        apiRequest<{ logs: LogEntryDTO[] }>(`/logs?level=${level}`),
        apiRequest<{ notifications: RuntimeNotificationDTO[] }>('/runtime/notifications').catch(() => ({
          notifications: [],
        })),
      ]);
      setLogs(lRes.logs);
      setNotifications(nRes.notifications);
    } catch {
      setLogs([]);
    }
  };

  useEffect(() => {
    void loadLogs();
  }, [isLiveMode, level]);

  useEffect(() => {
    if (!liveUpdates || !isLiveMode) return;
    const timer = setInterval(() => void loadLogs(), 5000);
    return () => clearInterval(timer);
  }, [liveUpdates, isLiveMode, level]);

  useEffect(() => {
    if (autoScroll && liveUpdates) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, autoScroll, liveUpdates]);

  const filtered = useMemo(() => {
    const q = (search || globalSearch).trim().toLowerCase();
    return logs.filter((entry) => {
      if (level !== 'ALL' && entry.logLevel !== level) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.eventCode.toLowerCase().includes(q) ||
        (entry.serviceName ?? '').toLowerCase().includes(q)
      );
    });
  }, [logs, level, search, globalSearch]);

  const exportJson = () => {
    downloadFile('meridian-logs.json', JSON.stringify(filtered, null, 2), 'application/json');
    notify(`Exported ${filtered.length} log entries as JSON.`, 'success');
  };

  const exportCsv = () => {
    const header = 'timestamp,level,service,event_code,message';
    const lines = filtered.map((e) =>
      [e.timestamp, e.logLevel, e.serviceName ?? '', e.eventCode, `"${e.message.replace(/"/g, '""')}"`].join(','),
    );
    downloadFile('meridian-logs.csv', [header, ...lines].join('\n'), 'text/csv');
    notify(`Exported ${filtered.length} log entries as CSV.`, 'success');
  };

  const unreadUpdates = notifications.filter((n) => n.status === 'unread').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t.nav.monitoring}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Structured execution logs with live polling, search, JSON/CSV export, and runtime update alerts.
          </p>
        </div>

        {tab === 'logs' && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant={liveUpdates ? 'primary' : 'secondary'} onClick={() => setLiveUpdates((v) => !v)}>
              {liveUpdates ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {liveUpdates ? 'Pause Live' : 'Live Updates'}
            </Button>
            <Button size="sm" variant="secondary" onClick={exportJson}>
              <Download className="w-3.5 h-3.5" />
              JSON
            </Button>
            <Button size="sm" variant="secondary" onClick={exportCsv}>
              <Download className="w-3.5 h-3.5" />
              CSV
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setTab('logs')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'logs'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Structured Logs
          </button>
          <button
            type="button"
            onClick={() => setTab('observability')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'observability'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Dataset Observability
          </button>
          <button
            type="button"
            onClick={() => setTab('updates')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer inline-flex items-center gap-1.5 ${
              tab === 'updates'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            Runtime Updates ({unreadUpdates})
          </button>
        </div>

        {tab === 'logs' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Filter log text..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`${inputClass} ps-8 py-1.5 text-xs w-52`}
              />
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
                className="rounded border-slate-300 text-violet-700"
              />
              Auto-scroll
            </label>
          </div>
        )}
      </div>

      {tab === 'observability' ? (
        <DatasetObservabilitySection />
      ) : tab === 'updates' ? (
        <Panel>
          <PanelHeader
            title="Runtime Update Notifications"
            subtitle="Alerts raised when newer driver or DuckDB releases are found on PyPI."
          />
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {notifications.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">No runtime update notifications.</p>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className="px-5 py-3.5">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {n.packageName}{' '}
                    <span className="font-mono text-xs text-violet-700 dark:text-violet-400">
                      {n.installedVersion ?? 'not installed'} → {n.latestVersion}
                    </span>
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{n.releaseNotes}</p>
                </div>
              ))
            )}
          </div>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
            {['ALL', 'DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'].map((lv) => (
              <button
                key={lv}
                type="button"
                onClick={() => setLevel(lv)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  level === lv
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {lv}
              </button>
            ))}
          </div>

          <Panel title={`Structured JSON Log Stream (${filtered.length})`}>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filtered.length === 0 ? (
                <li className="px-5 py-10 text-center text-xs text-slate-500">
                  No structured log events matching filter.
                </li>
              ) : (
                filtered.map((entry) => {
                  const expanded = expandedId === entry.id;
                  return (
                    <li key={`${entry.serviceName}-${entry.id}`}>
                      <div className="flex items-start justify-between gap-2 px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <button
                          type="button"
                          onClick={() => setExpandedId(expanded ? null : entry.id)}
                          className="flex-1 text-start cursor-pointer min-w-0"
                        >
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                            <span className="font-mono text-slate-400 tabular-nums shrink-0">
                              {formatDateTime(entry.timestamp, locale)}
                            </span>
                            <span className={`font-mono font-semibold shrink-0 ${LEVEL_COLOR[entry.logLevel] ?? 'text-slate-600'}`}>
                              {entry.logLevel}
                            </span>
                            <span className="font-mono text-slate-600 dark:text-slate-300 shrink-0">
                              {entry.eventCode}
                            </span>
                            <span className="text-slate-400 shrink-0">{entry.serviceName}</span>
                          </div>
                          <p className="text-xs text-slate-800 dark:text-slate-200 mt-1">{entry.message}</p>
                        </button>
                        <button
                          type="button"
                          title="Copy JSON log"
                          onClick={() => {
                            navigator.clipboard?.writeText(JSON.stringify(entry, null, 2));
                            notify('Copied log entry JSON.', 'success');
                          }}
                          className="p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {expanded && (
                        <div className="px-5 pb-4" dir="ltr">
                          <pre className="text-[11px] font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3 overflow-x-auto text-slate-700 dark:text-slate-300">
                            {JSON.stringify(entry, null, 2)}
                          </pre>
                        </div>
                      )}
                    </li>
                  );
                })
              )}
            </ul>
            <div ref={listEndRef} />
          </Panel>
        </>
      )}
    </div>
  );
}
