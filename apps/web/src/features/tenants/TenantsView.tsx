'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Pencil, Plus, RefreshCw } from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import type { TenantDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, Dialog, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { INPUT_CLASS, LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/formStyles';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function TenantsView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [tenants, setTenants] = useState<TenantDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('Pharmaceutical');
  const [environment, setEnvironment] = useState('production');
  const [language, setLanguage] = useState<'en' | 'fa'>('en');

  const [editing, setEditing] = useState<TenantDto | null>(null);
  const [editName, setEditName] = useState('');
  const [editIndustry, setEditIndustry] = useState('');
  const [editEnvironment, setEditEnvironment] = useState('production');
  const [editLanguage, setEditLanguage] = useState<'en' | 'fa'>('en');
  const [editQuotaGb, setEditQuotaGb] = useState('500');
  const [editMaxPipelines, setEditMaxPipelines] = useState('10');
  const [editSaving, setEditSaving] = useState(false);

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ tenants: TenantDto[] }>('/tenants');
      setTenants(data.tenants);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tenants.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiRequest('/tenants', {
        method: 'POST',
        body: JSON.stringify({ code, name, industry, environment, language }),
      });
      setCode('');
      setName('');
      setOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create tenant.');
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (tenant: TenantDto) => {
    setEditing(tenant);
    setEditName(tenant.name);
    setEditIndustry(tenant.industry);
    setEditEnvironment(tenant.environment);
    setEditLanguage(tenant.language);
    setEditQuotaGb(String(tenant.storageQuotaGb));
    setEditMaxPipelines(String(tenant.maxConcurrentPipelines));
  };

  const handleEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setEditSaving(true);
    setError(null);
    try {
      await apiRequest(`/tenants/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName,
          industry: editIndustry,
          environment: editEnvironment,
          language: editLanguage,
          storageQuotaGb: Number.parseInt(editQuotaGb, 10),
          maxConcurrentPipelines: Number.parseInt(editMaxPipelines, 10),
        }),
      });
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update tenant.');
    } finally {
      setEditSaving(false);
    }
  };

  const toggleStatus = async (tenant: TenantDto) => {
    const nextStatus = tenant.status === 'active' ? 'inactive' : 'active';
    setError(null);
    try {
      await apiRequest(`/tenants/${tenant.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update tenant status.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Multi-Tenancy"
        title="Tenants & Workspaces"
        description="Manage isolated tenant environments, quotas, and status controls via /api/v1/tenants."
        actions={
          firebaseUser ? (
            <>
              <Button onClick={() => void load()} disabled={loading}>
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
              <Button variant="primary" onClick={() => setOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                New Tenant
              </Button>
            </>
          ) : null
        }
      />

      {authLoading ? (
        <div className="text-sm text-slate-500">Checking authentication session…</div>
      ) : !firebaseUser ? (
        <AuthRequiredState />
      ) : (
        <>
          {error && <ErrorBanner message={error} />}
          <Panel title={`Workspaces (${tenants.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Code</th>
                    <th className="px-5 py-3 text-start">Name</th>
                    <th className="px-5 py-3 text-start">Industry</th>
                    <th className="px-5 py-3 text-start">Environment</th>
                    <th className="px-5 py-3 text-start">Quota</th>
                    <th className="px-5 py-3 text-start">Status</th>
                    <th className="px-5 py-3 text-end">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {tenants.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading tenants…' : 'No tenants accessible for your account.'}
                      </td>
                    </tr>
                  ) : (
                    tenants.map((t) => (
                      <tr key={t.id}>
                        <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {t.code}
                        </td>
                        <td className="px-5 py-3 text-slate-800 dark:text-slate-200">{t.name}</td>
                        <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {t.industry}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {t.environment}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 tabular-nums dark:text-slate-400">
                          {t.storageQuotaGb} GB
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={t.status} />
                        </td>
                        <td className="px-5 py-3 text-end">
                          <div className="inline-flex items-center gap-1.5">
                            <Button size="sm" onClick={() => openEdit(t)}>
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </Button>
                            <Button size="sm" onClick={() => void toggleStatus(t)}>
                              {t.status === 'active' ? 'Deactivate' : 'Activate'}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>

          <Dialog
            open={open}
            title="Create Tenant Workspace"
            description="Requires platform_admin permission. Creator is automatically added to tenant_users."
            onClose={() => setOpen(false)}
          >
            <form className="space-y-4" onSubmit={(e) => void handleCreate(e)}>
              <div>
                <label className={LABEL_CLASS}>Tenant Code</label>
                <input
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="ACME_PHARMA"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Acme Pharmaceutical"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Industry</label>
                  <input
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Environment</label>
                  <select
                    value={environment}
                    onChange={(e) => setEnvironment(e.target.value)}
                    className={SELECT_CLASS}
                  >
                    <option value="development">development</option>
                    <option value="test">test</option>
                    <option value="staging">staging</option>
                    <option value="production">production</option>
                  </select>
                </div>
              </div>
              <div>
                <label className={LABEL_CLASS}>Default Language</label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as 'en' | 'fa')}
                  className={SELECT_CLASS}
                >
                  <option value="en">English (LTR)</option>
                  <option value="fa">Persian (RTL)</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setOpen(false)}>Cancel</Button>
                <Button variant="primary" type="submit" disabled={saving}>
                  {saving ? 'Creating…' : 'Create Tenant'}
                </Button>
              </div>
            </form>
          </Dialog>

          <Dialog
            open={editing !== null}
            title={editing ? `Edit ${editing.code}` : 'Edit Tenant'}
            description="Update workspace metadata, environment, language, and quotas."
            onClose={() => setEditing(null)}
          >
            <form className="space-y-4" onSubmit={(e) => void handleEdit(e)}>
              <div>
                <label className={LABEL_CLASS}>Name</label>
                <input
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Industry</label>
                  <input
                    required
                    value={editIndustry}
                    onChange={(e) => setEditIndustry(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Environment</label>
                  <select
                    value={editEnvironment}
                    onChange={(e) => setEditEnvironment(e.target.value)}
                    className={SELECT_CLASS}
                  >
                    <option value="development">development</option>
                    <option value="test">test</option>
                    <option value="staging">staging</option>
                    <option value="production">production</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Storage Quota (GB)</label>
                  <input
                    type="number"
                    min={10}
                    max={100000}
                    required
                    value={editQuotaGb}
                    onChange={(e) => setEditQuotaGb(e.target.value)}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Max Concurrent Pipelines</label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    required
                    value={editMaxPipelines}
                    onChange={(e) => setEditMaxPipelines(e.target.value)}
                    className={`${INPUT_CLASS} font-mono tabular-nums`}
                  />
                </div>
              </div>
              <div>
                <label className={LABEL_CLASS}>Default Language</label>
                <select
                  value={editLanguage}
                  onChange={(e) => setEditLanguage(e.target.value as 'en' | 'fa')}
                  className={SELECT_CLASS}
                >
                  <option value="en">English (LTR)</option>
                  <option value="fa">Persian (RTL)</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setEditing(null)}>Cancel</Button>
                <Button variant="primary" type="submit" disabled={editSaving}>
                  {editSaving ? 'Saving…' : 'Save Changes'}
                </Button>
              </div>
            </form>
          </Dialog>
        </>
      )}
    </div>
  );
}
