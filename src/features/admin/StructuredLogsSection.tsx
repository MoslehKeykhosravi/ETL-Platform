import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Clock, Copy, Layers, Terminal } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_LOGS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime } from '../../shared/lib/format';
import { useTableState } from '../../shared/lib/use-table-state';
import type { LogEntryDTO, LogSource, LogStatsDTO } from '../../shared/types/platform';
import {
  ActionIconButton,
  RefreshIconButton,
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
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { LogLevelTag } from '../../shared/ui/EntityTags';
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { KpiCard } from '../../shared/ui/KpiCard';
import { SelectDropdown } from '../../shared/ui/SelectDropdown';
import {
  DynamicLogDeleteButton,
  SelectAllCheckbox,
  type DynamicDeleteSelectionState,
} from './DynamicLogDeleteButton';
import {
  LogDeleteConfirmDialog,
  type LogDeleteConfirmPayload,
  type LogDeleteMode,
} from './LogDeleteConfirmDialog';

interface DeleteResponse {
  ok: boolean;
  deletedCount: number;
  skippedRetentionCount: number;
  retentionDays: number;
}

const DEFAULT_LOG_STATS: LogStatsDTO = {
  total: 0,
  applicationCount: 0,
  executionCount: 0,
  withinRetentionCount: 0,
  eligibleDefaultCount: 0,
  retentionDays: 90,
  services: [],
  byLevel: {},
};

function entrySource(entry: LogEntryDTO): LogSource {
  if (entry.source === 'application_logs' || entry.source === 'execution_logs') return entry.source;
  return entry.serviceName === 'etl-engine' ? 'execution_logs' : 'application_logs';
}

function entryKey(entry: LogEntryDTO): string {
  return `${entrySource(entry)}:${entry.id}`;
}

export function StructuredLogsSection() {
  const { isLiveMode, locale, notify, can, activeTenantId, accessibleTenants } = useApp();
  const canReadLogs = can('logs:read');
  const canDeleteLogs = can('logs:delete');

  const [sourceFilter, setSourceFilter] = useState<'all' | LogSource>('all');
  const [serviceFilter, setServiceFilter] = useState<string>('all');
  const [levelFilter, setLevelFilter] = useState<string>('ALL');
  const [logs, setLogs] = useState<LogEntryDTO[]>(() => (isLiveMode ? [] : DEMO_LOGS));
  const [stats, setStats] = useState<LogStatsDTO>(DEFAULT_LOG_STATS);
  const [loading, setLoading] = useState<boolean>(isLiveMode && canReadLogs);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [submittingDelete, setSubmittingDelete] = useState(false);

  const [deleteDialog, setDeleteDialog] = useState<{
    open: boolean;
    mode: LogDeleteMode;
    target?: LogEntryDTO;
  }>({ open: false, mode: 'single' });

  const loadLogs = useCallback(async () => {
    if (!canReadLogs) {
      setLogs([]);
      setStats(DEFAULT_LOG_STATS);
      setLoading(false);
      return;
    }
    if (!isLiveMode) {
      setLogs(DEMO_LOGS);
      setStats({
        total: DEMO_LOGS.length,
        applicationCount: DEMO_LOGS.filter((l) => entrySource(l) === 'application_logs').length,
        executionCount: DEMO_LOGS.filter((l) => entrySource(l) === 'execution_logs').length,
        withinRetentionCount: DEMO_LOGS.length,
        eligibleDefaultCount: 0,
        retentionDays: 90,
        services: [...new Set(DEMO_LOGS.map((l) => l.serviceName || 'control-plane'))].sort(),
        byLevel: {},
      });
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const params = new URLSearchParams({ level: levelFilter });
      if (sourceFilter !== 'all') params.set('source', sourceFilter);
      if (serviceFilter !== 'all') params.set('serviceName', serviceFilter);
      if (typeof activeTenantId === 'number') params.set('tenantId', String(activeTenantId));

      const res = await apiRequest<{ logs: LogEntryDTO[]; stats?: LogStatsDTO }>(
        `/logs?${params.toString()}`,
      );
      setLogs(res.logs);
      if (res.stats) setStats(res.stats);
      setSelectedKeys((prev) => {
        const valid = new Set(res.logs.map(entryKey));
        const next = new Set<string>();
        for (const k of prev) {
          if (valid.has(k)) next.add(k);
        }
        return next;
      });
    } catch {
      setLogs([]);
      setStats(DEFAULT_LOG_STATS);
    } finally {
      setLoading(false);
    }
  }, [activeTenantId, canReadLogs, isLiveMode, levelFilter, serviceFilter, sourceFilter]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const logTable = useTableState<
    LogEntryDTO,
    'id' | 'timestamp' | 'source' | 'level' | 'service' | 'event' | 'message'
  >({
    rows: logs,
    searchText: (row) =>
      `${row.id} ${entrySource(row)} ${row.logLevel} ${row.serviceName ?? ''} ${row.eventCode} ${row.message}`,
    sortValue: (row, key) => {
      if (key === 'id') return row.id;
      if (key === 'timestamp') return row.timestamp;
      if (key === 'source') return entrySource(row);
      if (key === 'level') return row.logLevel;
      if (key === 'service') return row.serviceName ?? '';
      if (key === 'event') return row.eventCode;
      return row.message;
    },
    initialSort: 'timestamp',
    initialDir: 'desc',
  });

  if (!canReadLogs) return null;

  const eligibleFilteredKeys = logTable.filtered.map(entryKey);
  const selectedEntries = logTable.filtered.filter((entry) => selectedKeys.has(entryKey(entry)));
  const allEligibleSelected =
    eligibleFilteredKeys.length > 0 && selectedEntries.length === eligibleFilteredKeys.length;
  const someEligibleSelected = selectedEntries.length > 0 && !allEligibleSelected;
  const isClientFiltered = logTable.search.trim().length > 0;

  const toggleSelectKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allEligibleSelected) {
        for (const k of eligibleFilteredKeys) next.delete(k);
      } else {
        for (const k of eligibleFilteredKeys) next.add(k);
      }
      return next;
    });
  };

  const handleOpenDynamicDelete = (state: DynamicDeleteSelectionState) => {
    if (state === 'single' && selectedEntries[0]) {
      setDeleteDialog({ open: true, mode: 'single', target: selectedEntries[0] });
      return;
    }
    if (state === 'all') {
      setDeleteDialog({ open: true, mode: 'all_scoped' });
      return;
    }
    if (state === 'multiple') {
      setDeleteDialog({ open: true, mode: 'bulk' });
    }
  };

  const activeTenantLabel =
    typeof activeTenantId === 'number'
      ? (() => {
          const match = accessibleTenants.find((ten) => ten.id === activeTenantId);
          return match ? `Tenant: ${match.name}` : `Tenant #${activeTenantId}`;
        })()
      : 'All Tenants';

  const scopeParts = [
    activeTenantLabel,
    `Source: ${sourceFilter === 'all' ? 'All' : sourceFilter}`,
    ...(serviceFilter !== 'all' ? [`Service: ${serviceFilter}`] : []),
    ...(levelFilter !== 'ALL' ? [`Level: ${levelFilter}`] : []),
  ];
  const scopeSummary = scopeParts.join(' · ');

  const dialogStats =
    deleteDialog.mode === 'single' && deleteDialog.target
      ? {
          title: `Delete Log Entry #${deleteDialog.target.id}`,
          categoryLabel: entrySource(deleteDialog.target),
          scopeSummary: `${entrySource(deleteDialog.target)} · ${deleteDialog.target.serviceName ?? '—'} · ${deleteDialog.target.eventCode}`,
          affectedCount: 1,
          retentionCount: deleteDialog.target.withinRetention ? 1 : 0,
        }
      : deleteDialog.mode === 'bulk'
        ? {
            title: `Delete ${selectedEntries.length} Selected Log${selectedEntries.length === 1 ? '' : 's'}`,
            categoryLabel:
              sourceFilter === 'all' ? 'application_logs / execution_logs' : sourceFilter,
            scopeSummary: `${scopeSummary} · ${selectedEntries.length} selected`,
            affectedCount: selectedEntries.length,
            retentionCount: selectedEntries.filter((e) => e.withinRetention).length,
          }
        : isClientFiltered
          ? {
              title: 'Delete All Filtered Infrastructure Logs',
              categoryLabel:
                sourceFilter === 'all' ? 'application_logs + execution_logs' : sourceFilter,
              scopeSummary: `${scopeSummary} · Current search results (${selectedEntries.length})`,
              affectedCount: selectedEntries.length,
              retentionCount: selectedEntries.filter((e) => e.withinRetention).length,
            }
          : {
              title: 'Delete All Scoped Infrastructure Logs',
              categoryLabel:
                sourceFilter === 'all' ? 'application_logs + execution_logs' : sourceFilter,
              scopeSummary,
              affectedCount: stats.total,
              retentionCount: stats.withinRetentionCount,
            };

  const handleConfirmDelete = async (payload: LogDeleteConfirmPayload) => {
    if (!isLiveMode) {
      notify('Sign in as a platform administrator to delete persistent logs.', 'warning');
      setDeleteDialog({ open: false, mode: 'single' });
      return;
    }

    setSubmittingDelete(true);
    try {
      let res: DeleteResponse;
      if (deleteDialog.mode === 'single' && deleteDialog.target) {
        const src = entrySource(deleteDialog.target);
        const qs = new URLSearchParams({
          reason: payload.reason,
          overrideRetention: String(payload.overrideRetention),
        });
        res = await apiRequest<DeleteResponse>(
          `/logs/${src}/${deleteDialog.target.id}?${qs.toString()}`,
          {
            method: 'DELETE',
            body: JSON.stringify({
              reason: payload.reason,
              overrideRetention: payload.overrideRetention,
            }),
          },
        );
      } else if (deleteDialog.mode === 'bulk' || (deleteDialog.mode === 'all_scoped' && isClientFiltered)) {
        res = await apiRequest<DeleteResponse>('/logs/delete-bulk', {
          method: 'POST',
          body: JSON.stringify({
            items: selectedEntries.map((entry) => ({
              source: entrySource(entry),
              id: entry.id,
            })),
            reason: payload.reason,
            overrideRetention: payload.overrideRetention,
            tenantId: typeof activeTenantId === 'number' ? activeTenantId : undefined,
          }),
        });
      } else {
        res = await apiRequest<DeleteResponse>('/logs/delete-all', {
          method: 'POST',
          body: JSON.stringify({
            confirm: 'DELETE',
            source: sourceFilter,
            serviceName: serviceFilter !== 'all' ? serviceFilter : undefined,
            level: levelFilter !== 'ALL' ? levelFilter : undefined,
            tenantId: typeof activeTenantId === 'number' ? activeTenantId : null,
            beforeDate: payload.beforeDate,
            overrideRetention: payload.overrideRetention,
            reason: payload.reason,
          }),
        });
      }

      setDeleteDialog({ open: false, mode: 'single' });
      setSelectedKeys(new Set());
      await loadLogs();

      const skippedText =
        res.skippedRetentionCount > 0
          ? ` (${res.skippedRetentionCount} within retention skipped)`
          : '';
      notify(
        `Deleted ${res.deletedCount} log record${res.deletedCount === 1 ? '' : 's'}${skippedText}. Logged to Protected Deletion Trail.`,
        res.deletedCount > 0 ? 'success' : 'info',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete structured logs.', 'error');
    } finally {
      setSubmittingDelete(false);
    }
  };

  return (
    <div className="space-y-4 min-w-0 max-w-full">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          label="Total Service Logs"
          value={String(stats.total)}
          detail={activeTenantLabel}
          icon={Terminal}
          tone="violet"
        />
        <KpiCard
          label="Application Logs"
          value={String(stats.applicationCount)}
          detail="Control plane & API services"
          icon={Layers}
          tone="sky"
        />
        <KpiCard
          label="Execution Logs"
          value={String(stats.executionCount)}
          detail="ETL engine worker runs"
          icon={Activity}
          tone="green"
        />
        <KpiCard
          label="Within Retention"
          value={String(stats.withinRetentionCount)}
          detail={`${stats.retentionDays}-day safeguard window`}
          icon={Clock}
          tone="amber"
        />
      </div>

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Infrastructure & Service Logs"
            subtitle="Manage scoped application_logs and execution_logs with retention safeguards and protected audit logging."
            searchValue={logTable.search}
            onSearchChange={logTable.onSearchChange}
            searchPlaceholder="Search logs by ID, service, event, or message..."
            filters={
              <div className="flex flex-wrap items-center gap-2">
                <SelectDropdown
                  size="sm"
                  ariaLabel="Filter by log category"
                  value={sourceFilter}
                  onChange={(v) => {
                    setSourceFilter(v as 'all' | LogSource);
                    setSelectedKeys(new Set());
                  }}
                  options={[
                    { value: 'all', label: 'All Sources' },
                    { value: 'application_logs', label: 'Application Logs' },
                    { value: 'execution_logs', label: 'Execution Logs' },
                  ]}
                />
                <SelectDropdown
                  size="sm"
                  ariaLabel="Filter by service"
                  value={serviceFilter}
                  onChange={(v) => {
                    setServiceFilter(v);
                    setSelectedKeys(new Set());
                  }}
                  options={[
                    { value: 'all', label: 'All Services' },
                    ...stats.services.map((svc) => ({ value: svc, label: svc })),
                  ]}
                />
                <SelectDropdown
                  size="sm"
                  ariaLabel="Filter by severity level"
                  value={levelFilter}
                  onChange={(v) => {
                    setLevelFilter(v);
                    setSelectedKeys(new Set());
                  }}
                  options={[
                    { value: 'ALL', label: 'All Levels' },
                    { value: 'DEBUG', label: 'DEBUG' },
                    { value: 'INFO', label: 'INFO' },
                    { value: 'WARNING', label: 'WARNING' },
                    { value: 'ERROR', label: 'ERROR' },
                    { value: 'CRITICAL', label: 'CRITICAL' },
                  ]}
                />
              </div>
            }
            viewMode={viewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
            actions={
              <div className="flex items-center gap-2">
                {canDeleteLogs && (
                  <DynamicLogDeleteButton
                    selectedCount={selectedEntries.length}
                    eligibleCount={eligibleFilteredKeys.length}
                    loading={submittingDelete}
                    onClick={handleOpenDynamicDelete}
                  />
                )}
                <RefreshIconButton
                  label="Refresh infrastructure logs"
                  onClick={() => void loadLogs()}
                  spinning={loading}
                  disabled={loading}
                />
              </div>
            }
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
              exportLabel="Export displayed infrastructure logs"
              onExport={() => {
                downloadTableCsv(
                  'infrastructure-logs',
                  ['Source', 'ID', 'Timestamp', 'Level', 'Service', 'Event', 'Message'],
                  logTable.pageRows.map((entry) => [
                    entrySource(entry),
                    entry.id,
                    entry.timestamp,
                    entry.logLevel,
                    entry.serviceName ?? '',
                    entry.eventCode,
                    entry.message,
                  ]),
                );
                notify(`Exported ${logTable.pageRows.length} log entries.`, 'success');
              }}
            />
          ) : undefined
        }
      >
        {loading ? (
          <div className="px-6 py-10 text-center text-xs text-ink-muted">Loading infrastructure logs...</div>
        ) : logTable.filtered.length === 0 ? (
          <EmptyState
            title="No logs in this scope"
            description="Adjust the category, service, or level filters — or wait for new platform events."
            icon={Terminal}
          />
        ) : viewMode === 'grid' ? (
          <div className="p-4">
            <TableEntityGrid>
              {logTable.pageRows.map((entry) => {
                const key = entryKey(entry);
                const selected = selectedKeys.has(key);
                return (
                  <TableEntityGridCard
                    key={key}
                    selected={selected}
                    title={
                      <span className="inline-flex items-center gap-2">
                        {canDeleteLogs && (
                          <input
                            type="checkbox"
                            aria-label={`Select log ${key}`}
                            checked={selected}
                            onChange={() => toggleSelectKey(key)}
                            onClick={(e) => e.stopPropagation()}
                            className="rounded border-line text-violet-600 focus:ring-violet-500/40 cursor-pointer"
                          />
                        )}
                        <span className="truncate">{entry.eventCode}</span>
                      </span>
                    }
                    subtitle={`${entrySource(entry)} #${entry.id} · ${entry.serviceName || '—'}`}
                    status={<LogLevelTag level={entry.logLevel} />}
                    meta={
                      <div className="space-y-1">
                        <p className="text-ink-secondary line-clamp-2">{entry.message}</p>
                        <p className="text-[11px] font-mono text-ink-subtle tabular-nums">
                          {formatDateTime(entry.timestamp, locale)}
                        </p>
                      </div>
                    }
                    actions={
                      <ActionIconButton
                        label={`Copy JSON for log #${entry.id}`}
                        onClick={() => {
                          navigator.clipboard?.writeText(JSON.stringify(entry, null, 2));
                          notify('Copied log entry JSON.', 'success');
                        }}
                      >
                        <Copy className="w-3.5 h-3.5" strokeWidth={1.7} />
                      </ActionIconButton>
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
                {canDeleteLogs && (
                  <TableHeaderCell className="w-[44px]">
                    <SelectAllCheckbox
                      ariaLabel="Select all logs"
                      checked={allEligibleSelected}
                      indeterminate={someEligibleSelected}
                      disabled={eligibleFilteredKeys.length === 0}
                      onChange={toggleSelectAll}
                    />
                  </TableHeaderCell>
                )}
                <TableHeaderCell className="w-[72px]" sortDir={logTable.sortKey === 'id' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('id')}>ID</TableHeaderCell>
                <TableHeaderCell sortDir={logTable.sortKey === 'source' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('source')}>Source</TableHeaderCell>
                <TableHeaderCell sortDir={logTable.sortKey === 'timestamp' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('timestamp')}>Time</TableHeaderCell>
                <TableHeaderCell sortDir={logTable.sortKey === 'level' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('level')}>Level</TableHeaderCell>
                <TableHeaderCell sortDir={logTable.sortKey === 'service' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('service')}>Service</TableHeaderCell>
                <TableHeaderCell sortDir={logTable.sortKey === 'event' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('event')}>Event</TableHeaderCell>
                <TableHeaderCell sortDir={logTable.sortKey === 'message' ? logTable.sortDir : null} onSort={() => logTable.toggleSort('message')}>Message</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {logTable.pageRows.length === 0 ? (
                <TableState colSpan={canDeleteLogs ? 8 : 7}>No logs match this search.</TableState>
              ) : (
                logTable.pageRows.map((entry) => {
                  const key = entryKey(entry);
                  const selected = selectedKeys.has(key);
                  return (
                    <TableRow key={key} selected={selected}>
                      {canDeleteLogs && (
                        <TableCell className="w-[44px]">
                          <input
                            type="checkbox"
                            aria-label={`Select log ${key}`}
                            checked={selected}
                            onChange={() => toggleSelectKey(key)}
                            className="rounded border-line text-violet-600 focus:ring-violet-500/40 cursor-pointer"
                          />
                        </TableCell>
                      )}
                      <TableIdCell id={entry.id} />
                      <TableCell mono className="text-[11px] text-ink-muted whitespace-nowrap">
                        {entrySource(entry)}
                      </TableCell>
                      <TableCell mono className="text-ink-muted whitespace-nowrap">
                        {formatDateTime(entry.timestamp, locale)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <LogLevelTag level={entry.logLevel} />
                      </TableCell>
                      <TableCell className="text-xs text-ink-muted whitespace-nowrap max-w-[140px] truncate">
                        {entry.serviceName || '—'}
                      </TableCell>
                      <TableCell mono className="text-xs text-ink whitespace-nowrap max-w-[180px] truncate">
                        <span title={entry.eventCode}>{entry.eventCode}</span>
                      </TableCell>
                      <TableCell className="text-xs text-ink-secondary max-w-[280px] truncate">
                        <span title={entry.message}>{entry.message}</span>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        )}
      </TableContainer>

      <LogDeleteConfirmDialog
        open={deleteDialog.open}
        mode={deleteDialog.mode}
        title={dialogStats.title}
        categoryLabel={dialogStats.categoryLabel}
        scopeSummary={dialogStats.scopeSummary}
        affectedCount={dialogStats.affectedCount}
        retentionCount={dialogStats.retentionCount}
        retentionDays={stats.retentionDays}
        allowBeforeDateFilter={deleteDialog.mode === 'all_scoped' && !isClientFiltered}
        submitting={submittingDelete}
        onClose={() => setDeleteDialog({ open: false, mode: 'single' })}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
