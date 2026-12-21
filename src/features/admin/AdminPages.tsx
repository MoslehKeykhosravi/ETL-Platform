import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_AUDIT, DEMO_USERS, DEMO_WORKERS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type { WorkerHeartbeatDTO } from '../../shared/lib/phase4-ops';
import type { AuditLogDTO, UserDTO, UserRole } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { QuotasBenchmarksSection } from './QuotasBenchmarksSection';

const ROLES: UserRole[] = [
  'platform_admin',
  'tenant_admin',
  'data_engineer',
  'operator',
  'data_analyst',
  'data_steward',
  'auditor',
];

export function UsersRolesPage() {
  const { isLiveMode, locale, notify, t } = useApp();
  const [users, setUsers] = useState<UserDTO[]>(DEMO_USERS);

  const load = async () => {
    if (!isLiveMode) {
      setUsers(DEMO_USERS);
      return;
    }
    try {
      const res = await apiRequest<{ users: UserDTO[] }>('/users');
      setUsers(res.users);
    } catch {
      setUsers([]);
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode]);

  const handleRoleChange = async (userId: number, role: UserRole) => {
    if (!isLiveMode) {
      notify('Sign in with Google to update RBAC roles in PostgreSQL.', 'warning');
      return;
    }
    try {
      await apiRequest(`/users/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      notify(`Updated user role to ${role}.`, 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Role update denied.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t.nav.iam}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Firebase-authenticated identities mapped to 7-tier enterprise RBAC roles in PostgreSQL.
        </p>
      </div>
      <Panel>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="text-start font-medium px-5 py-3">User</th>
                <th className="text-start font-medium px-3 py-3">Role</th>
                <th className="text-start font-medium px-3 py-3">Status</th>
                <th className="text-end font-medium px-5 py-3">Last Login</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-5 py-3.5">
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                      {u.displayName || u.email}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500">{u.email}</p>
                  </td>
                  <td className="px-3 py-3.5">
                    <select
                      aria-label={`Role for ${u.email}`}
                      value={u.role}
                      onChange={(e) => handleRoleChange(u.id, e.target.value as UserRole)}
                      className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs text-slate-800 dark:text-slate-100"
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-3.5">
                    <StatusLabel status={u.status} />
                  </td>
                  <td className="px-5 py-3.5 text-end text-xs tabular-nums text-slate-500">
                    {formatDateTime(u.lastLoginAt, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

export function SecurityAuditPage() {
  const { isLiveMode, locale, t } = useApp();
  const [events, setEvents] = useState<AuditLogDTO[]>(DEMO_AUDIT);

  useEffect(() => {
    if (!isLiveMode) {
      setEvents(DEMO_AUDIT);
      return;
    }
    apiRequest<{ events: AuditLogDTO[] }>('/audit')
      .then((res) => setEvents(res.events))
      .catch(() => setEvents([]));
  }, [isLiveMode]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t.nav.security}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Immutable security and governance audit trail stored in PostgreSQL audit_logs.
        </p>
      </div>
      <Panel>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="text-start font-medium px-5 py-3">Timestamp</th>
                <th className="text-start font-medium px-3 py-3">Actor</th>
                <th className="text-start font-medium px-3 py-3">Action</th>
                <th className="text-start font-medium px-3 py-3">Resource</th>
                <th className="text-start font-medium px-5 py-3">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {events.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-xs text-slate-500">
                    No audit events recorded yet.
                  </td>
                </tr>
              ) : (
                events.map((evt) => (
                  <tr key={evt.id}>
                    <td className="px-5 py-3 font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTime(evt.timestamp, locale)}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-700 dark:text-slate-300">
                      {evt.actorEmail}
                    </td>
                    <td className="px-3 py-3 font-mono text-xs text-slate-900 dark:text-slate-100">
                      {evt.action}
                    </td>
                    <td className="px-3 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {evt.resourceType}:{evt.resourceId}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                      {evt.summary}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

export function InfrastructurePage() {
  const { isLiveMode, infrastructure, locale, t } = useApp();
  const [workers, setWorkers] = useState<WorkerHeartbeatDTO[]>(DEMO_WORKERS);
  const [loadingWorkers, setLoadingWorkers] = useState(false);

  const loadWorkers = useCallback(async () => {
    if (!isLiveMode) {
      setWorkers(DEMO_WORKERS);
      return;
    }
    setLoadingWorkers(true);
    try {
      const res = await apiRequest<{ workers: WorkerHeartbeatDTO[] }>('/workers');
      setWorkers(res.workers);
    } catch {
      setWorkers([]);
    } finally {
      setLoadingWorkers(false);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void loadWorkers();
  }, [loadWorkers]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t.nav.infrastructure}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Transparent architectural plane health and live Python Data Plane worker heartbeat registry.
        </p>
      </div>
      <Panel title="Service & Integration Matrix">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="text-start font-medium px-5 py-3">Component</th>
                <th className="text-start font-medium px-3 py-3">Plane</th>
                <th className="text-start font-medium px-3 py-3">Configuration</th>
                <th className="text-start font-medium px-3 py-3">Detail</th>
                <th className="text-end font-medium px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {infrastructure.map((svc) => (
                <tr key={svc.id}>
                  <td className="px-5 py-3.5 text-xs font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {svc.name}
                  </td>
                  <td className="px-3 py-3.5 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {svc.plane}
                  </td>
                  <td className="px-3 py-3.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {svc.configuredVia}
                  </td>
                  <td className="px-3 py-3.5 text-xs text-slate-600 dark:text-slate-400">{svc.detail}</td>
                  <td className="px-5 py-3.5 text-end">
                    <StatusLabel status={svc.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="Worker Heartbeat Registry"
        subtitle="Workers register via POST /api/v1/workers/heartbeat using ETL_WORKER_API_TOKEN (online <= 90s, stale <= 5m)."
        action={
          <Button variant="secondary" size="sm" onClick={loadWorkers} disabled={loadingWorkers}>
            <RefreshCw className={`w-3.5 h-3.5 ${loadingWorkers ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="text-start font-medium px-5 py-3">Worker</th>
                <th className="text-start font-medium px-3 py-3">Health</th>
                <th className="text-start font-medium px-3 py-3">Version / Queue</th>
                <th className="text-start font-medium px-3 py-3">Load</th>
                <th className="text-start font-medium px-3 py-3">Capabilities</th>
                <th className="text-end font-medium px-5 py-3">Last Heartbeat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {workers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-500">
                    No workers have reported a heartbeat yet. Point Python workers to POST /api/v1/workers/heartbeat with ETL_WORKER_API_TOKEN.
                  </td>
                </tr>
              ) : (
                workers.map((w) => (
                  <tr key={w.workerId}>
                    <td className="px-5 py-3.5">
                      <p className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100">
                        {w.workerId}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500">{w.hostname}</p>
                    </td>
                    <td className="px-3 py-3.5">
                      <StatusLabel status={w.health} />
                    </td>
                    <td className="px-3 py-3.5 text-xs text-slate-600 dark:text-slate-400">
                      <span className="font-mono">v{w.version}</span>
                      <span className="text-slate-400 mx-1.5">/</span>
                      <span className="font-mono">{w.queue}</span>
                    </td>
                    <td className="px-3 py-3.5 text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      <div>{w.activeJobs} active job{w.activeJobs === 1 ? '' : 's'}</div>
                      <div className="text-[11px] text-slate-500">
                        CPU {w.cpuPercent.toFixed(1)}% · {Math.round(w.memoryMb)} MB
                      </div>
                    </td>
                    <td className="px-3 py-3.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {w.capabilities.join(', ') || '—'}
                    </td>
                    <td className="px-5 py-3.5 text-end text-xs tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTime(w.lastHeartbeatAt, locale)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>
      <QuotasBenchmarksSection />
    </div>
  );
}

export function SettingsPage() {
  const { isLiveMode, notify, t } = useApp();
  const [form, setForm] = useState({
    defaultBatchSize: 50000,
    defaultConcurrency: 4,
    defaultRetryCount: 3,
    executionTimeoutSeconds: 3600,
    logRetentionDays: 90,
    defaultTimezone: 'UTC',
  });

  useEffect(() => {
    if (!isLiveMode) return;
    apiRequest<{ settings: Record<string, Record<string, unknown>> }>('/settings')
      .then((res) => {
        const defaults = res.settings?.['etl_defaults'];
        if (defaults) {
          setForm((prev) => ({
            ...prev,
            defaultBatchSize: Number(defaults.defaultBatchSize ?? prev.defaultBatchSize),
            defaultConcurrency: Number(defaults.defaultConcurrency ?? prev.defaultConcurrency),
            defaultRetryCount: Number(defaults.defaultRetryCount ?? prev.defaultRetryCount),
            executionTimeoutSeconds: Number(defaults.executionTimeoutSeconds ?? prev.executionTimeoutSeconds),
            logRetentionDays: Number(defaults.logRetentionDays ?? prev.logRetentionDays),
            defaultTimezone: String(defaults.defaultTimezone ?? prev.defaultTimezone),
          }));
        }
      })
      .catch(() => {});
  }, [isLiveMode]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLiveMode) {
      notify('Sign in with Google to persist platform settings in PostgreSQL.', 'warning');
      return;
    }
    try {
      await apiRequest('/settings/etl_defaults', {
        method: 'PUT',
        body: JSON.stringify({ category: 'execution', valueJson: form }),
      });
      notify('Platform defaults persisted to PostgreSQL.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t.nav.settings}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Default batch sizing, retry policies, retention windows, and localization settings.
        </p>
      </div>
      <Panel title="ETL Execution Defaults">
        <form onSubmit={handleSave} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Field label="Default Batch Size" htmlFor="st-batch">
              <input
                id="st-batch"
                type="number"
                className={inputClass}
                value={form.defaultBatchSize}
                onChange={(e) => setForm({ ...form, defaultBatchSize: Number(e.target.value) })}
              />
            </Field>
            <Field label="Default Concurrency" htmlFor="st-conc">
              <input
                id="st-conc"
                type="number"
                className={inputClass}
                value={form.defaultConcurrency}
                onChange={(e) => setForm({ ...form, defaultConcurrency: Number(e.target.value) })}
              />
            </Field>
            <Field label="Retry Policy Attempts" htmlFor="st-retry">
              <input
                id="st-retry"
                type="number"
                className={inputClass}
                value={form.defaultRetryCount}
                onChange={(e) => setForm({ ...form, defaultRetryCount: Number(e.target.value) })}
              />
            </Field>
            <Field label="Execution Timeout (s)" htmlFor="st-timeout">
              <input
                id="st-timeout"
                type="number"
                className={inputClass}
                value={form.executionTimeoutSeconds}
                onChange={(e) => setForm({ ...form, executionTimeoutSeconds: Number(e.target.value) })}
              />
            </Field>
            <Field label="Log Retention (Days)" htmlFor="st-ret">
              <input
                id="st-ret"
                type="number"
                className={inputClass}
                value={form.logRetentionDays}
                onChange={(e) => setForm({ ...form, logRetentionDays: Number(e.target.value) })}
              />
            </Field>
            <Field label="Default Timezone" htmlFor="st-tz">
              <input
                id="st-tz"
                className={inputClass}
                value={form.defaultTimezone}
                onChange={(e) => setForm({ ...form, defaultTimezone: e.target.value })}
              />
            </Field>
          </div>
          <div className="flex justify-end pt-2">
            <Button variant="primary" type="submit">
              {t.common.save}
            </Button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
