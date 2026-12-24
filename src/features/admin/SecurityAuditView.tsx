import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Clock,
  LockKeyhole,
  ShieldCheck,
  ShieldEllipsis,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_AUDIT } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime } from '../../shared/lib/format';
import { useTableState } from '../../shared/lib/use-table-state';
import type {
  AuditLogDTO,
  AuditLogStatsDTO,
  ProtectedAuditEventDTO,
} from '../../shared/types/platform';
import {
  RefreshIconButton,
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
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { UserTag } from '../../shared/ui/EntityTags';
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { KpiCard } from '../../shared/ui/KpiCard';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { useTableFilters } from '../../shared/ui/TableFilter';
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
  skippedProtectedCount: number;
  skippedRetentionCount: number;
  retentionDays: number;
  protectedAuditEventId: number | null;
}

const DEFAULT_STATS: AuditLogStatsDTO = {
  total: 0,
  protectedCount: 0,
  withinRetentionCount: 0,
  eligibleDefaultCount: 0,
  eligibleWithOverrideCount: 0,
  retentionDays: 90,
};

export function SecurityAuditView() {
  const { isLiveMode, locale, t, notify, can, activeTenantId, accessibleTenants } = useApp();
  const canDeleteAudit = can('audit:delete');

  const [tab, setTab] = useState<'events' | 'protected'>('events');
  const [events, setEvents] = useState<AuditLogDTO[]>(() => (isLiveMode ? [] : DEMO_AUDIT));
  const [stats, setStats] = useState<AuditLogStatsDTO>(DEFAULT_STATS);
  const [protectedTrail, setProtectedTrail] = useState<ProtectedAuditEventDTO[]>([]);
  const [loading, setLoading] = useState<boolean>(isLiveMode);
  const [loadingTrail, setLoadingTrail] = useState<boolean>(isLiveMode);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [submittingDelete, setSubmittingDelete] = useState(false);

  const [deleteDialog, setDeleteDialog] = useState<{
    open: boolean;
    mode: LogDeleteMode;
    targetId?: number;
    targetSummary?: string;
    targetWithinRetention?: boolean;
  }>({ open: false, mode: 'single' });

  const tenantQuery = useMemo(
    () => (typeof activeTenantId === 'number' ? `?tenantId=${encodeURIComponent(String(activeTenantId))}` : ''),
    [activeTenantId],
  );

  const activeTenantLabel = useMemo(() => {
    if (typeof activeTenantId !== 'number') return 'All Tenants (Global Scope)';
    const match = accessibleTenants.find((ten) => ten.id === activeTenantId);
    return match ? `Tenant: ${match.name} (${match.code})` : `Tenant #${activeTenantId}`;
  }, [activeTenantId, accessibleTenants]);

  const loadEvents = useCallback(async () => {
    if (!isLiveMode) {
      setEvents(DEMO_AUDIT);
      setStats({
        total: DEMO_AUDIT.length,
        protectedCount: 0,
        withinRetentionCount: DEMO_AUDIT.length,
        eligibleDefaultCount: 0,
        eligibleWithOverrideCount: DEMO_AUDIT.length,
        retentionDays: 90,
      });
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ events: AuditLogDTO[]; stats?: AuditLogStatsDTO }>(
        `/audit${tenantQuery}`,
      );
      setEvents(res.events);
      if (res.stats) setStats(res.stats);
      setSelectedIds((prev) => {
        const valid = new Set(res.events.filter((e) => !e.isProtected).map((e) => e.id));
        const next = new Set<number>();
        for (const id of prev) {
          if (valid.has(id)) next.add(id);
        }
        return next;
      });
    } catch {
      setEvents([]);
      setStats(DEFAULT_STATS);
    } finally {
      setLoading(false);
    }
  }, [isLiveMode, tenantQuery]);

  const loadProtectedTrail = useCallback(async () => {
    if (!isLiveMode) {
      setProtectedTrail([]);
      setLoadingTrail(false);
      return;
    }
    setLoadingTrail(true);
    try {
      const res = await apiRequest<{ events: ProtectedAuditEventDTO[] }>(
        `/protected-audit${tenantQuery}`,
      );
      setProtectedTrail(res.events);
    } catch {
      setProtectedTrail([]);
    } finally {
      setLoadingTrail(false);
    }
  }, [isLiveMode, tenantQuery]);

  useEffect(() => {
    void loadEvents();
    void loadProtectedTrail();
  }, [loadEvents, loadProtectedTrail]);

  const auditFilterDefs = useMemo(
    () => [
      { id: 'actor', label: 'Actor', accessor: (evt: AuditLogDTO) => evt.actorEmail },
      { id: 'action', label: 'Action', accessor: (evt: AuditLogDTO) => evt.action },
      { id: 'resource', label: 'Resource', accessor: (evt: AuditLogDTO) => `${evt.resourceType}:${evt.resourceId}` },
      { id: 'timestamp', label: 'Timestamp', type: 'date' as const, accessor: (evt: AuditLogDTO) => evt.timestamp },
    ],
    [],
  );
  const auditFilters = useTableFilters(events, auditFilterDefs);

  const auditTable = useTableState<
    AuditLogDTO,
    'id' | 'timestamp' | 'actor' | 'action' | 'resource' | 'summary'
  >({
    rows: auditFilters.filteredRows,
    searchText: (evt) =>
      `${evt.id} ${evt.timestamp} ${evt.actorEmail} ${evt.action} ${evt.resourceType} ${evt.resourceId} ${evt.summary}`,
    sortValue: (evt, key) => {
      if (key === 'id') return evt.id;
      if (key === 'timestamp') return evt.timestamp;
      if (key === 'actor') return evt.actorEmail;
      if (key === 'action') return evt.action;
      if (key === 'resource') return `${evt.resourceType}:${evt.resourceId}`;
      return evt.summary;
    },
    initialSort: 'timestamp',
    initialDir: 'desc',
  });

  const trailTable = useTableState<
    ProtectedAuditEventDTO,
    'id' | 'timestamp' | 'actor' | 'action' | 'category' | 'affected' | 'reason'
  >({
    rows: protectedTrail,
    searchText: (evt) =>
      `${evt.id} ${evt.actorEmail} ${evt.actorRole} ${evt.action} ${evt.logCategory} ${evt.scopeType} ${evt.serviceName ?? ''} ${evt.reason}`,
    sortValue: (evt, key) => {
      if (key === 'id') return evt.id;
      if (key === 'timestamp') return evt.timestamp;
      if (key === 'actor') return evt.actorEmail;
      if (key === 'action') return evt.action;
      if (key === 'category') return evt.logCategory;
      if (key === 'affected') return evt.affectedCount;
      return evt.reason;
    },
    initialSort: 'timestamp',
    initialDir: 'desc',
  });

  const eligibleFilteredIds = useMemo(
    () => auditTable.filtered.filter((e) => !e.isProtected).map((e) => e.id),
    [auditTable.filtered],
  );
  const selectedEvents = useMemo(
    () => auditTable.filtered.filter((e) => !e.isProtected && selectedIds.has(e.id)),
    [auditTable.filtered, selectedIds],
  );
  const selectedIdList = useMemo(() => selectedEvents.map((e) => e.id), [selectedEvents]);
  const allEligibleSelected =
    eligibleFilteredIds.length > 0 && selectedEvents.length === eligibleFilteredIds.length;
  const someEligibleSelected = selectedEvents.length > 0 && !allEligibleSelected;
  const isClientFiltered = auditTable.search.trim().length > 0 || auditFilters.rules.length > 0;

  const toggleSelectRow = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allEligibleSelected) {
        for (const id of eligibleFilteredIds) next.delete(id);
      } else {
        for (const id of eligibleFilteredIds) next.add(id);
      }
      return next;
    });
  };

  const handleOpenDynamicDelete = (state: DynamicDeleteSelectionState) => {
    if (state === 'single' && selectedEvents[0]) {
      const evt = selectedEvents[0];
      setDeleteDialog({
        open: true,
        mode: 'single',
        targetId: evt.id,
        targetSummary: `#${evt.id} · ${evt.action} (${evt.resourceType}:${evt.resourceId})`,
        targetWithinRetention: evt.withinRetention,
      });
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

  const selectedRetentionCount = useMemo(
    () => selectedEvents.filter((e) => e.withinRetention).length,
    [selectedEvents],
  );

  const dialogStats = useMemo(() => {
    if (deleteDialog.mode === 'single') {
      return {
        title: `Delete Audit Log #${deleteDialog.targetId ?? ''}`,
        scopeSummary: deleteDialog.targetSummary ?? `Single event #${deleteDialog.targetId ?? ''}`,
        affectedCount: 1,
        protectedPreservedCount: 0,
        retentionCount: deleteDialog.targetWithinRetention ? 1 : 0,
      };
    }
    if (deleteDialog.mode === 'bulk') {
      return {
        title: `Delete ${selectedEvents.length} Selected Audit Log${selectedEvents.length === 1 ? '' : 's'}`,
        scopeSummary: `${activeTenantLabel} · ${selectedEvents.length} selected record${selectedEvents.length === 1 ? '' : 's'}`,
        affectedCount: selectedEvents.length,
        protectedPreservedCount: 0,
        retentionCount: selectedRetentionCount,
      };
    }
    if (isClientFiltered) {
      return {
        title: 'Delete All Filtered Audit Logs',
        scopeSummary: `${activeTenantLabel} · Current search/filter results (${selectedEvents.length} eligible)`,
        affectedCount: selectedEvents.length,
        protectedPreservedCount: auditTable.filtered.length - eligibleFilteredIds.length,
        retentionCount: selectedRetentionCount,
      };
    }
    return {
      title: 'Delete All Scoped Audit Logs',
      scopeSummary: activeTenantLabel,
      affectedCount: stats.eligibleWithOverrideCount,
      protectedPreservedCount: stats.protectedCount,
      retentionCount: stats.withinRetentionCount,
    };
  }, [
    activeTenantLabel,
    auditTable.filtered.length,
    deleteDialog,
    eligibleFilteredIds.length,
    isClientFiltered,
    selectedEvents.length,
    selectedRetentionCount,
    stats,
  ]);

  const handleConfirmDelete = async (payload: LogDeleteConfirmPayload) => {
    if (!isLiveMode) {
      notify('Sign in as a platform administrator to delete persistent audit logs.', 'warning');
      setDeleteDialog((d) => ({ ...d, open: false }));
      return;
    }

    setSubmittingDelete(true);
    try {
      let res: DeleteResponse;
      if (deleteDialog.mode === 'single' && deleteDialog.targetId) {
        const qs = new URLSearchParams({
          reason: payload.reason,
          overrideRetention: String(payload.overrideRetention),
        });
        res = await apiRequest<DeleteResponse>(
          `/audit/${deleteDialog.targetId}?${qs.toString()}`,
          {
            method: 'DELETE',
            body: JSON.stringify({
              reason: payload.reason,
              overrideRetention: payload.overrideRetention,
            }),
          },
        );
      } else if (deleteDialog.mode === 'bulk' || (deleteDialog.mode === 'all_scoped' && isClientFiltered)) {
        res = await apiRequest<DeleteResponse>('/audit/delete-bulk', {
          method: 'POST',
          body: JSON.stringify({
            ids: selectedIdList,
            reason: payload.reason,
            overrideRetention: payload.overrideRetention,
            tenantId: typeof activeTenantId === 'number' ? activeTenantId : undefined,
          }),
        });
      } else {
        res = await apiRequest<DeleteResponse>('/audit/delete-all', {
          method: 'POST',
          body: JSON.stringify({
            confirm: 'DELETE',
            reason: payload.reason,
            overrideRetention: payload.overrideRetention,
            tenantId: typeof activeTenantId === 'number' ? activeTenantId : null,
            beforeDate: payload.beforeDate,
          }),
        });
      }

      setDeleteDialog((d) => ({ ...d, open: false }));
      setSelectedIds(new Set());
      await Promise.all([loadEvents(), loadProtectedTrail()]);

      const skippedParts: string[] = [];
      if (res.skippedProtectedCount > 0) skippedParts.push(`${res.skippedProtectedCount} protected preserved`);
      if (res.skippedRetentionCount > 0) skippedParts.push(`${res.skippedRetentionCount} within retention skipped`);
      const suffix = skippedParts.length > 0 ? ` (${skippedParts.join(', ')})` : '';
      notify(
        `Deleted ${res.deletedCount} audit record${res.deletedCount === 1 ? '' : 's'}${suffix}. Logged to Protected Deletion Trail.`,
        res.deletedCount > 0 ? 'success' : 'info',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete audit logs.', 'error');
    } finally {
      setSubmittingDelete(false);
    }
  };

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <SectionHero
        eyebrow="Governance & Security"
        title={t.nav.security}
        description="Security and governance audit trail stored in PostgreSQL with an immutable, separate Protected Deletion Trail."
        countLabel={visibleCountLabel([{ count: stats.total || events.length, singular: 'event' }])}
        icon={ShieldCheck}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          label="Total Audit Events"
          value={String(stats.total)}
          detail={activeTenantLabel}
          icon={ShieldCheck}
          tone="violet"
        />
        <KpiCard
          label="Protected (Immutable)"
          value={String(stats.protectedCount)}
          detail="Cannot be deleted by any role"
          icon={LockKeyhole}
          tone="amber"
        />
        <KpiCard
          label="Within Retention"
          value={String(stats.withinRetentionCount)}
          detail={`${stats.retentionDays}-day policy window`}
          icon={Clock}
          tone="sky"
        />
        <KpiCard
          label="Deletion Trail"
          value={String(protectedTrail.length)}
          detail="Append-only deletion records"
          icon={ShieldEllipsis}
          tone="green"
          onClick={() => setTab('protected')}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          ariaLabel="Security and audit views"
          value={tab}
          onChange={(next) => setTab(next as 'events' | 'protected')}
          options={[
            { id: 'events', label: 'Audit Events', count: events.length },
            { id: 'protected', label: 'Protected Deletion Trail', count: protectedTrail.length },
          ]}
        />
      </div>

      {tab === 'protected' ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-line bg-surface-subtle/70 px-4 py-3 flex items-start gap-2.5 text-xs text-ink-secondary">
            <LockKeyhole className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" strokeWidth={1.8} />
            <p className="leading-relaxed">
              This audit trail is stored in a dedicated append-only table (
              <span className="font-mono">protected_audit_events</span>). Records cannot be edited or
              deleted through the application API, ensuring full accountability for destructive log operations.
            </p>
          </div>
          <TableContainer
            toolbar={
              <TableToolbar
                className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                title="Protected Deletion Audit Trail"
                subtitle="Immutable record of every individual, bulk, and scoped log-deletion operation."
                searchValue={trailTable.search}
                onSearchChange={trailTable.onSearchChange}
                searchPlaceholder="Search deletion trail by actor, action, category, or reason..."
                actions={
                  <RefreshIconButton
                    label="Refresh protected audit trail"
                    onClick={() => void loadProtectedTrail()}
                    spinning={loadingTrail}
                    disabled={loadingTrail}
                  />
                }
              />
            }
            footer={
              trailTable.filtered.length > 0 ? (
                <TablePagination
                  page={trailTable.page}
                  pageSize={trailTable.pageSize}
                  totalItems={trailTable.filtered.length}
                  onPageChange={trailTable.setPage}
                  onPageSizeChange={trailTable.setPageSize}
                  exportLabel="Export protected deletion trail"
                  onExport={() =>
                    downloadTableCsv(
                      'protected-deletion-trail',
                      ['ID', 'Timestamp', 'Actor', 'Role', 'Action', 'Category', 'Scope', 'Deleted', 'Skipped Protected', 'Skipped Retention', 'Reason'],
                      trailTable.pageRows.map((evt) => [
                        evt.id,
                        evt.timestamp,
                        evt.actorEmail,
                        evt.actorRole,
                        evt.action,
                        evt.logCategory,
                        evt.scopeType,
                        evt.affectedCount,
                        evt.skippedProtectedCount,
                        evt.skippedRetentionCount,
                        evt.reason,
                      ]),
                    )
                  }
                />
              ) : undefined
            }
          >
            {loadingTrail ? (
              <div className="px-6 py-12 text-center text-sm text-ink-muted">{t.common.loading}</div>
            ) : protectedTrail.length === 0 ? (
              <EmptyState
                title="No deletion events recorded"
                description="Administrative log deletions will automatically appear here in an immutable record."
                icon={ShieldEllipsis}
              />
            ) : (
              <Table>
                <TableHead>
                  <tr>
                    <TableHeaderCell className="w-[72px]" sortDir={trailTable.sortKey === 'id' ? trailTable.sortDir : null} onSort={() => trailTable.toggleSort('id')}>ID</TableHeaderCell>
                    <TableHeaderCell sortDir={trailTable.sortKey === 'timestamp' ? trailTable.sortDir : null} onSort={() => trailTable.toggleSort('timestamp')}>Timestamp</TableHeaderCell>
                    <TableHeaderCell sortDir={trailTable.sortKey === 'actor' ? trailTable.sortDir : null} onSort={() => trailTable.toggleSort('actor')}>Actor</TableHeaderCell>
                    <TableHeaderCell sortDir={trailTable.sortKey === 'action' ? trailTable.sortDir : null} onSort={() => trailTable.toggleSort('action')}>Action</TableHeaderCell>
                    <TableHeaderCell sortDir={trailTable.sortKey === 'category' ? trailTable.sortDir : null} onSort={() => trailTable.toggleSort('category')}>Category / Scope</TableHeaderCell>
                    <TableHeaderCell sortDir={trailTable.sortKey === 'affected' ? trailTable.sortDir : null} onSort={() => trailTable.toggleSort('affected')}>Deleted / Skipped</TableHeaderCell>
                    <TableHeaderCell sortDir={trailTable.sortKey === 'reason' ? trailTable.sortDir : null} onSort={() => trailTable.toggleSort('reason')}>Reason</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {trailTable.pageRows.map((evt) => (
                    <TableRow key={evt.id}>
                      <TableIdCell id={evt.id} />
                      <TableCell mono className="text-ink-muted whitespace-nowrap">
                        {formatDateTime(evt.timestamp, locale)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="flex flex-col items-center gap-0.5">
                          <UserTag username={evt.actorEmail} />
                          <span className="text-[10.5px] font-mono text-ink-subtle">{evt.actorRole}</span>
                        </div>
                      </TableCell>
                      <TableCell mono className="text-xs text-ink whitespace-nowrap">
                        {evt.action}
                      </TableCell>
                      <TableCell mono className="text-[11px] text-ink-muted whitespace-nowrap">
                        <div>{evt.logCategory}</div>
                        <div className="text-[10.5px] text-ink-subtle">
                          {evt.scopeType}
                          {evt.serviceName ? ` · ${evt.serviceName}` : ''}
                        </div>
                      </TableCell>
                      <TableCell mono className="text-xs whitespace-nowrap">
                        <span className="text-rose-700 dark:text-rose-300 font-semibold tabular-nums">
                          {evt.affectedCount} deleted
                        </span>
                        {(evt.skippedProtectedCount > 0 || evt.skippedRetentionCount > 0) && (
                          <div className="text-[10.5px] text-ink-subtle tabular-nums">
                            {evt.skippedProtectedCount > 0 ? `${evt.skippedProtectedCount} protected` : ''}
                            {evt.skippedProtectedCount > 0 && evt.skippedRetentionCount > 0 ? ' · ' : ''}
                            {evt.skippedRetentionCount > 0 ? `${evt.skippedRetentionCount} retained` : ''}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-ink-secondary max-w-[300px] truncate">
                        <span title={evt.reason}>{evt.reason}</span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </TableContainer>
        </div>
      ) : (
        <div className="space-y-3">
          <TableContainer
            toolbar={
              <TableToolbar
                className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                searchValue={auditTable.search}
                onSearchChange={auditTable.onSearchChange}
                searchPlaceholder="Search audit events by ID, actor, action, or summary..."
                tableFilter={{
                  columns: auditFilters.columns,
                  rules: auditFilters.rules,
                  onChange: (next) => {
                    auditFilters.setRules(next);
                    auditTable.setPage(1);
                  },
                }}
                viewMode={viewMode === 'grid' ? 'grid' : 'list'}
                onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
                actions={
                  <div className="flex items-center gap-2">
                    {canDeleteAudit && (
                      <DynamicLogDeleteButton
                        selectedCount={selectedEvents.length}
                        eligibleCount={eligibleFilteredIds.length}
                        loading={submittingDelete}
                        onClick={handleOpenDynamicDelete}
                      />
                    )}
                    <RefreshIconButton
                      label="Refresh audit events"
                      onClick={() => void loadEvents()}
                      spinning={loading}
                      disabled={loading}
                    />
                  </div>
                }
              />
            }
            footer={
              auditTable.filtered.length > 0 ? (
                <TablePagination
                  page={auditTable.page}
                  pageSize={auditTable.pageSize}
                  totalItems={auditTable.filtered.length}
                  onPageChange={auditTable.setPage}
                  onPageSizeChange={auditTable.setPageSize}
                  onExport={() =>
                    downloadTableCsv(
                      'audit-events',
                      ['ID', 'Timestamp', 'Actor', 'Action', 'Resource', 'Summary', 'Protected'],
                      auditTable.pageRows.map((evt) => [
                        evt.id,
                        evt.timestamp,
                        evt.actorEmail,
                        evt.action,
                        `${evt.resourceType}:${evt.resourceId}`,
                        evt.summary,
                        evt.isProtected ? 'Yes' : 'No',
                      ]),
                    )
                  }
                  exportLabel="Export displayed audit events"
                />
              ) : undefined
            }
          >
            {loading ? (
              <div className="px-6 py-12 text-center text-sm text-ink-muted">{t.common.loading}</div>
            ) : auditTable.filtered.length === 0 ? (
              <EmptyState
                title="No audit events recorded"
                description="Security and governance actions will appear here automatically."
                icon={ShieldCheck}
              />
            ) : viewMode === 'grid' ? (
              <TableEntityGrid>
                {auditTable.pageRows.map((evt) => {
                  const isProtected = Boolean(evt.isProtected);
                  const isSelected = selectedIds.has(evt.id);
                  return (
                    <TableEntityGridCard
                      key={evt.id}
                      selected={isSelected}
                      title={
                        <span className="inline-flex items-center gap-2">
                          {canDeleteAudit && (
                            <input
                              type="checkbox"
                              aria-label={isProtected ? `Protected event ${evt.id}` : `Select audit event ${evt.id}`}
                              disabled={isProtected}
                              checked={isSelected}
                              onChange={() => toggleSelectRow(evt.id)}
                              onClick={(e) => e.stopPropagation()}
                              className="rounded border-line text-violet-600 focus:ring-violet-500/40 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                            />
                          )}
                          <span className="truncate">{evt.action}</span>
                        </span>
                      }
                      subtitle={`#${evt.id} · ${formatDateTime(evt.timestamp, locale)}`}
                      status={
                        isProtected ? (
                          <span
                            title="Protected audit record — cannot be deleted"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 text-[10.5px] font-medium"
                          >
                            <LockKeyhole className="w-3 h-3" strokeWidth={1.8} />
                            Protected
                          </span>
                        ) : undefined
                      }
                      meta={
                        <>
                          <div className="mb-1">
                            <UserTag username={evt.actorEmail} />
                          </div>
                          <p className="text-ink-muted truncate">{evt.summary}</p>
                        </>
                      }
                    />
                  );
                })}
              </TableEntityGrid>
            ) : (
              <Table>
                <TableHead>
                  <tr>
                    {canDeleteAudit && (
                      <TableHeaderCell className="w-[44px]">
                        <SelectAllCheckbox
                          ariaLabel="Select all eligible audit events"
                          checked={allEligibleSelected}
                          indeterminate={someEligibleSelected}
                          disabled={eligibleFilteredIds.length === 0}
                          onChange={toggleSelectAll}
                        />
                      </TableHeaderCell>
                    )}
                    <TableHeaderCell
                      className="w-[76px]"
                      sortDir={auditTable.sortKey === 'id' ? auditTable.sortDir : null}
                      onSort={() => auditTable.toggleSort('id')}
                    >
                      ID
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={auditTable.sortKey === 'timestamp' ? auditTable.sortDir : null}
                      onSort={() => auditTable.toggleSort('timestamp')}
                    >
                      Timestamp
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={auditTable.sortKey === 'actor' ? auditTable.sortDir : null}
                      onSort={() => auditTable.toggleSort('actor')}
                    >
                      Actor
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={auditTable.sortKey === 'action' ? auditTable.sortDir : null}
                      onSort={() => auditTable.toggleSort('action')}
                    >
                      Action
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={auditTable.sortKey === 'resource' ? auditTable.sortDir : null}
                      onSort={() => auditTable.toggleSort('resource')}
                    >
                      Resource
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={auditTable.sortKey === 'summary' ? auditTable.sortDir : null}
                      onSort={() => auditTable.toggleSort('summary')}
                    >
                      Summary
                    </TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {auditTable.pageRows.length === 0 ? (
                    <TableState colSpan={canDeleteAudit ? 7 : 6}>No audit events match this search.</TableState>
                  ) : auditTable.pageRows.map((evt) => {
                    const isProtected = Boolean(evt.isProtected);
                    const isSelected = selectedIds.has(evt.id);
                    return (
                      <TableRow key={evt.id} selected={isSelected}>
                        {canDeleteAudit && (
                          <TableCell className="w-[44px]">
                            <input
                              type="checkbox"
                              aria-label={isProtected ? `Protected audit event ${evt.id}` : `Select audit event ${evt.id}`}
                              disabled={isProtected}
                              checked={isSelected}
                              onChange={() => toggleSelectRow(evt.id)}
                              className="rounded border-line text-violet-600 focus:ring-violet-500/40 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                            />
                          </TableCell>
                        )}
                        <TableIdCell id={evt.id} />
                        <TableCell mono className="text-ink-muted whitespace-nowrap">
                          {formatDateTime(evt.timestamp, locale)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <UserTag username={evt.actorEmail} />
                        </TableCell>
                        <TableCell mono className="text-ink whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            {evt.action}
                            {isProtected && (
                              <span title="Protected chain-of-custody record — cannot be deleted">
                                <LockKeyhole className="w-3.5 h-3.5 text-amber-500" strokeWidth={1.8} />
                              </span>
                            )}
                          </span>
                        </TableCell>
                        <TableCell mono className="text-ink-muted whitespace-nowrap">
                          {evt.resourceType}:{evt.resourceId}
                        </TableCell>
                        <TableCell className="text-xs text-ink-secondary max-w-[320px] truncate">
                          <span title={evt.summary}>{evt.summary}</span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </TableContainer>
        </div>
      )}

      <LogDeleteConfirmDialog
        open={deleteDialog.open}
        mode={deleteDialog.mode}
        title={dialogStats.title}
        categoryLabel="audit_logs"
        scopeSummary={dialogStats.scopeSummary}
        affectedCount={dialogStats.affectedCount}
        protectedPreservedCount={dialogStats.protectedPreservedCount}
        retentionCount={dialogStats.retentionCount}
        retentionDays={stats.retentionDays}
        allowBeforeDateFilter={deleteDialog.mode === 'all_scoped' && !isClientFiltered}
        submitting={submittingDelete}
        onClose={() => setDeleteDialog((d) => ({ ...d, open: false }))}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
