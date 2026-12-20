'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import type { QualityRuleDto, TenantDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, Dialog, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { INPUT_CLASS, LABEL_CLASS, SELECT_CLASS, TEXTAREA_CLASS } from '@/shared/ui/formStyles';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function QualityView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [rules, setRules] = useState<QualityRuleDto[]>([]);
  const [tenants, setTenants] = useState<TenantDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [tenantId, setTenantId] = useState('');
  const [name, setName] = useState('');
  const [dimension, setDimension] = useState('completeness');
  const [ruleType, setRuleType] = useState('not_null');
  const [targetTable, setTargetTable] = useState('');
  const [targetColumn, setTargetColumn] = useState('');
  const [expression, setExpression] = useState('');
  const [failureAction, setFailureAction] = useState('warn');

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const [qRes, tRes] = await Promise.all([
        apiRequest<{ rules: QualityRuleDto[] }>('/quality-rules'),
        apiRequest<{ tenants: TenantDto[] }>('/tenants'),
      ]);
      setRules(qRes.rules);
      setTenants(tRes.tenants);
      if (!tenantId && tRes.tenants[0]) {
        setTenantId(String(tRes.tenants[0].id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load quality rules.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiRequest('/quality-rules', {
        method: 'POST',
        body: JSON.stringify({
          tenantId: Number.parseInt(tenantId, 10),
          name,
          dimension,
          ruleType,
          targetTable,
          targetColumn: targetColumn || null,
          expression,
          failureAction,
        }),
      });
      setName('');
      setTargetTable('');
      setTargetColumn('');
      setExpression('');
      setOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create quality rule.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Data Quality Rules"
        description="Manage tenant-scoped completeness, uniqueness, validity, and freshness assertions via /api/v1/quality-rules."
        actions={
          firebaseUser ? (
            <>
              <Button onClick={() => void load()} disabled={loading}>
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
              <Button variant="primary" onClick={() => setOpen(true)} disabled={tenants.length === 0}>
                <Plus className="h-3.5 w-3.5" />
                Add Rule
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
          <Panel title={`Quality Rules (${rules.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Rule</th>
                    <th className="px-5 py-3 text-start">Dimension / Type</th>
                    <th className="px-5 py-3 text-start">Target</th>
                    <th className="px-5 py-3 text-start">Action on Fail</th>
                    <th className="px-5 py-3 text-start">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {rules.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading rules…' : 'No quality rules configured yet.'}
                      </td>
                    </tr>
                  ) : (
                    rules.map((r) => (
                      <tr key={r.id}>
                        <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                          {r.name}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {r.dimension} / {r.ruleType}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {r.targetTable}
                          {r.targetColumn ? `.${r.targetColumn}` : ''}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {r.failureAction}
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={r.lastStatus} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>

          <Dialog open={open} title="Create Quality Rule" onClose={() => setOpen(false)}>
            <form className="space-y-4" onSubmit={(e) => void handleCreate(e)}>
              <div>
                <label className={LABEL_CLASS}>Tenant</label>
                <select required value={tenantId} onChange={(e) => setTenantId(e.target.value)} className={SELECT_CLASS}>
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} — {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={LABEL_CLASS}>Rule Name</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Order ID Not Null" className={INPUT_CLASS} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Dimension</label>
                  <select value={dimension} onChange={(e) => setDimension(e.target.value)} className={SELECT_CLASS}>
                    <option value="completeness">completeness</option>
                    <option value="uniqueness">uniqueness</option>
                    <option value="validity">validity</option>
                    <option value="accuracy">accuracy</option>
                    <option value="consistency">consistency</option>
                    <option value="freshness">freshness</option>
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Rule Type</label>
                  <select value={ruleType} onChange={(e) => setRuleType(e.target.value)} className={SELECT_CLASS}>
                    <option value="not_null">not_null</option>
                    <option value="unique">unique</option>
                    <option value="range">range</option>
                    <option value="regex">regex</option>
                    <option value="row_count">row_count</option>
                    <option value="freshness">freshness</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Target Table</label>
                  <input required value={targetTable} onChange={(e) => setTargetTable(e.target.value)} placeholder="analytics.sales_orders" className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Target Column</label>
                  <input value={targetColumn} onChange={(e) => setTargetColumn(e.target.value)} placeholder="order_id" className={INPUT_CLASS} />
                </div>
              </div>
              <div>
                <label className={LABEL_CLASS}>Expression</label>
                <textarea required rows={2} value={expression} onChange={(e) => setExpression(e.target.value)} placeholder="order_id IS NOT NULL" className={TEXTAREA_CLASS} />
              </div>
              <div>
                <label className={LABEL_CLASS}>Failure Action</label>
                <select value={failureAction} onChange={(e) => setFailureAction(e.target.value)} className={SELECT_CLASS}>
                  <option value="warn">warn</option>
                  <option value="log">log</option>
                  <option value="quarantine">quarantine</option>
                  <option value="fail_pipeline">fail_pipeline</option>
                  <option value="notify">notify</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setOpen(false)}>Cancel</Button>
                <Button variant="primary" type="submit" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Rule'}
                </Button>
              </div>
            </form>
          </Dialog>
        </>
      )}
    </div>
  );
}
