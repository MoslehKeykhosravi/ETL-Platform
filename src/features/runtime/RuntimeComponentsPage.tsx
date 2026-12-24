import { useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  Undo2,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import {
  DEMO_RUNTIME_HISTORY,
  DEMO_RUNTIME_PACKAGES_PREVIEW,
} from '../../shared/api/demo-seed-enterprise';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { notifyNotificationsChanged } from '../../shared/lib/notification-events';
import { isRuntimePackageCurrent, runtimeComponentDisplayName } from '../../shared/lib/runtime-display';
import { useTableState } from '../../shared/lib/use-table-state';
import type {
  RuntimePackageStatusDTO,
  RuntimeUpdateHistoryDTO,
} from '../../shared/types/enterprise';
import { Button } from '../../shared/ui/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableEntityGrid,
  TableEntityGridCard,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TableRow,
  TablePagination,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { UserTag } from '../../shared/ui/EntityTags';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import { DEMO_PLUGINS } from '../../shared/api/demo-seed-phase11';
import type { PluginDescriptorDTO } from '../../shared/types/phase11';
import { Panel, PanelHeader } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { SectionHero } from '../../shared/ui/SectionHero';

export function RuntimeComponentsPage() {
  const { isLiveMode, notify } = useApp();
  const [packages, setPackages] = useState<RuntimePackageStatusDTO[]>([]);
  const [history, setHistory] = useState<RuntimeUpdateHistoryDTO[]>([]);
  const [pythonVersion, setPythonVersion] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [release, setRelease] = useState<{
    currentVersion: string;
    latestVersion: string | null;
    updateAvailable: boolean;
    releaseName: string | null;
    releaseNotes: string | null;
    publishedAt: string | null;
    htmlUrl: string;
    error: string | null;
  } | null>(null);
  const [approveTarget, setApproveTarget] = useState<RuntimePackageStatusDTO | null>(null);
  const [targetVersion, setTargetVersion] = useState('');
  const [approvalNote, setApprovalNote] = useState('');
  const [historyViewMode, setHistoryViewMode] = useState<'table' | 'grid'>('table');
  const [pluginViewMode, setPluginViewMode] = useState<'table' | 'grid'>('table');

  const load = async () => {
    if (!isLiveMode) {
      setPackages(DEMO_RUNTIME_PACKAGES_PREVIEW);
      setHistory(DEMO_RUNTIME_HISTORY);
      setPythonVersion(null);
      return;
    }
    setRefreshing(true);
    try {
      const pkgRes = await apiRequest<{
          pythonVersion: string | null;
          packages: RuntimePackageStatusDTO[];
          history: RuntimeUpdateHistoryDTO[];
        }>('/runtime/packages');
      setPythonVersion(pkgRes.pythonVersion);
      setPackages(pkgRes.packages);
      setHistory(pkgRes.history);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load runtime status.', 'error');
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode]);

  const handleCheckUpdates = async () => {
    if (!isLiveMode) {
      notify('Sign in with Google to query live PyPI metadata and inspect local Python packages.', 'warning');
      return;
    }
    setChecking(true);
    try {
      const [res, releaseRes] = await Promise.all([
        apiRequest<{
          pythonVersion: string | null;
          packages: RuntimePackageStatusDTO[];
        }>('/runtime/check-updates', { method: 'POST', body: JSON.stringify({}) }),
        apiRequest<{
          currentVersion: string;
          latestVersion: string | null;
          updateAvailable: boolean;
          releaseName: string | null;
          releaseNotes: string | null;
          publishedAt: string | null;
          htmlUrl: string;
          error: string | null;
        }>('/runtime/release-check'),
      ]);
      setPythonVersion(res.pythonVersion);
      setPackages(res.packages);
      setRelease(releaseRes);
      if (releaseRes.error) notify(releaseRes.error, 'warning');
      else if (releaseRes.updateAvailable) notify(`Meridian ${releaseRes.latestVersion} is available.`, 'info');
      else notify('Runtime packages and the application release are up to date.', 'success');
      await load();
      notifyNotificationsChanged();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'PyPI update check failed.', 'error');
    } finally {
      setChecking(false);
    }
  };

  const handleApproveUpgrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveTarget) return;
    if (!isLiveMode) {
      notify('Sign in with Google to record an approved upgrade plan.', 'warning');
      setApproveTarget(null);
      return;
    }
    try {
      await apiRequest(`/runtime/updates/${approveTarget.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ targetVersion: targetVersion.trim(), note: approvalNote.trim() || undefined }),
      });
      notify(
        `${approveTarget.displayName} ${targetVersion} applied. Restart the Python worker to load the pinned runtime.`,
        'success',
      );
      notifyNotificationsChanged();
      setApproveTarget(null);
      setApprovalNote('');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to approve upgrade.', 'error');
    }
  };

  const handleRollback = async (pkg: RuntimePackageStatusDTO) => {
    if (!isLiveMode) {
      notify('Sign in with Google to record a rollback request.', 'warning');
      return;
    }
    try {
      await apiRequest(`/runtime/updates/${pkg.id}/rollback`, {
        method: 'POST',
        body: JSON.stringify({ note: 'Requested from Runtime & Components console' }),
      });
      notify(`${pkg.displayName} was restored to the previous installed version.`, 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Rollback request failed.', 'error');
    }
  };

  const duckdbPkg = packages.find((p) => p.id === 'duckdb');
  const sqlDrivers = packages.filter((p) => p.group === 'sql_driver');
  const engines = packages.filter((p) => p.group === 'transformation_engine');
  const historyTable = useTableState({
    rows: history,
    searchText: (row) => `${row.id} ${row.packageName} ${row.action} ${row.status} ${row.actorEmail} ${row.message ?? ''}`,
    sortValue: (row, key) => {
      if (key === 'id') return row.id;
      if (key === 'package') return runtimeComponentDisplayName(row.packageName);
      if (key === 'action') return row.action;
      if (key === 'status') return row.status;
      if (key === 'actor') return row.actorEmail;
      return row.createdAt;
    },
    initialSort: 'createdAt',
    initialDir: 'desc',
  });
  const pluginTable = useTableState({
    rows: DEMO_PLUGINS,
    searchText: (row: PluginDescriptorDTO) => `${row.componentId} ${row.displayName} ${row.category} ${row.version} ${row.executionModes.join(' ')}`,
    sortValue: (row: PluginDescriptorDTO, key) => {
      if (key === 'id') return row.componentId;
      if (key === 'plugin') return row.displayName;
      if (key === 'category') return row.category;
      if (key === 'version') return row.version;
      if (key === 'modes') return row.executionModes.join(', ');
      return row.deprecated ? 'deprecated' : 'compatible';
    },
    initialSort: 'plugin',
  });

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow="DATA PLANE RUNTIME"
        title="Runtime & Components"
        description={`Live driver and transformation engine inventory inspected from the Python runtime.${pythonVersion ? ` Python ${pythonVersion}.` : ''}`}
        icon={Cpu}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              title="Refresh runtime status"
              aria-label="Refresh runtime status"
              disabled={refreshing}
              onClick={() => void load()}
              className="h-8 w-8 rounded-full inline-flex items-center justify-center bg-white/10 border border-white/15 text-white hover:bg-white/18 disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <Button size="sm" variant="primary" disabled={checking} onClick={() => void handleCheckUpdates()} title="Check GitHub Releases and PyPI for newer versions">
              <ArrowUpCircle className={`w-3.5 h-3.5 ${checking ? 'animate-pulse' : ''}`} />
              {checking ? 'Checking releases...' : 'Check for Updates'}
            </Button>
          </div>
        }
      />

      {/* Dedicated DuckDB Runtime Management */}
      {duckdbPkg && (
        <Panel>
          <PanelHeader
            title="DuckDB Runtime Management"
            subtitle="Auto-upgrade is disabled by policy. Any DuckDB version change requires admin approval, dependency pinning, and a worker restart."
            action={
              <div className="flex items-center gap-2">
                {duckdbPkg.latestVersion && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={isRuntimePackageCurrent(duckdbPkg.installedVersion, duckdbPkg.latestVersion)}
                    title={
                      isRuntimePackageCurrent(duckdbPkg.installedVersion, duckdbPkg.latestVersion)
                        ? 'Already up to date'
                        : 'Approve Upgrade'
                    }
                    onClick={() => {
                      setApproveTarget(duckdbPkg);
                      setTargetVersion(duckdbPkg.latestVersion ?? '');
                    }}
                  >
                    {isRuntimePackageCurrent(duckdbPkg.installedVersion, duckdbPkg.latestVersion)
                      ? <CheckCircle2 className="w-3.5 h-3.5" />
                      : <ArrowUpCircle className="w-3.5 h-3.5" />}
                    <span className="sr-only">
                      {isRuntimePackageCurrent(duckdbPkg.installedVersion, duckdbPkg.latestVersion)
                        ? 'Already up to date'
                        : 'Approve Upgrade'}
                    </span>
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={() => void handleRollback(duckdbPkg)} title="Restore the previous installed version">
                  <Undo2 className="w-3.5 h-3.5" />
                  <span className="sr-only">Rollback</span>
                </Button>
              </div>
            }
          />
          <div className="p-5 grid grid-cols-1 md:grid-cols-4 gap-5 text-sm">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Installed Version</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {duckdbPkg.installedVersion ?? 'Not installed'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Latest PyPI Release</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-violet-700 dark:text-violet-400">
                {duckdbPkg.latestVersion ?? 'Not checked'}
              </p>
              {duckdbPkg.releaseDate && (
                <p className="text-[11px] font-mono text-slate-400 mt-0.5">{duckdbPkg.releaseDate}</p>
              )}
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Status</p>
              <div className="mt-1.5">
                <StatusLabel status={duckdbPkg.compatibilityStatus} />
              </div>
              <p className="text-[11px] text-slate-400 mt-1">{duckdbPkg.compatibilityNote}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Official References</p>
              <div className="mt-1.5 flex flex-col gap-1 text-xs">
                <a
                  href={duckdbPkg.officialPackageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-400 hover:underline"
                >
                  PyPI Package <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href={duckdbPkg.documentationUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-400 hover:underline"
                >
                  DuckDB Docs <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
          {(duckdbPkg.releaseSummary || duckdbPkg.lastCheckError) && (
            <div className="px-5 pb-4 text-xs text-slate-500 dark:text-slate-400">
              {duckdbPkg.lastCheckError ? (
                <span className="text-amber-700 dark:text-amber-400 inline-flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5" /> {duckdbPkg.lastCheckError}
                </span>
              ) : (
                <span>Release notes: {duckdbPkg.releaseSummary}</span>
              )}
            </div>
          )}
        </Panel>
      )}

      {release && (
        <Panel>
          <PanelHeader
            title="Application Release"
            subtitle="Latest GitHub Release compared with the installed Meridian version."
          />
          <div className="p-5 grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
            <div>
              <p className="text-xs text-ink-muted">Installed version</p>
              <p className="mt-1 font-mono font-semibold">{release.currentVersion}</p>
            </div>
            <div>
              <p className="text-xs text-ink-muted">Latest release</p>
              <p className="mt-1 font-mono font-semibold text-violet-700 dark:text-violet-400">{release.latestVersion ?? 'Unavailable'}</p>
              {release.publishedAt && <p className="text-[11px] text-ink-muted mt-0.5">{formatDateTime(release.publishedAt)}</p>}
            </div>
            <div>
              <p className="text-xs text-ink-muted">Status</p>
              <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium" title={release.error ?? (release.updateAvailable ? 'Upgrade available' : 'Already up to date')}>
                {release.error ? <ShieldAlert className="w-3.5 h-3.5 text-amber-600" /> : release.updateAvailable ? <ArrowUpCircle className="w-3.5 h-3.5 text-violet-600" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                {release.error ? release.error : (
                  <span className="sr-only">{release.updateAvailable ? 'Upgrade available' : 'Already up to date'}</span>
                )}
              </p>
              {release.updateAvailable && release.htmlUrl && (
                <a href={release.htmlUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-violet-600 text-white text-xs font-medium hover:bg-violet-700">
                  <ArrowUpCircle className="w-3.5 h-3.5" />
                  Upgrade
                </a>
              )}
              {release.htmlUrl && (
                <a href={release.htmlUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-violet-700 dark:text-violet-400 hover:underline">
                  Release notes <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>
          {release.releaseNotes && <p className="px-5 pb-4 text-xs text-ink-muted whitespace-pre-wrap">{release.releaseNotes}</p>}
        </Panel>
      )}

      {/* SQL Extraction Drivers */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel>
          <PanelHeader
            title="SQL Extraction Drivers"
            subtitle="Connector bridges used by SQL Server, PostgreSQL, and relational sources."
            action={<Database className="w-4 h-4 text-slate-400" />}
          />
          <PackageTable
            rows={sqlDrivers}
            onApprove={(p) => {
              setApproveTarget(p);
              setTargetVersion(p.latestVersion ?? '');
            }}
            onRollback={handleRollback}
          />
        </Panel>

        <Panel>
          <PanelHeader
            title="Transformation Engines"
            subtitle="Vectorized columnar runtimes available inside the Pipeline Designer."
            action={<Cpu className="w-4 h-4 text-slate-400" />}
          />
          <PackageTable
            rows={engines}
            onApprove={(p) => {
              setApproveTarget(p);
              setTargetVersion(p.latestVersion ?? '');
            }}
            onRollback={handleRollback}
          />
        </Panel>
      </div>

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Runtime Update History"
            subtitle="Audit log of update checks, approvals, and rollbacks."
            searchValue={historyTable.search}
            onSearchChange={historyTable.onSearchChange}
            searchPlaceholder="Search update history..."
            viewMode={historyViewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setHistoryViewMode(mode === 'grid' ? 'grid' : 'table')}
          />
        }
        footer={
          <TablePagination
            page={historyTable.page}
            pageSize={historyTable.pageSize}
            totalItems={historyTable.filtered.length}
            onPageChange={historyTable.setPage}
            onPageSizeChange={historyTable.setPageSize}
            exportLabel="Export displayed update history"
            onExport={() =>
              downloadTableCsv(
                'runtime-update-history',
                ['ID', 'Package', 'Action', 'Status', 'Actor', 'Time', 'Message'],
                historyTable.pageRows.map((h) => [h.id, runtimeComponentDisplayName(h.packageName), h.action, h.status, h.actorEmail, h.createdAt, h.message]),
              )
            }
          />
        }
      >
        {historyViewMode === 'grid' ? (
          <TableEntityGrid>
            {historyTable.pageRows.map((h) => (
              <TableEntityGridCard
                key={h.id}
                title={runtimeComponentDisplayName(h.packageName)}
                subtitle={`#${h.id} · ${h.action.replace(/_/g, ' ')}`}
                status={<StatusLabel status={h.status} />}
                meta={<UserTag username={h.actorEmail} />}
              />
            ))}
          </TableEntityGrid>
        ) : (
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell className="w-[76px]" sortDir={historyTable.sortKey === 'id' ? historyTable.sortDir : null} onSort={() => historyTable.toggleSort('id')}>ID</TableHeaderCell>
              <TableHeaderCell sortDir={historyTable.sortKey === 'package' ? historyTable.sortDir : null} onSort={() => historyTable.toggleSort('package')}>Package</TableHeaderCell>
              <TableHeaderCell sortDir={historyTable.sortKey === 'action' ? historyTable.sortDir : null} onSort={() => historyTable.toggleSort('action')}>Action</TableHeaderCell>
              <TableHeaderCell sortDir={historyTable.sortKey === 'status' ? historyTable.sortDir : null} onSort={() => historyTable.toggleSort('status')}>Status</TableHeaderCell>
              <TableHeaderCell sortDir={historyTable.sortKey === 'actor' ? historyTable.sortDir : null} onSort={() => historyTable.toggleSort('actor')}>Actor</TableHeaderCell>
              <TableHeaderCell sortDir={historyTable.sortKey === 'createdAt' ? historyTable.sortDir : null} onSort={() => historyTable.toggleSort('createdAt')}>Time</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {historyTable.pageRows.length === 0 ? (
              <TableState colSpan={6}>No update history matches this search.</TableState>
            ) : historyTable.pageRows.map((h) => (
              <TableRow key={h.id}>
                <TableIdCell id={h.id} />
                <TableCell mono className="text-ink whitespace-nowrap">
                  {runtimeComponentDisplayName(h.packageName)}
                  {h.toVersion && <span className="text-ink-muted"> → {h.toVersion}</span>}
                </TableCell>
                <TableCell className="text-xs capitalize whitespace-nowrap">
                  {h.action.replace(/_/g, ' ')}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <StatusLabel status={h.status} />
                </TableCell>
                <TableCell className="whitespace-nowrap"><UserTag username={h.actorEmail} /></TableCell>
                <TableCell className="text-xs text-ink-muted whitespace-nowrap">{formatDateTime(h.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        )}
      </TableContainer>

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Plugin SDK & Registered Custom Plugins"
            subtitle="Extensible source, transformation, quality, destination, and utility plugins with version compatibility and deprecation policies."
            searchValue={pluginTable.search}
            onSearchChange={pluginTable.onSearchChange}
            searchPlaceholder="Search plugins..."
            viewMode={pluginViewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setPluginViewMode(mode === 'grid' ? 'grid' : 'table')}
          />
        }
        footer={
          <TablePagination
            page={pluginTable.page}
            pageSize={pluginTable.pageSize}
            totalItems={pluginTable.filtered.length}
            onPageChange={pluginTable.setPage}
            onPageSizeChange={pluginTable.setPageSize}
            exportLabel="Export displayed plugins"
            onExport={() =>
              downloadTableCsv(
                'registered-plugins',
                ['ID', 'Plugin', 'Category', 'Version', 'Min Engine', 'Modes', 'Compatibility'],
                pluginTable.pageRows.map((p) => [p.componentId, p.displayName, p.category, p.version, p.minEngineVersion, p.executionModes.join('; '), p.deprecated ? 'deprecated' : 'compatible']),
              )
            }
          />
        }
      >
        {pluginViewMode === 'grid' ? (
          <TableEntityGrid>
            {pluginTable.pageRows.map((p) => (
              <TableEntityGridCard
                key={`${p.componentId}@${p.version}`}
                title={p.displayName}
                subtitle={`${p.componentId} · v${p.version}`}
                status={<StatusLabel status={p.deprecated ? 'warning' : 'compatible'} />}
                meta={<p className="capitalize text-ink-muted">{p.category.replace(/_/g, ' ')}</p>}
              />
            ))}
          </TableEntityGrid>
        ) : (
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell className="w-[150px]" sortDir={pluginTable.sortKey === 'id' ? pluginTable.sortDir : null} onSort={() => pluginTable.toggleSort('id')}>ID</TableHeaderCell>
              <TableHeaderCell sortDir={pluginTable.sortKey === 'plugin' ? pluginTable.sortDir : null} onSort={() => pluginTable.toggleSort('plugin')}>Plugin</TableHeaderCell>
              <TableHeaderCell sortDir={pluginTable.sortKey === 'category' ? pluginTable.sortDir : null} onSort={() => pluginTable.toggleSort('category')}>Category</TableHeaderCell>
              <TableHeaderCell sortDir={pluginTable.sortKey === 'version' ? pluginTable.sortDir : null} onSort={() => pluginTable.toggleSort('version')}>Version / Engine</TableHeaderCell>
              <TableHeaderCell sortDir={pluginTable.sortKey === 'modes' ? pluginTable.sortDir : null} onSort={() => pluginTable.toggleSort('modes')}>Modes</TableHeaderCell>
              <TableHeaderCell sortDir={pluginTable.sortKey === 'compatibility' ? pluginTable.sortDir : null} onSort={() => pluginTable.toggleSort('compatibility')}>Compatibility</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {pluginTable.pageRows.length === 0 ? (
              <TableState colSpan={6}>No plugins match this search.</TableState>
            ) : pluginTable.pageRows.map((p) => (
              <TableRow key={`${p.componentId}@${p.version}`}>
                <TableIdCell id={p.componentId} prefix="" className="w-[150px] max-w-[180px] truncate" />
                <TableCell className="font-medium text-ink whitespace-nowrap">
                  {p.displayName}
                </TableCell>
                <TableCell className="text-xs capitalize text-ink-secondary whitespace-nowrap">
                  {p.category.replace(/_/g, ' ')}
                </TableCell>
                <TableCell mono className="text-xs text-ink-secondary whitespace-nowrap">
                  v{p.version} (min {p.minEngineVersion})
                </TableCell>
                <TableCell mono className="text-xs text-ink-muted whitespace-nowrap">
                  {p.executionModes.join(', ')}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <StatusLabel status={p.deprecated ? 'warning' : 'compatible'} />
                  {p.deprecated && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">{p.deprecationMessage}</p>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        )}
      </TableContainer>

      <Dialog
        open={Boolean(approveTarget)}
        title={`Approve Runtime Upgrade — ${approveTarget?.displayName ?? ''}`}
        description="Approved upgrades are pinned, installed into the inspected Python runtime, and the worker is restarted."
        onClose={() => setApproveTarget(null)}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleApproveUpgrade} className="space-y-4">
          <Field label="Target Version" htmlFor="rt-target-ver">
            <input
              id="rt-target-ver"
              required
              dir="ltr"
              className={`${inputClass} font-mono`}
              value={targetVersion}
              onChange={(e) => setTargetVersion(e.target.value)}
              placeholder={approveTarget?.latestVersion ?? 'e.g. latest verified'}
            />
          </Field>
          {approveTarget && approveTarget.availableVersions.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {approveTarget.availableVersions.slice(0, 6).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setTargetVersion(v)}
                  className="px-2 py-1 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 hover:border-violet-500 cursor-pointer"
                >
                  {v}
                </button>
              ))}
            </div>
          )}
          <Field label="Approval Note" htmlFor="rt-note">
            <textarea
              id="rt-note"
              rows={2}
              className={inputClass}
              value={approvalNote}
              onChange={(e) => setApprovalNote(e.target.value)}
              placeholder="Validated in staging against Parquet + SQL Server extraction suite."
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setApproveTarget(null)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit">
              Approve Target Pin
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

function PackageTable({
  rows,
  onApprove,
  onRollback,
}: {
  rows: RuntimePackageStatusDTO[];
  onApprove: (pkg: RuntimePackageStatusDTO) => void;
  onRollback: (pkg: RuntimePackageStatusDTO) => void;
}) {
  return (
    <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
      {rows.map((pkg) => (
        <div key={pkg.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{pkg.displayName}</p>
              <a
                href={pkg.officialPackageUrl}
                target="_blank"
                rel="noreferrer"
                className="text-slate-400 hover:text-violet-600"
                title={`Open ${pkg.pypiPackage} on PyPI`}
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            <div className="flex flex-wrap items-center gap-3 mt-2 text-xs font-mono">
              <span className="text-slate-600 dark:text-slate-300">
                Installed: <strong>{pkg.installedVersion ?? 'not installed'}</strong>
              </span>
              <span className="text-violet-700 dark:text-violet-400">
                Latest: <strong>{pkg.latestVersion ?? 'unchecked'}</strong>
              </span>
              <StatusLabel status={pkg.installationStatus} />
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {pkg.latestVersion && (
              <Button
                size="sm"
                variant="secondary"
                disabled={isRuntimePackageCurrent(pkg.installedVersion, pkg.latestVersion)}
                title={
                  isRuntimePackageCurrent(pkg.installedVersion, pkg.latestVersion)
                    ? 'Already up to date'
                    : `Upgrade ${pkg.displayName}`
                }
                onClick={() => onApprove(pkg)}
              >
                {isRuntimePackageCurrent(pkg.installedVersion, pkg.latestVersion)
                  ? <CheckCircle2 className="w-3.5 h-3.5" />
                  : <ArrowUpCircle className="w-3.5 h-3.5" />}
                <span className="sr-only">
                  {isRuntimePackageCurrent(pkg.installedVersion, pkg.latestVersion) ? 'Already up to date' : 'Upgrade'}
                </span>
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => onRollback(pkg)} title="Restore the previous installed version">
              <Undo2 className="w-3.5 h-3.5" />
              <span className="sr-only">Rollback</span>
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
