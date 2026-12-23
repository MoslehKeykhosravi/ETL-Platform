import { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import {
  DEMO_RUNTIME_HISTORY,
  DEMO_RUNTIME_NOTIFICATIONS,
  DEMO_RUNTIME_PACKAGES_PREVIEW,
} from '../../shared/api/demo-seed-enterprise';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type {
  RuntimeNotificationDTO,
  RuntimePackageStatusDTO,
  RuntimeUpdateHistoryDTO,
} from '../../shared/types/enterprise';
import { Button } from '../../shared/ui/Button';
import {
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
import { Dialog } from '../../shared/ui/Dialog';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import { DEMO_PLUGINS } from '../../shared/api/demo-seed-phase11';
import { Panel, PanelHeader } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

export function RuntimeComponentsPage() {
  const { isLiveMode, notify } = useApp();
  const [packages, setPackages] = useState<RuntimePackageStatusDTO[]>([]);
  const [history, setHistory] = useState<RuntimeUpdateHistoryDTO[]>([]);
  const [notifications, setNotifications] = useState<RuntimeNotificationDTO[]>([]);
  const [pythonVersion, setPythonVersion] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [approveTarget, setApproveTarget] = useState<RuntimePackageStatusDTO | null>(null);
  const [targetVersion, setTargetVersion] = useState('');
  const [approvalNote, setApprovalNote] = useState('');

  const load = async () => {
    if (!isLiveMode) {
      setPackages(DEMO_RUNTIME_PACKAGES_PREVIEW);
      setHistory(DEMO_RUNTIME_HISTORY);
      setNotifications(DEMO_RUNTIME_NOTIFICATIONS);
      setPythonVersion(null);
      return;
    }
    try {
      const [pkgRes, notifRes] = await Promise.all([
        apiRequest<{
          pythonVersion: string | null;
          packages: RuntimePackageStatusDTO[];
          history: RuntimeUpdateHistoryDTO[];
        }>('/runtime/packages'),
        apiRequest<{ notifications: RuntimeNotificationDTO[] }>('/runtime/notifications'),
      ]);
      setPythonVersion(pkgRes.pythonVersion);
      setPackages(pkgRes.packages);
      setHistory(pkgRes.history);
      setNotifications(notifRes.notifications);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load runtime status.', 'error');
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
      const res = await apiRequest<{
        pythonVersion: string | null;
        packages: RuntimePackageStatusDTO[];
      }>('/runtime/check-updates', { method: 'POST', body: JSON.stringify({}) });
      setPythonVersion(res.pythonVersion);
      setPackages(res.packages);
      notify('Completed live PyPI metadata check for all tracked runtime packages.', 'success');
      await load();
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
        `Upgrade plan approved for ${approveTarget.pypiPackage} → ${targetVersion}. Restart Python worker after pinning dependency.`,
        'success',
      );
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
      notify(`Rollback request logged for ${pkg.pypiPackage}.`, 'info');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Rollback request failed.', 'error');
    }
  };

  const handleNotifStatus = async (id: number, status: 'reviewed' | 'dismissed') => {
    if (!isLiveMode) {
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, status } : n)));
      return;
    }
    try {
      await apiRequest(`/runtime/notifications/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update notification.', 'error');
    }
  };

  const duckdbPkg = packages.find((p) => p.id === 'duckdb');
  const sqlDrivers = packages.filter((p) => p.group === 'sql_driver');
  const engines = packages.filter((p) => p.group === 'transformation_engine');
  const unreadCount = notifications.filter((n) => n.status === 'unread').length;

  return (
    <div className="space-y-6">
      <section className="gradian-section-banner rounded-[var(--gradian-radius-hero)] px-6 py-5 sm:px-7 sm:py-6 text-white soft-surface-card border border-white/[0.06]">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-white/60">
              DATA PLANE RUNTIME
            </p>
            <h2 className="text-xl sm:text-[22px] font-semibold tracking-tight text-white leading-tight truncate">
              Runtime &amp; Components
            </h2>
            <p className="text-xs sm:text-[13px] text-white/65 max-w-2xl leading-relaxed">
              Live driver and transformation engine inventory inspected from the Python runtime and PyPI metadata API.
              {pythonVersion ? ` Python ${pythonVersion}.` : ''}
            </p>
          </div>
          <Button size="sm" variant="primary" disabled={checking} onClick={() => void handleCheckUpdates()}>
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Checking PyPI...' : 'Check for Updates'}
          </Button>
        </div>
      </section>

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
                    onClick={() => {
                      setApproveTarget(duckdbPkg);
                      setTargetVersion(duckdbPkg.latestVersion ?? '');
                    }}
                  >
                    Approve Upgrade
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={() => void handleRollback(duckdbPkg)}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  Log Rollback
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

      {/* Update Notification Center + History */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Panel>
          <PanelHeader
            title={`Update Notification Center (${unreadCount} unread)`}
            subtitle="New package releases detected during live PyPI metadata checks."
            action={<Bell className="w-4 h-4 text-slate-400" />}
          />
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {notifications.length === 0 ? (
              <p className="p-5 text-xs text-slate-500">No update notifications recorded.</p>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {n.packageName}{' '}
                      <span className="font-mono text-xs text-violet-700 dark:text-violet-400">
                        {n.installedVersion ?? 'not installed'} → {n.latestVersion}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{n.releaseNotes}</p>
                    <p className="text-[11px] font-mono text-slate-400 mt-1">
                      {n.releaseDate ? `Released ${n.releaseDate} · ` : ''}
                      Status: {n.status}
                    </p>
                  </div>
                  {n.status === 'unread' && (
                    <div className="flex items-center gap-1 shrink-0">
                      <Button size="sm" variant="secondary" onClick={() => void handleNotifStatus(n.id, 'reviewed')}>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Review
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void handleNotifStatus(n.id, 'dismissed')}>
                        Dismiss
                      </Button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </Panel>

        <TableContainer
          toolbar={
            <TableToolbar
              className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
              title="Runtime Update History"
              subtitle="Audit log of update checks, approvals, and rollbacks."
            />
          }
        >
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell className="w-[76px]">ID</TableHeaderCell>
                <TableHeaderCell>Package</TableHeaderCell>
                <TableHeaderCell>Action</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Actor / Time</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {history.map((h) => (
                <TableRow key={h.id}>
                  <TableIdCell id={h.id} />
                  <TableCell mono className="text-ink whitespace-nowrap">
                    {h.packageName}
                    {h.toVersion && <span className="text-ink-muted"> → {h.toVersion}</span>}
                  </TableCell>
                  <TableCell className="text-xs capitalize whitespace-nowrap">
                    {h.action.replace(/_/g, ' ')}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <StatusLabel status={h.status} />
                  </TableCell>
                  <TableCell className="text-xs text-ink-muted whitespace-nowrap">
                    {h.actorEmail}
                    <p className="font-mono text-[10px]">{formatDateTime(h.createdAt)}</p>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </div>

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Plugin SDK & Registered Custom Plugins"
            subtitle="Extensible source, transformation, quality, destination, and utility plugins with version compatibility and deprecation policies."
          />
        }
      >
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell className="w-[150px]">ID</TableHeaderCell>
              <TableHeaderCell>Plugin</TableHeaderCell>
              <TableHeaderCell>Category</TableHeaderCell>
              <TableHeaderCell>Version / Engine</TableHeaderCell>
              <TableHeaderCell>Modes</TableHeaderCell>
              <TableHeaderCell>Compatibility</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {DEMO_PLUGINS.map((p) => (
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
      </TableContainer>

      <Dialog
        open={Boolean(approveTarget)}
        title={`Approve Runtime Upgrade — ${approveTarget?.displayName ?? ''}`}
        description="This records an approved version pin for deployment. Active workers are never auto-upgraded."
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
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{pkg.description}</p>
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
              <Button size="sm" variant="secondary" onClick={() => onApprove(pkg)}>
                Upgrade
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => onRollback(pkg)} title="Log rollback">
              <RotateCcw className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
