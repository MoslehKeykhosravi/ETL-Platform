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
  TableEntityGrid,
  TableEntityGridCard,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TablePagination,
  TableRow,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { LogLevelTag } from '../../shared/ui/EntityTags';
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { useTableFilters } from '../../shared/ui/TableFilter';
import { DatasetObservabilitySection } from './DatasetObservabilitySection';

export function MonitoringPage() {
  const { isLiveMode, locale, globalSearch, notify, t, can } = useApp();
  const canReadLogs = can('logs:read');
  const canReadAudit = can('audit:read');
  const [tab, setTab] = useState<'logs' | 'observability'>(canReadLogs ? 'logs' : 'observability');
  const [logs, setLogs] = useState<LogEntryDTO[]>(() => (isLiveMode ? [] : DEMO_LOGS));
  const [loading, setLoading] = useState<boolean>(isLiveMode);
  const [liveUpdates, setLiveUpdates] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');

  const loadLogs = async (showSpinner = false) => {
    if (!isLiveMode) {
      setLogs(DEMO_LOGS);
      setLoading(false);
      return;
    }
    if (showSpinner) setLoading(true);
    try {
      const lRes = canReadLogs
        ? await apiRequest<{ logs: LogEntryDTO[] }>('/logs?level=ALL')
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
  }, [canReadLogs, isLiveMode]);

  useEffect(() => {
    if (!liveUpdates || !isLiveMode) return;
    const timer = setInterval(() => void loadLogs(), 5000);
    return () => clearInterval(timer);
  }, [liveUpdates, isLiveMode]);

  const searchedLogs = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (entry) =>
        entry.message.toLowerCase().includes(q) ||
        entry.eventCode.toLowerCase().includes(q) ||
        entry.logLevel.toLowerCase().includes(q) ||
        (entry.serviceName ?? '').toLowerCase().includes(q),
    );
  }, [logs, globalSearch]);

  const logFilterDefs = useMemo(
    () => [
      { id: 'level', label: 'Level', type: 'select' as const, accessor: (row: LogEntryDTO) => row.logLevel },
      { id: 'service', label: 'Service', accessor: (row: LogEntryDTO) => row.serviceName ?? '' },
      { id: 'event', label: 'Event', accessor: (row: LogEntryDTO) => row.eventCode },
      { id: 'message', label: 'Message', type: 'text' as const, accessor: (row: LogEntryDTO) => row.message },
      { id: 'time', label: 'Time', type: 'date' as const, accessor: (row: LogEntryDTO) => row.timestamp },
    ],
    [],
  );

  const logFilters = useTableFilters(searchedLogs, logFilterDefs);

  const logTable = useTableState({
    rows: logFilters.filteredRows,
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
        <TableContainer
          toolbar={
            <TableToolbar
              className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
              title="Structured Log Stream"
              subtitle="All execution and application logs unified in one filterable table."
              searchValue={logTable.search}
              onSearchChange={logTable.onSearchChange}
              searchPlaceholder="Search logs..."
              viewMode={viewMode === 'grid' ? 'grid' : 'list'}
              onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
              tableFilter={{
                columns: logFilters.columns,
                rules: logFilters.rules,
                onChange: (next) => {
                  logFilters.setRules(next);
                  logTable.setPage(1);
                },
              }}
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
              description={
                logFilters.activeCount > 0
                  ? 'No log entries match the active filters. Clear filters to view all logs.'
                  : 'Execution and application logs will appear here once pipelines run.'
              }
              icon={Activity}
            />
          ) : viewMode === 'grid' ? (
            <div className="p-4">
              <TableEntityGrid>
                {logTable.pageRows.map((entry) => {
                  const rowKey = `${entry.source ?? entry.serviceName ?? 'log'}-${entry.id}`;
                  const expanded = expandedId === rowKey;
                  return (
                    <TableEntityGridCard
                      key={rowKey}
                      title={entry.eventCode}
                      subtitle={`#${entry.id} · ${entry.serviceName || '—'} · ${formatDateTime(entry.timestamp, locale)}`}
                      status={<LogLevelTag level={entry.logLevel} />}
                      selected={expanded}
                      onClick={() => setExpandedId(expanded ? null : rowKey)}
                      meta={
                        <div className="space-y-2">
                          <p className={`text-ink-secondary ${expanded ? 'whitespace-pre-wrap break-words' : 'line-clamp-3'}`} title={entry.message}>
                            {entry.message}
                          </p>
                          {expanded && (
                            <pre className="text-start text-[10.5px] font-mono bg-surface-muted border border-line rounded-lg p-2.5 overflow-x-auto text-ink-secondary" dir="ltr">
                              {JSON.stringify(entry, null, 2)}
                            </pre>
                          )}
                        </div>
                      }
                      actions={
                        <button
                          type="button"
                          title="Copy JSON log"
                          aria-label="Copy JSON log"
                          onClick={() => {
                            navigator.clipboard?.writeText(JSON.stringify(entry, null, 2));
                            notify('Copied log entry JSON.', 'success');
                          }}
                          className="p-1.5 rounded text-ink-muted hover:text-ink cursor-pointer shrink-0"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      }
                    />
                  );
                })}
              </TableEntityGrid>
            </div>
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell className="w-[72px]" sortDir={logTable.sortKey === 'id' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('id')}>ID</TableHeaderCell>
                  <TableHeaderCell className="w-[164px]" sortDir={logTable.sortKey === 'time' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('time')}>Time</TableHeaderCell>
                  <TableHeaderCell className="w-[126px]" sortDir={logTable.sortKey === 'level' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('level')}>Level</TableHeaderCell>
                  <TableHeaderCell className="w-[148px]" sortDir={logTable.sortKey === 'service' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('service')}>Service</TableHeaderCell>
                  <TableHeaderCell className="w-[190px]" sortDir={logTable.sortKey === 'event' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('event')}>Event</TableHeaderCell>
                  <TableHeaderCell sortDir={logTable.sortKey === 'message' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('message')}>Message</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {logTable.pageRows.map((entry) => {
                  const rowKey = `${entry.source ?? entry.serviceName ?? 'log'}-${entry.id}`;
                  const expanded = expandedId === rowKey;
                  return (
                    <TableRow key={rowKey}>
                      <TableIdCell id={entry.id} />
                      <TableCell mono className="text-ink-muted whitespace-nowrap">{formatDateTime(entry.timestamp, locale)}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <LogLevelTag level={entry.logLevel} />
                      </TableCell>
                      <TableCell className="text-xs text-ink-muted whitespace-nowrap max-w-[160px] truncate">
                        <span title={entry.serviceName ?? ''}>{entry.serviceName || '—'}</span>
                      </TableCell>
                      <TableCell mono className="text-xs text-ink whitespace-nowrap max-w-[200px] truncate">
                        <span title={entry.eventCode}>{entry.eventCode}</span>
                      </TableCell>
                      <TableCell className="max-w-[440px]">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setExpandedId(expanded ? null : rowKey)}
                            className="text-center text-xs text-ink cursor-pointer min-w-0 flex-1"
                          >
                            <p className={expanded ? 'whitespace-pre-wrap break-words' : 'truncate'} title={entry.message}>
                              {entry.message}
                            </p>
                            {expanded && (
                              <pre className="mt-2 text-start text-[11px] font-mono bg-surface-muted border border-line rounded-lg p-3 overflow-x-auto text-ink-secondary" dir="ltr">
                                {JSON.stringify(entry, null, 2)}
                              </pre>
                            )}
                          </button>
                          <button
                            type="button"
                            title="Copy JSON log"
                            aria-label="Copy JSON log"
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
      ) : null}
    </div>
  );
}
