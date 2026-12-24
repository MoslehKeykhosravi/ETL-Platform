import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  Columns3,
  Database,
  FolderSearch,
  Layers,
  PlugZap,
  Radar,
  RefreshCw,
  ShieldBan,
  Table2,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_ASSETS, DEMO_SCHEMA_CHANGES } from '../../shared/api/demo-seed';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { useApp } from '../../shared/lib/app-context';
import { useTableState } from '../../shared/lib/use-table-state';
import { formatCompactNumber, formatDateTime } from '../../shared/lib/format';
import type { MetadataAssetDTO, SchemaChangeDTO } from '../../shared/types/platform';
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
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { AnimatedWorkflow, type WorkflowStage } from '../../shared/ui/AnimatedWorkflow';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { useTableFilters } from '../../shared/ui/TableFilter';
import { SchemaEvolutionSection } from './SchemaEvolutionSection';

interface DriftPollState {
  lastPolledAt: string | null;
  status: 'ok' | 'worker_not_configured' | 'drift_detected';
  message: string;
  tablesScanned: number;
  newDriftsDetected: number;
}

export function CatalogPage() {
  const { isLiveMode, locale, globalSearch, notify, t, can } = useApp();
  const canPoll = can('connection:test');
  const canResolve = can('quality:write');
  const canViewEvolution = can('audit:read');
  const [assets, setAssets] = useState<MetadataAssetDTO[]>(() => (isLiveMode ? [] : DEMO_ASSETS));
  const [changes, setChanges] = useState<SchemaChangeDTO[]>(() =>
    isLiveMode ? [] : DEMO_SCHEMA_CHANGES,
  );
  const [pollState, setPollState] = useState<DriftPollState | null>(null);
  const [polling, setPolling] = useState(false);
  const [busyChangeId, setBusyChangeId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(() =>
    isLiveMode ? null : (DEMO_ASSETS[0]?.id ?? null),
  );
  const [tab, setTab] = useState<'assets' | 'drift' | 'evolution'>('assets');
  const [assetViewMode, setAssetViewMode] = useState<'table' | 'grid'>('table');
  const [driftViewMode, setDriftViewMode] = useState<'table' | 'grid'>('table');

  const load = useCallback(async () => {
    if (!isLiveMode) {
      setAssets(DEMO_ASSETS);
      setChanges(DEMO_SCHEMA_CHANGES);
      setSelectedId(DEMO_ASSETS[0]?.id ?? null);
      return;
    }
    try {
      const [metaRes, driftRes] = await Promise.all([
        apiRequest<{ assets: MetadataAssetDTO[]; schemaChanges: SchemaChangeDTO[] }>('/metadata'),
        apiRequest<{ pollState: DriftPollState | null; schemaChanges: SchemaChangeDTO[] }>('/schema-drift/status'),
      ]);
      setAssets(metaRes.assets);
      setChanges(driftRes.schemaChanges);
      setPollState(driftRes.pollState);
      setSelectedId((prev) => prev ?? metaRes.assets[0]?.id ?? null);
    } catch {
      setAssets([]);
      setChanges([]);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePollDrift = async () => {
    if (!isLiveMode) {
      notify(
        'Preview mode: Sign in with Google to run schema drift polling against PostgreSQL catalog baselines.',
        'warning',
      );
      return;
    }
    setPolling(true);
    try {
      const res = await apiRequest<{ pollState: DriftPollState }>('/schema-drift/poll', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setPollState(res.pollState);
      notify(res.pollState.message, res.pollState.status === 'worker_not_configured' ? 'warning' : 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Schema drift poll failed.', 'error');
    } finally {
      setPolling(false);
    }
  };

  const handleResolveChange = async (changeId: number, resolutionStatus: 'approved' | 'blocked') => {
    if (!isLiveMode) {
      setChanges((prev) => prev.map((c) => (c.id === changeId ? { ...c, resolutionStatus } : c)));
      notify(`Preview: marked drift event as ${resolutionStatus}.`, 'info');
      return;
    }
    setBusyChangeId(changeId);
    try {
      const res = await apiRequest<{ schemaChange: SchemaChangeDTO }>(
        `/schema-changes/${changeId}/resolve`,
        {
          method: 'PATCH',
          body: JSON.stringify({ resolutionStatus }),
        },
      );
      setChanges((prev) => prev.map((c) => (c.id === changeId ? res.schemaChange : c)));
      notify(`Drift resolution updated to ${resolutionStatus}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update resolution.', 'error');
    } finally {
      setBusyChangeId(null);
    }
  };

  const filteredAssets = assets.filter((a) => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return true;
    return `${a.databaseName}.${a.schemaName}.${a.tableName}`.toLowerCase().includes(q);
  });

  const selected = filteredAssets.find((a) => a.id === selectedId) ?? filteredAssets[0] ?? null;
  const openBreaking = changes.filter((c) => c.severity === 'breaking' && c.resolutionStatus !== 'approved').length;

  const columnRows = useMemo(
    () =>
      (selected?.columnsJson ?? []).map((col, idx) => ({
        ...col,
        ordinal: idx + 1,
      })),
    [selected?.columnsJson],
  );

  type CatalogColumnRow = (MetadataAssetDTO['columnsJson'][number] & { ordinal: number });

  const columnFilterDefs = useMemo(
    () => [
      { id: 'name', label: 'Column', type: 'text' as const, accessor: (col: CatalogColumnRow) => col.name },
      { id: 'dataType', label: 'Data Type', accessor: (col: CatalogColumnRow) => col.dataType },
      {
        id: 'nullable',
        label: 'Nullable',
        type: 'select' as const,
        options: [
          { value: 'Yes', label: 'Yes' },
          { value: 'No', label: 'No' },
        ],
        accessor: (col: CatalogColumnRow) => (col.nullable ? 'Yes' : 'No'),
      },
      {
        id: 'constraint',
        label: 'Constraint',
        type: 'select' as const,
        options: [
          { value: 'Primary Key', label: 'Primary Key' },
          { value: 'None', label: 'None' },
        ],
        accessor: (col: CatalogColumnRow) => (col.primaryKey ? 'Primary Key' : 'None'),
      },
    ],
    [],
  );

  const columnFilters = useTableFilters(columnRows, columnFilterDefs);

  const columnsTable = useTableState<CatalogColumnRow, 'id' | 'name' | 'dataType' | 'nullable' | 'constraint'>({
    rows: columnFilters.filteredRows,
    searchText: (col) =>
      `${col.ordinal} ${col.name} ${col.dataType} ${col.nullable ? 'nullable' : 'required'} ${col.primaryKey ? 'primary key' : ''}`,
    sortValue: (col, key) => {
      if (key === 'id') return col.ordinal;
      if (key === 'name') return col.name;
      if (key === 'dataType') return col.dataType;
      if (key === 'nullable') return col.nullable ? 1 : 0;
      return col.primaryKey ? 'Primary Key' : '—';
    },
    initialSort: 'id',
  });

  const driftFilterDefs = useMemo(
    () => [
      {
        id: 'object',
        label: 'Object',
        type: 'text' as const,
        accessor: (ch: SchemaChangeDTO) => `${ch.schemaName}.${ch.tableName}${ch.columnName ? `.${ch.columnName}` : ''}`,
      },
      { id: 'changeType', label: 'Change Type', accessor: (ch: SchemaChangeDTO) => ch.changeType },
      { id: 'severity', label: 'Severity', accessor: (ch: SchemaChangeDTO) => ch.severity },
      { id: 'resolution', label: 'Resolution', accessor: (ch: SchemaChangeDTO) => ch.resolutionStatus },
      { id: 'detectedAt', label: 'Detected', type: 'date' as const, accessor: (ch: SchemaChangeDTO) => ch.detectedAt },
    ],
    [],
  );

  const driftFilters = useTableFilters(changes, driftFilterDefs);

  const driftTable = useTableState<
    SchemaChangeDTO,
    'id' | 'object' | 'changeType' | 'diff' | 'severity' | 'resolution' | 'detectedAt'
  >({
    rows: driftFilters.filteredRows,
    searchText: (ch) =>
      `${ch.id} ${ch.schemaName} ${ch.tableName} ${ch.columnName ?? ''} ${ch.changeType} ${ch.previousDefinition ?? ''} ${ch.newDefinition ?? ''} ${ch.severity} ${ch.resolutionStatus}`,
    sortValue: (ch, key) => {
      if (key === 'id') return ch.id;
      if (key === 'object') return `${ch.schemaName}.${ch.tableName}${ch.columnName ? `.${ch.columnName}` : ''}`;
      if (key === 'changeType') return ch.changeType;
      if (key === 'diff') return `${ch.previousDefinition ?? ''}${ch.newDefinition ?? ''}`;
      if (key === 'severity') return ch.severity;
      if (key === 'resolution') return ch.resolutionStatus;
      return ch.detectedAt;
    },
    initialSort: 'detectedAt',
    initialDir: 'desc',
  });

  const catalogWorkflowStages = useMemo<WorkflowStage[]>(
    () => [
      { id: 'tenant', title: 'Tenant', icon: Building2, tone: 'violet', status: 'done' },
      { id: 'connection', title: 'Connection', icon: PlugZap, tone: 'blue', status: 'done' },
      { id: 'database', title: 'Database', icon: Database, tone: 'sky', status: assets.length > 0 ? 'done' : 'idle' },
      { id: 'schema', title: 'Schema', icon: Layers, tone: 'cyan', status: assets.length > 0 ? 'done' : 'idle' },
      { id: 'table', title: 'Table', icon: Table2, tone: 'indigo', status: assets.length > 0 ? 'done' : 'idle' },
      { id: 'columns', title: 'Column Metadata', icon: Columns3, tone: 'teal', status: selected ? 'done' : 'idle' },
      {
        id: 'polling',
        title: 'Schema Drift',
        icon: Radar,
        tone: 'green',
        status: polling ? 'active' : openBreaking > 0 ? 'error' : 'done',
      },
    ],
    [assets.length, selected, polling, openBreaking],
  );

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow={locale === 'fa' ? 'کاتالوگ داده' : 'METADATA CATALOG'}
        title={t.nav.catalog}
        description="Automated metadata lineage discovery and continuous schema drift monitoring."
        countLabel={visibleCountLabel([
          { count: assets.length, singular: 'asset' },
          { count: changes.length, singular: 'change' },
        ])}
        icon={FolderSearch}
        actions={
          canPoll ? (
            <Button size="sm" variant="primary" onClick={handlePollDrift} disabled={polling}>
              <RefreshCw className={`w-3.5 h-3.5 ${polling ? 'animate-spin' : ''}`} />
              {polling ? 'Polling...' : 'Poll Schema Drift'}
            </Button>
          ) : undefined
        }
      >
        <AnimatedWorkflow
          stages={catalogWorkflowStages}
          onDark
          ariaLabel="Data discovery and schema drift polling workflow"
        />
      </SectionHero>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          ariaLabel="Catalog sections"
          value={tab}
          onChange={(val) => setTab(val as 'assets' | 'drift' | 'evolution')}
          options={[
            { id: 'assets', label: 'Catalog Assets', count: assets.length },
            { id: 'drift', label: 'Schema Changes', count: changes.length },
            ...(canViewEvolution ? [{ id: 'evolution' as const, label: 'Schema Evolution' }] : []),
          ]}
        />

        <div className="flex items-center gap-4 text-xs text-ink-muted">
          <span>
            Breaking unresolved:{' '}
            <strong className={openBreaking > 0 ? 'text-rose-600 dark:text-rose-400 tabular-nums' : 'tabular-nums text-ink'}>
              {openBreaking}
            </strong>
          </span>
          {pollState && (
            <span className="flex items-center gap-2">
              <StatusLabel status={pollState.status} />
              <span className="tabular-nums text-[11px] text-ink-subtle">
                {pollState.lastPolledAt ? formatDateTime(pollState.lastPolledAt, locale) : 'Never polled'}
              </span>
            </span>
          )}
        </div>
      </div>

      {tab === 'evolution' && canViewEvolution ? (
        <SchemaEvolutionSection />
      ) : tab === 'assets' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Panel title="Discovered Tables & Views" className="lg:col-span-1">
            {filteredAssets.length === 0 ? (
              <p className="px-5 py-10 text-xs text-slate-500 text-center">
                No metadata discovered yet. Connect a Python Data Plane worker to scan source schemas.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredAssets.map((asset) => {
                  const active = selected?.id === asset.id;
                  return (
                    <li key={asset.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(asset.id)}
                        className={`w-full text-start px-5 py-3.5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-violet-50/70 dark:bg-violet-950/40'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <p className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {asset.schemaName}.{asset.tableName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {asset.databaseName} · {formatCompactNumber(asset.rowCountEstimate, locale)} rows ·{' '}
                          {asset.sensitivity.toUpperCase()}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <TableContainer
            className="lg:col-span-2"
            toolbar={
              <TableToolbar
                className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                title={
                  selected
                    ? `${selected.databaseName}.${selected.schemaName}.${selected.tableName}`
                    : 'Select an asset'
                }
                subtitle={
                  selected
                    ? `${selected.connectionName ?? 'Connection'} · Owner: ${selected.owner} · Domain: ${selected.domain}`
                    : undefined
                }
                searchValue={columnsTable.search}
                onSearchChange={columnsTable.onSearchChange}
                searchPlaceholder="Search columns..."
                tableFilter={{
                  columns: columnFilters.columns,
                  rules: columnFilters.rules,
                  onChange: (next) => {
                    columnFilters.setRules(next);
                    columnsTable.setPage(1);
                  },
                }}
                viewMode={assetViewMode === 'grid' ? 'grid' : 'list'}
                onViewModeChange={(mode) => setAssetViewMode(mode === 'grid' ? 'grid' : 'table')}
                actions={selected ? <StatusLabel status={selected.qualityStatus} /> : undefined}
              />
            }
            footer={
              selected && columnRows.length > 0 ? (
                <TablePagination
                  page={columnsTable.page}
                  pageSize={columnsTable.pageSize}
                  totalItems={columnsTable.filtered.length}
                  onPageChange={columnsTable.setPage}
                  onPageSizeChange={columnsTable.setPageSize}
                  exportLabel="Export displayed columns"
                  onExport={() =>
                    downloadTableCsv(
                      'catalog-columns',
                      ['ID', 'Column', 'Data Type', 'Nullable', 'Constraint'],
                      columnsTable.pageRows.map((col) => [
                        col.ordinal,
                        col.name,
                        col.dataType,
                        col.nullable ? 'Yes' : 'No',
                        col.primaryKey ? 'Primary Key' : '—',
                      ]),
                    )
                  }
                />
              ) : undefined
            }
          >
            {selected && assetViewMode === 'grid' ? (
              <TableEntityGrid>
                {columnsTable.pageRows.map((col) => (
                  <TableEntityGridCard
                    key={col.name}
                    title={col.name}
                    subtitle={`#${col.ordinal} · ${col.dataType}`}
                    meta={<p className="text-ink-muted">{col.nullable ? 'Nullable' : 'Required'}{col.primaryKey ? ' · Primary Key' : ''}</p>}
                  />
                ))}
              </TableEntityGrid>
            ) : selected ? (
              <Table>
                <TableHead>
                  <tr>
                    <TableHeaderCell className="w-[64px]" sortDir={columnsTable.sortKey === 'id' ? columnsTable.sortDir : null} onSort={() => columnsTable.toggleSort('id')}>ID</TableHeaderCell>
                    <TableHeaderCell sortDir={columnsTable.sortKey === 'name' ? columnsTable.sortDir : null} onSort={() => columnsTable.toggleSort('name')}>Column</TableHeaderCell>
                    <TableHeaderCell sortDir={columnsTable.sortKey === 'dataType' ? columnsTable.sortDir : null} onSort={() => columnsTable.toggleSort('dataType')}>Data Type</TableHeaderCell>
                    <TableHeaderCell sortDir={columnsTable.sortKey === 'nullable' ? columnsTable.sortDir : null} onSort={() => columnsTable.toggleSort('nullable')}>Nullable</TableHeaderCell>
                    <TableHeaderCell sortDir={columnsTable.sortKey === 'constraint' ? columnsTable.sortDir : null} onSort={() => columnsTable.toggleSort('constraint')}>Constraint</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {columnsTable.pageRows.length === 0 ? (
                    <TableState colSpan={5}>No columns match this search.</TableState>
                  ) : columnsTable.pageRows.map((col) => (
                    <TableRow key={col.name}>
                      <TableIdCell id={col.ordinal} prefix="" className="w-[64px]" />
                      <TableCell mono className="text-ink whitespace-nowrap">
                        {col.name}
                      </TableCell>
                      <TableCell mono className="text-ink-muted whitespace-nowrap">
                        {col.dataType}
                      </TableCell>
                      <TableCell className="text-xs text-ink-secondary whitespace-nowrap">
                        {col.nullable ? 'Yes' : 'No'}
                      </TableCell>
                      <TableCell className="text-xs text-violet-700 dark:text-violet-400 whitespace-nowrap">
                        {col.primaryKey ? 'Primary Key' : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState title="No table selected" description="Select a catalog asset to inspect its columns." icon={FolderSearch} />
            )}
          </TableContainer>
        </div>
      ) : (
        <TableContainer
          toolbar={
            <TableToolbar
              className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
              title="Schema Drift & Stewardship Resolution"
              subtitle="Review detected column and type changes across cataloged assets."
              searchValue={driftTable.search}
              onSearchChange={driftTable.onSearchChange}
              searchPlaceholder="Search schema drift..."
              tableFilter={{
                columns: driftFilters.columns,
                rules: driftFilters.rules,
                onChange: (next) => {
                  driftFilters.setRules(next);
                  driftTable.setPage(1);
                },
              }}
              viewMode={driftViewMode === 'grid' ? 'grid' : 'list'}
              onViewModeChange={(mode) => setDriftViewMode(mode === 'grid' ? 'grid' : 'table')}
            />
          }
          footer={
            changes.length > 0 ? (
              <TablePagination
                page={driftTable.page}
                pageSize={driftTable.pageSize}
                totalItems={driftTable.filtered.length}
                onPageChange={driftTable.setPage}
                onPageSizeChange={driftTable.setPageSize}
                exportLabel="Export displayed schema changes"
                onExport={() =>
                  downloadTableCsv(
                    'schema-drift',
                    ['ID', 'Object', 'Change Type', 'Diff', 'Severity', 'Resolution', 'Detected'],
                    driftTable.pageRows.map((ch) => [
                      ch.id,
                      `${ch.schemaName}.${ch.tableName}${ch.columnName ? `.${ch.columnName}` : ''}`,
                      ch.changeType,
                      `${ch.previousDefinition ?? '—'} → ${ch.newDefinition ?? 'removed'}`,
                      ch.severity,
                      ch.resolutionStatus,
                      ch.detectedAt,
                    ]),
                  )
                }
              />
            ) : undefined
          }
        >
          {changes.length === 0 ? (
            <EmptyState title="No schema drift records found" description="Schema drift events will appear here after polling." icon={FolderSearch} />
          ) : driftViewMode === 'grid' ? (
            <TableEntityGrid>
              {driftTable.pageRows.map((ch) => (
                <TableEntityGridCard
                  key={ch.id}
                  title={`${ch.schemaName}.${ch.tableName}${ch.columnName ? `.${ch.columnName}` : ''}`}
                  subtitle={`#${ch.id} · ${ch.changeType.replace(/_/g, ' ')}`}
                  status={<StatusLabel status={ch.severity} />}
                  meta={<p className="font-mono text-ink-muted truncate">{ch.previousDefinition ?? '—'} → {ch.newDefinition ?? 'removed'}</p>}
                />
              ))}
            </TableEntityGrid>
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell className="w-[76px]" sortDir={driftTable.sortKey === 'id' ? driftTable.sortDir : null} onSort={() => driftTable.toggleSort('id')}>ID</TableHeaderCell>
                  <TableHeaderCell sortDir={driftTable.sortKey === 'object' ? driftTable.sortDir : null} onSort={() => driftTable.toggleSort('object')}>Object</TableHeaderCell>
                  <TableHeaderCell sortDir={driftTable.sortKey === 'changeType' ? driftTable.sortDir : null} onSort={() => driftTable.toggleSort('changeType')}>Change Type</TableHeaderCell>
                  <TableHeaderCell sortDir={driftTable.sortKey === 'diff' ? driftTable.sortDir : null} onSort={() => driftTable.toggleSort('diff')}>Diff</TableHeaderCell>
                  <TableHeaderCell sortDir={driftTable.sortKey === 'severity' ? driftTable.sortDir : null} onSort={() => driftTable.toggleSort('severity')}>Severity</TableHeaderCell>
                  <TableHeaderCell sortDir={driftTable.sortKey === 'resolution' ? driftTable.sortDir : null} onSort={() => driftTable.toggleSort('resolution')}>Resolution</TableHeaderCell>
                  <TableHeaderCell align="end">Actions</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {driftTable.pageRows.length === 0 ? (
                  <TableState colSpan={7}>No schema drift records match this search.</TableState>
                ) : driftTable.pageRows.map((ch) => {
                  const busy = busyChangeId === ch.id;
                  return (
                    <TableRow key={ch.id}>
                      <TableIdCell id={ch.id} />
                      <TableCell mono className="text-ink max-w-[240px]">
                        <div className="truncate">
                          {ch.schemaName}.{ch.tableName}
                          {ch.columnName ? `.${ch.columnName}` : ''}
                        </div>
                        <div className="text-[11px] font-sans text-ink-muted tabular-nums mt-0.5">
                          {formatDateTime(ch.detectedAt, locale)}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-ink-secondary capitalize whitespace-nowrap">
                        {ch.changeType.replace(/_/g, ' ')}
                      </TableCell>
                      <TableCell mono className="text-xs text-ink-muted max-w-[220px] truncate">
                        {ch.previousDefinition ?? '—'} → {ch.newDefinition ?? 'removed'}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <StatusLabel status={ch.severity} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <StatusLabel status={ch.resolutionStatus} />
                      </TableCell>
                      <TableCell align="end" className="whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {canResolve && ch.resolutionStatus !== 'approved' && (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={busy}
                              onClick={() => handleResolveChange(ch.id, 'approved')}
                            >
                              <Check className="w-3 h-3" />
                              Approve
                            </Button>
                          )}
                          {canResolve && ch.resolutionStatus !== 'blocked' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              onClick={() => handleResolveChange(ch.id, 'blocked')}
                            >
                              <ShieldBan className="w-3 h-3 text-red-600 dark:text-red-400" />
                              Block
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </TableContainer>
      )}
    </div>
  );
}
