import { useEffect, useState } from 'react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_LOGS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type { LogEntryDTO } from '../../shared/types/platform';
import { Panel } from '../../shared/ui/Panel';

const LEVEL_COLOR: Record<string, string> = {
  DEBUG: 'text-slate-500',
  INFO: 'text-sky-700 dark:text-sky-400',
  WARNING: 'text-amber-700 dark:text-amber-400',
  ERROR: 'text-red-700 dark:text-red-400',
  CRITICAL: 'text-red-800 dark:text-red-300 font-semibold',
};

export function MonitoringPage() {
  const { isLiveMode, locale, globalSearch, t } = useApp();
  const [logs, setLogs] = useState<LogEntryDTO[]>(DEMO_LOGS);
  const [level, setLevel] = useState('ALL');
  const [expandedId, setExpandedId] = useState<number | null>(null);

  useEffect(() => {
    if (!isLiveMode) {
      setLogs(DEMO_LOGS);
      return;
    }
    apiRequest<{ logs: LogEntryDTO[] }>(`/logs?level=${level}`)
      .then((res) => setLogs(res.logs))
      .catch(() => setLogs([]));
  }, [isLiveMode, level]);

  const filtered = logs.filter((entry) => {
    if (level !== 'ALL' && entry.logLevel !== level) return false;
    const q = globalSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      entry.message.toLowerCase().includes(q) ||
      entry.eventCode.toLowerCase().includes(q) ||
      (entry.serviceName ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t.nav.monitoring}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Structured JSON application and ETL execution logs persisted in PostgreSQL via a dedicated log pool.
        </p>
      </div>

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

      <Panel title="Structured JSON Log Stream">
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
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : entry.id)}
                    className="w-full text-start px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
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
      </Panel>
    </div>
  );
}
