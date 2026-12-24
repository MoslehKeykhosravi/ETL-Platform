import { useEffect, useMemo, useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_QUALITY_RULES, DEMO_TENANTS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { useTableState } from '../../shared/lib/use-table-state';
import type { QualityRuleDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import {
  AddActionButton,
  RefreshIconButton,
  SegmentedTabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableEntityGrid,
  TableEntityGridCard,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TablePagination,
  TableRow,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { useTableFilters } from '../../shared/ui/TableFilter';
import { QuarantinePage } from './QuarantinePage';
import { QualityReportsSection } from './QualityReportsSection';

export function QualityPage() {
  const { isLiveMode, notify, t, can, activeTenantId, accessibleTenants } = useApp();
  const canWrite = can('quality:write');
  const tenants = isLiveMode
    ? accessibleTenants.filter((tenant) => activeTenantId === 'all' || tenant.id === activeTenantId)
    : DEMO_TENANTS;
  const [activeTab, setActiveTab] = useState<'rules' | 'quarantine' | 'reports'>('rules');
  const [rules, setRules] = useState<QualityRuleDTO[]>(() => (isLiveMode ? [] : DEMO_QUALITY_RULES));
  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const ruleFilterDefs = useMemo(
    () => [
      { id: 'id', label: 'ID', type: 'number' as const, accessor: (r: QualityRuleDTO) => r.id },
      { id: 'name', label: 'Rule', type: 'text' as const, accessor: (r: QualityRuleDTO) => r.name },
      { id: 'dimension', label: 'Dimension', accessor: (r: QualityRuleDTO) => r.dimension },
      { id: 'failure', label: 'On Failure', accessor: (r: QualityRuleDTO) => r.failureAction },
      { id: 'status', label: 'Last Result', accessor: (r: QualityRuleDTO) => r.lastStatus },
    ],
    [],
  );
  const ruleFilters = useTableFilters(rules, ruleFilterDefs);

  const rulesTable = useTableState<
    QualityRuleDTO,
    'id' | 'code' | 'name' | 'dimension' | 'target' | 'failure' | 'status'
  >({
    rows: ruleFilters.filteredRows,
    searchText: (rule) =>
      `${rule.id} ${rule.pipelineCode ?? ''} ${rule.name} ${rule.dimension} ${rule.ruleType} ${rule.targetTable} ${rule.targetColumn ?? ''} ${rule.expression} ${rule.failureAction} ${rule.lastStatus}`,
    sortValue: (rule, key) => {
      if (key === 'id') return rule.id;
      if (key === 'code') return rule.pipelineCode ?? '';
      if (key === 'dimension') return `${rule.dimension}${rule.ruleType}`;
      if (key === 'target') return rule.targetTable;
      if (key === 'failure') return rule.failureAction;
      if (key === 'status') return rule.lastStatus;
      return rule.name;
    },
    initialSort: 'id',
  });
  const [form, setForm] = useState({
    tenantId: tenants[0]?.id ?? 1,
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
      return;
    }
    try {
      const tenantQuery = typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
      const rRes = await apiRequest<{ rules: QualityRuleDTO[] }>(`/quality-rules${tenantQuery}`);
      setRules(rRes.rules);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load rules.', 'error');
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode, activeTenantId]);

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
        countLabel={visibleCountLabel([{ count: rules.length, singular: 'rule' }])}
        icon={BadgeCheck}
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
              searchValue={rulesTable.search}
              onSearchChange={rulesTable.onSearchChange}
              searchPlaceholder="Search validation rules..."
              tableFilter={{
                columns: ruleFilters.columns,
                rules: ruleFilters.rules,
                onChange: (next) => {
                  ruleFilters.setRules(next);
                  rulesTable.setPage(1);
                },
              }}
              viewMode={viewMode === 'grid' ? 'grid' : 'list'}
              onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
              actions={
                <>
                  {canWrite && <AddActionButton icon={BadgeCheck} label="New Rule" onClick={() => setOpen(true)} />}
                  <RefreshIconButton label="Refresh quality rules" onClick={() => void load()} />
                </>
              }
            />
          }
          footer={
            rules.length > 0 ? (
              <TablePagination
                page={rulesTable.page}
                pageSize={rulesTable.pageSize}
                totalItems={rulesTable.filtered.length}
                onPageChange={rulesTable.setPage}
                onPageSizeChange={rulesTable.setPageSize}
                exportLabel="Export displayed quality rules"
                onExport={() =>
                  downloadTableCsv(
                    'quality-rules',
                    ['ID', 'Code', 'Rule', 'Dimension', 'Target', 'On Failure', 'Last Result'],
                    rulesTable.pageRows.map((rule) => [
                      rule.id,
                      rule.pipelineCode ?? '',
                      rule.name,
                      rule.dimension,
                      `${rule.targetTable}${rule.targetColumn ? `.${rule.targetColumn}` : ''}`,
                      rule.failureAction,
                      rule.lastStatus,
                    ]),
                  )
                }
              />
            ) : undefined
          }
        >
          {rules.length === 0 ? (
            <EmptyState
              title="No data quality rules defined yet"
              description="Add completeness, uniqueness, or validity rules to guard downstream datasets."
              icon={BadgeCheck}
              action={canWrite &&
                <AddActionButton icon={BadgeCheck} label="New Rule" onClick={() => setOpen(true)} />
              }
            />
          ) : viewMode === 'grid' ? (
            <TableEntityGrid>
              {rulesTable.pageRows.map((r) => (
                <TableEntityGridCard
                  key={r.id}
                  title={r.name}
                  subtitle={`#${r.id} · ${r.pipelineCode || '—'}`}
                  status={<StatusLabel status={r.lastStatus} />}
                  meta={
                    <>
                      <p className="capitalize text-ink-secondary">{r.dimension.replace(/_/g, ' ')}</p>
                      <p className="font-mono text-ink-muted truncate">{r.targetTable}{r.targetColumn ? `.${r.targetColumn}` : ''}</p>
                    </>
                  }
                />
              ))}
            </TableEntityGrid>
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell className="w-[76px]" sortDir={rulesTable.sortKey === 'id' ? rulesTable.sortDir : null} onSort={() => rulesTable.toggleSort('id')}>ID</TableHeaderCell>
                  <TableHeaderCell sortDir={rulesTable.sortKey === 'code' ? rulesTable.sortDir : null} onSort={() => rulesTable.toggleSort('code')}>Code</TableHeaderCell>
                  <TableHeaderCell sortDir={rulesTable.sortKey === 'name' ? rulesTable.sortDir : null} onSort={() => rulesTable.toggleSort('name')}>Rule</TableHeaderCell>
                  <TableHeaderCell sortDir={rulesTable.sortKey === 'dimension' ? rulesTable.sortDir : null} onSort={() => rulesTable.toggleSort('dimension')}>Dimension / Type</TableHeaderCell>
                  <TableHeaderCell sortDir={rulesTable.sortKey === 'target' ? rulesTable.sortDir : null} onSort={() => rulesTable.toggleSort('target')}>Target</TableHeaderCell>
                  <TableHeaderCell sortDir={rulesTable.sortKey === 'failure' ? rulesTable.sortDir : null} onSort={() => rulesTable.toggleSort('failure')}>On Failure</TableHeaderCell>
                  <TableHeaderCell align="end" sortDir={rulesTable.sortKey === 'status' ? rulesTable.sortDir : null} onSort={() => rulesTable.toggleSort('status')}>Last Result</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {rulesTable.pageRows.length === 0 ? (
                  <TableState colSpan={7}>No validation rules match this search.</TableState>
                ) : rulesTable.pageRows.map((r) => (
                  <TableRow key={r.id}>
                    <TableIdCell id={r.id} />
                    <TableCell mono className="whitespace-nowrap">
                      {r.pipelineCode || '—'}
                    </TableCell>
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

      <Dialog open={canWrite && open} title="Create Data Quality Rule" onClose={() => setOpen(false)}>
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
