import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_QUALITY_RULES, DEMO_TENANTS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import type { QualityRuleDTO, TenantDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { QuarantinePage } from './QuarantinePage';
import { QualityReportsSection } from './QualityReportsSection';

export function QualityPage() {
  const { isLiveMode, notify, t } = useApp();
  const [activeTab, setActiveTab] = useState<'rules' | 'quarantine' | 'reports'>('rules');
  const [rules, setRules] = useState<QualityRuleDTO[]>(DEMO_QUALITY_RULES);
  const [tenants, setTenants] = useState<TenantDTO[]>(DEMO_TENANTS);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    tenantId: 1,
    name: '',
    dimension: 'completeness',
    ruleType: 'not_null',
    targetTable: '',
    targetColumn: '',
    expression: 'column IS NOT NULL',
    failureAction: 'warn',
  });

  const load = async () => {
    if (!isLiveMode) {
      setRules(DEMO_QUALITY_RULES);
      setTenants(DEMO_TENANTS);
      return;
    }
    try {
      const [rRes, tRes] = await Promise.all([
        apiRequest<{ rules: QualityRuleDTO[] }>('/quality-rules'),
        apiRequest<{ tenants: TenantDTO[] }>('/tenants'),
      ]);
      setRules(rRes.rules);
      setTenants(tRes.tenants);
      if (tRes.tenants[0]) setForm((prev) => ({ ...prev, tenantId: tRes.tenants[0].id }));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load rules.', 'error');
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLiveMode) {
      notify('Sign in with Google to save quality rules to PostgreSQL.', 'warning');
      return;
    }
    try {
      await apiRequest('/quality-rules', {
        method: 'POST',
        body: JSON.stringify({ ...form, tenantId: Number(form.tenantId) }),
      });
      notify(`Rule "${form.name}" created.`, 'success');
      setOpen(false);
      setForm({ ...form, name: '', targetTable: '', targetColumn: '' });
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create rule.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t.nav.quality}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Completeness, uniqueness, validity, freshness checks, and quarantine failure actions.
          </p>
        </div>
        {activeTab === 'rules' && (
          <Button variant="primary" onClick={() => setOpen(true)}>
            <Plus className="w-4 h-4" />
            New Rule
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
        {[
          { id: 'rules', label: 'Validation Rules' },
          { id: 'quarantine', label: 'Quarantined Records' },
          { id: 'reports', label: 'Quality Reports' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id as 'rules' | 'quarantine' | 'reports')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'quarantine' ? (
        <QuarantinePage embedded />
      ) : activeTab === 'reports' ? (
        <QualityReportsSection />
      ) : (
      <Panel>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="text-start font-medium px-5 py-3">Rule</th>
                <th className="text-start font-medium px-3 py-3">Dimension / Type</th>
                <th className="text-start font-medium px-3 py-3">Target</th>
                <th className="text-start font-medium px-3 py-3">On Failure</th>
                <th className="text-end font-medium px-5 py-3">Last Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {rules.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-xs text-slate-500">
                    No data quality rules defined yet.
                  </td>
                </tr>
              ) : (
                rules.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3.5">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100">{r.name}</p>
                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">{r.expression}</p>
                    </td>
                    <td className="px-3 py-3.5 text-xs text-slate-600 dark:text-slate-300 capitalize">
                      {r.dimension.replace(/_/g, ' ')} · {r.ruleType.replace(/_/g, ' ')}
                    </td>
                    <td className="px-3 py-3.5 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {r.targetTable}
                      {r.targetColumn ? `.${r.targetColumn}` : ''}
                    </td>
                    <td className="px-3 py-3.5 text-xs text-slate-600 dark:text-slate-300 capitalize">
                      {r.failureAction.replace(/_/g, ' ')}
                    </td>
                    <td className="px-5 py-3.5 text-end">
                      <StatusLabel status={r.lastStatus} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>
      )}

      <Dialog open={open} title="Create Data Quality Rule" onClose={() => setOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Tenant" htmlFor="qr-tenant">
              <select
                id="qr-tenant"
                className={inputClass}
                value={form.tenantId}
                onChange={(e) => setForm({ ...form, tenantId: Number(e.target.value) })}
              >
                {tenants.map((ten) => (
                  <option key={ten.id} value={ten.id}>
                    {ten.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Rule Name" htmlFor="qr-name">
              <input
                id="qr-name"
                required
                className={inputClass}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Dimension" htmlFor="qr-dim">
              <select
                id="qr-dim"
                className={inputClass}
                value={form.dimension}
                onChange={(e) => setForm({ ...form, dimension: e.target.value })}
              >
                {['completeness', 'uniqueness', 'validity', 'accuracy', 'consistency', 'freshness'].map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Failure Action" htmlFor="qr-action">
              <select
                id="qr-action"
                className={inputClass}
                value={form.failureAction}
                onChange={(e) => setForm({ ...form, failureAction: e.target.value })}
              >
                <option value="warn">Warn</option>
                <option value="fail_pipeline">Fail Pipeline</option>
                <option value="quarantine">Quarantine Invalid Rows</option>
                <option value="notify">Notify Owner</option>
              </select>
            </Field>
            <Field label="Target Table" htmlFor="qr-table">
              <input
                id="qr-table"
                required
                className={inputClass}
                value={form.targetTable}
                onChange={(e) => setForm({ ...form, targetTable: e.target.value })}
                placeholder="analytics_dw.dim_employee"
              />
            </Field>
            <Field label="Target Column" htmlFor="qr-col">
              <input
                id="qr-col"
                className={inputClass}
                value={form.targetColumn}
                onChange={(e) => setForm({ ...form, targetColumn: e.target.value })}
              />
            </Field>
          </div>
          <Field label="Validation Expression" htmlFor="qr-expr">
            <input
              id="qr-expr"
              required
              className={`${inputClass} font-mono text-xs`}
              value={form.expression}
              onChange={(e) => setForm({ ...form, expression: e.target.value })}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="primary" type="submit">
              Save Rule
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
