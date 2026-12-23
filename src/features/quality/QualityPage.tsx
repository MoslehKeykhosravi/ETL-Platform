import { useEffect, useState } from 'react';
import { Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_QUALITY_RULES, DEMO_TENANTS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import type { QualityRuleDTO, TenantDTO } from '../../shared/types/platform';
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
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { SectionHero } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { QuarantinePage } from './QuarantinePage';
import { QualityReportsSection } from './QualityReportsSection';

export function QualityPage() {
  const { isLiveMode, notify, t } = useApp();
  const [activeTab, setActiveTab] = useState<'rules' | 'quarantine' | 'reports'>('rules');
  const [rules, setRules] = useState<QualityRuleDTO[]>(() => (isLiveMode ? [] : DEMO_QUALITY_RULES));
  const [tenants, setTenants] = useState<TenantDTO[]>(() => (isLiveMode ? [] : DEMO_TENANTS));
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
    <div className="space-y-5">
      <SectionHero
        eyebrow="DATA QUALITY"
        title={t.nav.quality}
        description="Completeness, uniqueness, validity, freshness checks, and quarantine failure actions."
        countLabel={`${rules.length} rules`}
        icon={ShieldCheck}
      />

      <SegmentedTabs
        ariaLabel="Quality sections"
        value={activeTab}
        onChange={(tab) => setActiveTab(tab)}
        options={[
          { id: 'rules', label: 'Validation Rules', count: rules.length },
          { id: 'quarantine', label: 'Quarantined Records' },
          { id: 'reports', label: 'Quality Reports' },
        ]}
      />

      {activeTab === 'quarantine' ? (
        <QuarantinePage embedded />
      ) : activeTab === 'reports' ? (
        <QualityReportsSection />
      ) : (
        <TableContainer
          toolbar={
            <TableToolbar
              className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
              title="Validation Rules"
              subtitle="Completeness, uniqueness, validity, and freshness policies."
              actions={
                <>
                  <Button size="sm" variant="secondary" onClick={() => void load()}>
                    <RefreshCw className="w-3.5 h-3.5" />
                    Refresh
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
                    <Plus className="w-3.5 h-3.5" />
                    New Rule
                  </Button>
                </>
              }
            />
          }
        >
          {rules.length === 0 ? (
            <EmptyState
              title="No data quality rules defined yet"
              description="Add completeness, uniqueness, or validity rules to guard downstream datasets."
              icon={ShieldCheck}
              action={
                <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
                  New Rule
                </Button>
              }
            />
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell className="w-[76px]">ID</TableHeaderCell>
                  <TableHeaderCell>Rule</TableHeaderCell>
                  <TableHeaderCell>Dimension / Type</TableHeaderCell>
                  <TableHeaderCell>Target</TableHeaderCell>
                  <TableHeaderCell>On Failure</TableHeaderCell>
                  <TableHeaderCell align="end">Last Result</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {rules.map((r) => (
                  <TableRow key={r.id}>
                    <TableIdCell id={r.id} />
                    <TableCell className="max-w-[260px]">
                      <p className="text-[13px] font-medium text-ink truncate">{r.name}</p>
                      <p className="text-[11px] font-mono text-ink-muted mt-0.5 truncate">{r.expression}</p>
                    </TableCell>
                    <TableCell className="text-xs capitalize whitespace-nowrap">
                      {r.dimension.replace(/_/g, ' ')} · {r.ruleType.replace(/_/g, ' ')}
                    </TableCell>
                    <TableCell mono className="text-ink-muted whitespace-nowrap">
                      {r.targetTable}
                      {r.targetColumn ? `.${r.targetColumn}` : ''}
                    </TableCell>
                    <TableCell className="text-xs capitalize whitespace-nowrap">
                      {r.failureAction.replace(/_/g, ' ')}
                    </TableCell>
                    <TableCell align="end" className="whitespace-nowrap">
                      <StatusLabel status={r.lastStatus} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TableContainer>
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
