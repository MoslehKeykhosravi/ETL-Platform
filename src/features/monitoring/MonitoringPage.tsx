import { useEffect, useMemo, useState } from 'react';
import { Activity, Copy, Pause, Play } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_LOGS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime } from '../../shared/lib/format';
import { useTableState } from '../../shared/lib/use-table-state';
import type { LogEntryDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import {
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
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { DatasetObservabilitySection } from './DatasetObservabilitySection';

const LEVEL_COLOR: Record<string, string> = {
  DEBUG: 'text-slate-500',
  INFO: 'text-sky-700 dark:text-sky-400',
  WARNING: 'text-amber-700 dark:text-amber-400',
  ERROR: 'text-red-700 dark:text-red-400',
  CRITICAL: 'text-red-800 dark:text-red-300 font-semibold',
};

export function MonitoringPage() {
  const { isLiveMode, locale, globalSearch, notify, t, can } = useApp();
  const canReadLogs = can('logs:read');
  const canReadAudit = can('audit:read');
  const [tab, setTab] = useState<'logs' | 'observability'>(canReadLogs ? 'logs' : 'observability');
  const [logs, setLogs] = useState<LogEntryDTO[]>(() => (isLiveMode ? [] : DEMO_LOGS));
  const [loading, setLoading] = useState<boolean>(isLiveMode);
  const [level, setLevel] = useState('ALL');
  const [liveUpdates, setLiveUpdates] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const loadLogs = async (showSpinner = false) => {
    if (!isLiveMode) {
      setLogs(DEMO_LOGS);
      setLoading(false);
      return;
    }
    if (showSpinner) setLoading(true);
    try {
      const lRes = canReadLogs
        ? await apiRequest<{ logs: LogEntryDTO[] }>(`/logs?level=${level}`)
        : { logs: [] as LogEntryDTO[] };
      setLogs(lRes.logs);
    } catch {
      setLogs([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLogs(true);
  }, [canReadLogs, isLiveMode, level]);

  useEffect(() => {
    if (!liveUpdates || !isLiveMode) return;
    const timer = setInterval(() => void loadLogs(), 5000);
    return () => clearInterval(timer);
  }, [liveUpdates, isLiveMode, level]);

  const levelFiltered = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    return logs.filter((entry) => {
      if (level !== 'ALL' && entry.logLevel !== level) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.eventCode.toLowerCase().includes(q) ||
        (entry.serviceName ?? '').toLowerCase().includes(q)
      );
    });
  }, [logs, level, globalSearch]);

  const logTable = useTableState({
    rows: levelFiltered,
    searchText: (row) => `${row.id} ${row.logLevel} ${row.serviceName ?? ''} ${row.eventCode} ${row.message}`,
    sortValue: (row, key) => {
      if (key === 'id') return row.id;
      if (key === 'time') return row.timestamp;
      if (key === 'level') return row.logLevel;
      if (key === 'service') return row.serviceName ?? '';
      if (key === 'event') return row.eventCode;
      return row.message;
    },
    initialSort: 'time',
    initialDir: 'desc',
  });

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow="OBSERVABILITY"
        title={t.nav.monitoring}
        description="Structured execution logs and dataset observability."
        countLabel={visibleCountLabel([{ count: logTable.filtered.length, singular: 'log entry', plural: 'log entries' }])}
        icon={Activity}
        actions={
          tab === 'logs' ? (
            <Button
              size="sm"
              variant={liveUpdates ? 'primary' : 'secondary'}
              className={liveUpdates ? '' : 'bg-white/10 hover:bg-white/18 text-white border border-white/15'}
              onClick={() => setLiveUpdates((v) => !v)}
            >
              {liveUpdates ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {liveUpdates ? 'Pause Live' : 'Live Updates'}
            </Button>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          ariaLabel="Monitoring sections"
          value={tab}
          onChange={(val) => setTab(val as 'logs' | 'observability')}
          options={[
            ...(canReadLogs ? [{ id: 'logs' as const, label: 'Structured Logs' }] : []),
            ...(canReadAudit ? [{ id: 'observability' as const, label: 'Dataset Observability' }] : []),
          ]}
        />
      </div>

      {tab === 'observability' && canReadAudit ? (
        <DatasetObservabilitySection />
      ) : canReadLogs ? (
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

          <TableContainer
            toolbar={
              <TableToolbar
                className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                title="Structured JSON Log Stream"
                subtitle="Execution and application logs for this workspace."
                searchValue={logTable.search}
                onSearchChange={logTable.onSearchChange}
                searchPlaceholder="Search logs..."
              />
            }
            footer={
              logTable.filtered.length > 0 ? (
                <TablePagination
                  page={logTable.page}
                  pageSize={logTable.pageSize}
                  totalItems={logTable.filtered.length}
                  onPageChange={logTable.setPage}
                  onPageSizeChange={logTable.setPageSize}
                  exportLabel="Export displayed logs"
                  onExport={() => {
                    downloadTableCsv(
                      'meridian-logs',
                      ['ID', 'Timestamp', 'Level', 'Service', 'Event', 'Message'],
                      logTable.pageRows.map((e) => [e.id, e.timestamp, e.logLevel, e.serviceName ?? '', e.eventCode, e.message]),
                    );
                    notify(`Exported ${logTable.pageRows.length} log entries as CSV.`, 'success');
                  }}
                />
              ) : undefined
            }
          >
            {loading ? (
              <p className="px-5 py-10 text-center text-xs text-ink-muted">Loading structured logs...</p>
            ) : logTable.filtered.length === 0 ? (
              <EmptyState
                title="No structured log events"
                description="Execution and application logs will appear here once pipelines run."
                icon={Activity}
              />
            ) : (
              <Table>
                <TableHead>
                  <tr>
                    <TableHeaderCell className="w-[76px]" sortDir={logTable.sortKey === 'id' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('id')}>ID</TableHeaderCell>
                    <TableHeaderCell sortDir={logTable.sortKey === 'time' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('time')}>Time</TableHeaderCell>
                    <TableHeaderCell sortDir={logTable.sortKey === 'level' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('level')}>Level</TableHeaderCell>
                    <TableHeaderCell sortDir={logTable.sortKey === 'service' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('service')}>Service</TableHeaderCell>
                    <TableHeaderCell sortDir={logTable.sortKey === 'event' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('event')}>Event</TableHeaderCell>
                    <TableHeaderCell sortDir={logTable.sortKey === 'message' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('message')}>Message</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {logTable.pageRows.map((entry) => {
                    const expanded = expandedId === entry.id;
                    return (
                      <TableRow key={`${entry.serviceName}-${entry.id}`}>
                        <TableIdCell id={entry.id} />
                        <TableCell mono className="text-ink-muted whitespace-nowrap">{formatDateTime(entry.timestamp, locale)}</TableCell>
                        <TableCell className={`font-mono font-semibold whitespace-nowrap ${LEVEL_COLOR[entry.logLevel] ?? 'text-slate-600'}`}>{entry.logLevel}</TableCell>
                        <TableCell className="text-xs text-ink-muted whitespace-nowrap">{entry.serviceName}</TableCell>
                        <TableCell mono className="text-ink whitespace-nowrap">{entry.eventCode}</TableCell>
                        <TableCell className="max-w-[420px]">
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setExpandedId(expanded ? null : entry.id)}
                              className="text-start text-xs text-ink cursor-pointer min-w-0"
                            >
                              <p className="truncate" title={entry.message}>{entry.message}</p>
                              {expanded && (
                                <pre className="mt-2 text-[11px] font-mono bg-surface-muted border border-line rounded-lg p-3 overflow-x-auto text-ink-secondary" dir="ltr">
                                  {JSON.stringify(entry, null, 2)}
                                </pre>
                              )}
                            </button>
                            <button
                              type="button"
                              title="Copy JSON log"
                              onClick={() => {
                                navigator.clipboard?.writeText(JSON.stringify(entry, null, 2));
                                notify('Copied log entry JSON.', 'success');
                              }}
                              className="p-1.5 rounded text-ink-muted hover:text-ink cursor-pointer shrink-0"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </TableContainer>
        </>
      ) : null}
    </div>
  );
}
