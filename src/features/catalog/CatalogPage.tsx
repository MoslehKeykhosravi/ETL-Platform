import { useCallback, useEffect, useState } from 'react';
import { Check, RefreshCw, ShieldBan } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_ASSETS, DEMO_SCHEMA_CHANGES } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatCompactNumber, formatDateTime } from '../../shared/lib/format';
import type { MetadataAssetDTO, SchemaChangeDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Panel } from '../../shared/ui/Panel';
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
  const [assets, setAssets] = useState<MetadataAssetDTO[]>(DEMO_ASSETS);
  const [changes, setChanges] = useState<SchemaChangeDTO[]>(DEMO_SCHEMA_CHANGES);
  const [pollState, setPollState] = useState<DriftPollState | null>(null);
  const [polling, setPolling] = useState(false);
  const [busyChangeId, setBusyChangeId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(DEMO_ASSETS[0]?.id ?? null);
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t.nav.catalog}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Tenant → Connection → Database → Schema → Table → Column metadata catalog and automated schema drift polling.
          </p>
        </div>
        <Button variant="primary" onClick={handlePollDrift} disabled={polling}>
          <RefreshCw className={`w-3.5 h-3.5 ${polling ? 'animate-spin' : ''}`} />
          {polling ? 'Polling...' : 'Poll Schema Drift'}
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setTab('assets')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'assets'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Catalog Assets ({assets.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('drift')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'drift'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Schema Changes ({changes.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('evolution')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'evolution'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Schema Evolution
          </button>
        </div>

        <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
          <span>
            Breaking unresolved:{' '}
            <strong className={openBreaking > 0 ? 'text-red-600 dark:text-red-400 tabular-nums' : 'tabular-nums'}>
              {openBreaking}
            </strong>
          </span>
          {pollState && (
            <span className="flex items-center gap-2">
              <StatusLabel status={pollState.status} />
              <span className="tabular-nums text-[11px] text-slate-500">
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

          <Panel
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
            action={selected ? <StatusLabel status={selected.qualityStatus} /> : undefined}
            className="lg:col-span-2"
          >
            {selected ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                      <th className="text-start font-medium px-5 py-3">Column</th>
                      <th className="text-start font-medium px-3 py-3">Data Type</th>
                      <th className="text-start font-medium px-3 py-3">Nullable</th>
                      <th className="text-start font-medium px-5 py-3">Constraint</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {selected.columnsJson.map((col) => (
                      <tr key={col.name}>
                        <td className="px-5 py-2.5 font-mono text-xs text-slate-900 dark:text-slate-100">
                          {col.name}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {col.dataType}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                          {col.nullable ? 'Yes' : 'No'}
                        </td>
                        <td className="px-5 py-2.5 text-xs text-violet-700 dark:text-violet-400">
                          {col.primaryKey ? 'Primary Key' : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="px-5 py-12 text-center text-xs text-slate-500">No table selected.</p>
            )}
          </Panel>
        </div>
      ) : (
        <Panel title="Schema Drift & Stewardship Resolution">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-start font-medium px-5 py-3">Object</th>
                  <th className="text-start font-medium px-3 py-3">Change Type</th>
                  <th className="text-start font-medium px-3 py-3">Diff</th>
                  <th className="text-start font-medium px-3 py-3">Severity</th>
                  <th className="text-start font-medium px-3 py-3">Resolution</th>
                  <th className="text-end font-medium px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {changes.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-500">
                      No schema drift records found.
                    </td>
                  </tr>
                ) : (
                  changes.map((ch) => {
                    const busy = busyChangeId === ch.id;
                    return (
                      <tr key={ch.id}>
                        <td className="px-5 py-3 font-mono text-xs text-slate-900 dark:text-slate-100">
                          <div>
                            {ch.schemaName}.{ch.tableName}
                            {ch.columnName ? `.${ch.columnName}` : ''}
                          </div>
                          <div className="text-[11px] font-sans text-slate-500 tabular-nums mt-0.5">
                            {formatDateTime(ch.detectedAt, locale)}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600 dark:text-slate-300 capitalize">
                          {ch.changeType.replace(/_/g, ' ')}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                          {ch.previousDefinition ?? '—'} → {ch.newDefinition ?? 'removed'}
                        </td>
                        <td className="px-3 py-3">
                          <StatusLabel status={ch.severity} />
                        </td>
                        <td className="px-3 py-3">
                          <StatusLabel status={ch.resolutionStatus} />
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex items-center justify-end gap-1.5">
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
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
