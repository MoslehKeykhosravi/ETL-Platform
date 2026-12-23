import { useCallback, useEffect, useState } from 'react';
import { Check, FolderSearch, RefreshCw, ShieldBan } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_ASSETS, DEMO_SCHEMA_CHANGES } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatCompactNumber, formatDateTime, formatNumber } from '../../shared/lib/format';
import type { MetadataAssetDTO, SchemaChangeDTO } from '../../shared/types/platform';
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
  TableRow,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { SchemaEvolutionSection } from './SchemaEvolutionSection';

interface DriftPollState {
  lastPolledAt: string | null;
  status: 'ok' | 'worker_not_configured' | 'drift_detected';
  message: string;
  tablesScanned: number;
  newDriftsDetected: number;
}

export function CatalogPage() {
  const { isLiveMode, locale, globalSearch, notify, t } = useApp();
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

  return (
    <div className="space-y-6">
      <SectionHero
        eyebrow={locale === 'fa' ? 'کاتالوگ داده' : 'METADATA CATALOG'}
        title={t.nav.catalog}
        description="Tenant → Connection → Database → Schema → Table → Column metadata catalog and automated schema drift polling."
        countLabel={`${formatNumber(assets.length, locale)} assets · ${formatNumber(changes.length, locale)} changes`}
        icon={FolderSearch}
        actions={
          <Button size="sm" variant="primary" onClick={handlePollDrift} disabled={polling}>
            <RefreshCw className={`w-3.5 h-3.5 ${polling ? 'animate-spin' : ''}`} />
            {polling ? 'Polling...' : 'Poll Schema Drift'}
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          ariaLabel="Catalog sections"
          value={tab}
          onChange={(val) => setTab(val as 'assets' | 'drift' | 'evolution')}
          options={[
            { id: 'assets', label: 'Catalog Assets', count: assets.length },
            { id: 'drift', label: 'Schema Changes', count: changes.length },
            { id: 'evolution', label: 'Schema Evolution' },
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

      {tab === 'evolution' ? (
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
                actions={selected ? <StatusLabel status={selected.qualityStatus} /> : undefined}
              />
            }
          >
            {selected ? (
              <Table>
                <TableHead>
                  <tr>
                    <TableHeaderCell className="w-[64px]">ID</TableHeaderCell>
                    <TableHeaderCell>Column</TableHeaderCell>
                    <TableHeaderCell>Data Type</TableHeaderCell>
                    <TableHeaderCell>Nullable</TableHeaderCell>
                    <TableHeaderCell>Constraint</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {selected.columnsJson.map((col, idx) => (
                    <TableRow key={col.name}>
                      <TableIdCell id={idx + 1} prefix="" className="w-[64px]" />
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
            />
          }
        >
          {changes.length === 0 ? (
            <EmptyState title="No schema drift records found" description="Schema drift events will appear here after polling." icon={FolderSearch} />
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell className="w-[76px]">ID</TableHeaderCell>
                  <TableHeaderCell>Object</TableHeaderCell>
                  <TableHeaderCell>Change Type</TableHeaderCell>
                  <TableHeaderCell>Diff</TableHeaderCell>
                  <TableHeaderCell>Severity</TableHeaderCell>
                  <TableHeaderCell>Resolution</TableHeaderCell>
                  <TableHeaderCell align="end">Actions</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {changes.map((ch) => {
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
                          {ch.resolutionStatus !== 'approved' && (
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
                          {ch.resolutionStatus !== 'blocked' && (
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
