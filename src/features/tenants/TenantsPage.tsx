import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_TENANTS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatNumber } from '../../shared/lib/format';
import type { TenantDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

export function TenantsPage() {
  const { isLiveMode, locale, globalSearch, notify, signIn, t } = useApp();
  const [tenants, setTenants] = useState<TenantDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    code: '',
    name: '',
    industry: 'Pharmaceutical',
    timezone: 'UTC',
    language: 'en',
    storageQuotaGb: 500,
    maxConcurrentPipelines: 10,
    retentionDays: 90,
    environment: 'production',
  });
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    if (!isLiveMode) {
      setTenants(DEMO_TENANTS);
      return;
    }
    setLoading(true);
    try {
      const data = await apiRequest<{ tenants: TenantDTO[] }>('/tenants');
      setTenants(data.tenants);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load tenants.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode]);

  const filtered = tenants.filter((item) => {
    if (statusFilter !== 'all' && item.status !== statusFilter) return false;
    const q = globalSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.code.toLowerCase().includes(q) ||
      item.industry.toLowerCase().includes(q)
    );
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLiveMode) {
      notify('Sign in with Google to create persistent tenants in PostgreSQL.', 'warning');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest('/tenants', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          storageQuotaGb: Number(form.storageQuotaGb),
          maxConcurrentPipelines: Number(form.maxConcurrentPipelines),
          retentionDays: Number(form.retentionDays),
        }),
      });
      notify(`Tenant ${form.code.toUpperCase()} created.`, 'success');
      setCreateOpen(false);
      setForm({ ...form, code: '', name: '' });
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create tenant.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (tenant: TenantDTO) => {
    if (!isLiveMode) {
      notify('Sign in with Google to update tenant status.', 'warning');
      return;
    }
    const nextStatus = tenant.status === 'active' ? 'inactive' : 'active';
    try {
      await apiRequest(`/tenants/${tenant.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      notify(`Tenant ${tenant.code} set to ${nextStatus}.`, 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update status.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t.nav.tenants}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Isolated organizations, storage quotas, concurrency limits, and retention policies.
          </p>
        </div>
        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          <Plus className="w-4 h-4" />
          New Tenant
        </Button>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
        {(['all', 'active', 'inactive'] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatusFilter(key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer capitalize ${
              statusFilter === key
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {key}
          </button>
        ))}
      </div>

      <Panel>
        {loading ? (
          <div className="px-6 py-12 text-center text-sm text-slate-500">{t.common.loading}</div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No tenants configured"
            description="Create your first organization tenant to isolate connections, metadata, and ETL pipelines."
            action={
              isLiveMode ? (
                <Button variant="primary" onClick={() => setCreateOpen(true)}>
                  Create Tenant
                </Button>
              ) : (
                <Button variant="primary" onClick={signIn}>
                  {t.signIn}
                </Button>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-start font-medium px-5 py-3">Organization</th>
                  <th className="text-start font-medium px-3 py-3">Industry / Env</th>
                  <th className="text-start font-medium px-3 py-3">Status</th>
                  <th className="text-end font-medium px-3 py-3">Connections</th>
                  <th className="text-end font-medium px-3 py-3">Pipelines</th>
                  <th className="text-end font-medium px-3 py-3">Quota</th>
                  <th className="text-end font-medium px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{item.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                        {item.code} · {item.timezone} · {item.language.toUpperCase()}
                      </p>
                    </td>
                    <td className="px-3 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                      {item.industry} · {item.environment}
                    </td>
                    <td className="px-3 py-3.5">
                      <StatusLabel status={item.status} />
                    </td>
                    <td className="px-3 py-3.5 text-end font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNumber(item.connectionCount ?? 0, locale)}
                    </td>
                    <td className="px-3 py-3.5 text-end font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNumber(item.pipelineCount ?? 0, locale)}
                    </td>
                    <td className="px-3 py-3.5 text-end font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                      {formatNumber(item.storageQuotaGb, locale)} GB
                    </td>
                    <td className="px-5 py-3.5 text-end">
                      <Button size="sm" variant="ghost" onClick={() => handleToggleStatus(item)}>
                        {item.status === 'active' ? 'Deactivate' : 'Activate'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Dialog
        open={createOpen}
        title="Create Tenant"
        description="Provision an isolated multi-tenant workspace persisted in PostgreSQL."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Tenant Code" htmlFor="tenant-code">
              <input
                id="tenant-code"
                required
                className={inputClass}
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="PHARMA_EU"
              />
            </Field>
            <Field label="Organization Name" htmlFor="tenant-name">
              <input
                id="tenant-name"
                required
                className={inputClass}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Nordic Pharma Group"
              />
            </Field>
            <Field label="Industry" htmlFor="tenant-industry">
              <input
                id="tenant-industry"
                className={inputClass}
                value={form.industry}
                onChange={(e) => setForm({ ...form, industry: e.target.value })}
              />
            </Field>
            <Field label="Timezone" htmlFor="tenant-tz">
              <input
                id="tenant-tz"
                className={inputClass}
                value={form.timezone}
                onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              />
            </Field>
            <Field label="Storage Quota (GB)" htmlFor="tenant-quota">
              <input
                id="tenant-quota"
                type="number"
                min={10}
                className={inputClass}
                value={form.storageQuotaGb}
                onChange={(e) => setForm({ ...form, storageQuotaGb: Number(e.target.value) })}
              />
            </Field>
            <Field label="Max Concurrent Pipelines" htmlFor="tenant-conc">
              <input
                id="tenant-conc"
                type="number"
                min={1}
                className={inputClass}
                value={form.maxConcurrentPipelines}
                onChange={(e) => setForm({ ...form, maxConcurrentPipelines: Number(e.target.value) })}
              />
            </Field>
            <Field label="Default Language" htmlFor="tenant-lang">
              <select
                id="tenant-lang"
                className={inputClass}
                value={form.language}
                onChange={(e) => setForm({ ...form, language: e.target.value })}
              >
                <option value="en">English (LTR)</option>
                <option value="fa">Persian (RTL)</option>
              </select>
            </Field>
            <Field label="Environment" htmlFor="tenant-env">
              <select
                id="tenant-env"
                className={inputClass}
                value={form.environment}
                onChange={(e) => setForm({ ...form, environment: e.target.value })}
              >
                <option value="production">Production</option>
                <option value="staging">Staging</option>
                <option value="test">Test</option>
                <option value="development">Development</option>
              </select>
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="primary" type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Create Tenant'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
