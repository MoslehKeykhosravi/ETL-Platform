import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileCheck, RefreshCw, Trash2, XCircle, AlertTriangle } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_ASSETS, DEMO_DATA_CONTRACTS, DEMO_EXECUTIONS, DEMO_SCHEMA_CHANGES } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime } from '../../shared/lib/format';
import { useTableState } from '../../shared/lib/use-table-state';
import {
  evaluateDataContract,
  type ContractEnforcementMode,
  type DataContractDTO,
} from '../../shared/lib/phase5-governance';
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
  ActionIconButton,
  AddActionButton,
  RefreshIconButton,
  TablePagination,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { KpiCard } from '../../shared/ui/KpiCard';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { useTableFilters } from '../../shared/ui/TableFilter';

export function ContractsSection() {
  const { isLiveMode, locale, notify, t, can } = useApp();
  const canWrite = can('quality:write');
  const [contracts, setContracts] = useState<DataContractDTO[]>(() =>
    isLiveMode ? [] : DEMO_DATA_CONTRACTS,
  );
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    isLiveMode ? null : (DEMO_DATA_CONTRACTS[2]?.id ?? DEMO_DATA_CONTRACTS[0]?.id ?? null),
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [evaluatingId, setEvaluatingId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    owner: 'Data Governance',
    producerTeam: '',
    consumerTeam: '',
    targetTable: 'ERP_PROD.dbo.EmployeeMaster',
    enforcementMode: 'block_pipeline' as ContractEnforcementMode,
    maxFreshnessMinutes: 120,
    minRowCount: 1000,
    requiredColumnsText: 'EmployeeID:BIGINT:pk\nFullName:NVARCHAR(120)\nModifiedAt:DATETIME2',
  });

  const load = useCallback(async () => {
    if (!isLiveMode) {
      setContracts(DEMO_DATA_CONTRACTS);
      return;
    }
    try {
      const res = await apiRequest<{ contracts: DataContractDTO[] }>('/contracts');
      setContracts(res.contracts);
      setSelectedId((prev) => prev ?? res.contracts[0]?.id ?? null);
    } catch {
      setContracts([]);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const parseColumnLines = (text: string) =>
    text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [name, dataType, flag] = line.split(':').map((s) => s?.trim() ?? '');
        return {
          name,
          dataType: dataType || undefined,
          primaryKey: flag?.toLowerCase() === 'pk' ? true : undefined,
          nullable: flag?.toLowerCase() === 'pk' || flag?.toLowerCase() === 'not_null' ? false : undefined,
        };
      })
      .filter((c) => Boolean(c.name));

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (form.name.trim().length < 2 || form.producerTeam.trim().length < 2 || form.consumerTeam.trim().length < 2) {
      setFormError('Enter contract name, producer team, and consumer team.');
      return;
    }
    const payload = {
      name: form.name.trim(),
      owner: form.owner.trim() || 'Data Governance',
      producerTeam: form.producerTeam.trim(),
      consumerTeam: form.consumerTeam.trim(),
      targetTable: form.targetTable.trim(),
      enforcementMode: form.enforcementMode,
      maxFreshnessMinutes: Number(form.maxFreshnessMinutes) || 60,
      minRowCount: Number(form.minRowCount) || 0,
      blockOnBreakingDrift: true,
      requiredColumns: parseColumnLines(form.requiredColumnsText),
    };

    if (!isLiveMode) {
      const draft: DataContractDTO = {
        id: `ctr_preview_${Date.now()}`,
        ...payload,
        enabled: true,
        lastEvaluation: null,
        createdAt: new Date().toISOString(),
      };
      draft.lastEvaluation = evaluateDataContract(draft, DEMO_ASSETS, DEMO_EXECUTIONS, DEMO_SCHEMA_CHANGES);
      setContracts((prev) => [draft, ...prev]);
      setSelectedId(draft.id);
      setDialogOpen(false);
      notify('Contract evaluated in preview mode. Sign in with Google to persist in PostgreSQL.', 'warning');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ contract: DataContractDTO }>('/contracts', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setContracts((prev) => [res.contract, ...prev]);
      setSelectedId(res.contract.id);
      setDialogOpen(false);
      notify(`Created and evaluated contract "${res.contract.name}".`, 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save contract.');
    } finally {
      setSaving(false);
    }
  };

  const handleEvaluate = async (contract: DataContractDTO) => {
    if (!isLiveMode) {
      const ev = evaluateDataContract(contract, DEMO_ASSETS, DEMO_EXECUTIONS, DEMO_SCHEMA_CHANGES);
      setContracts((prev) => prev.map((c) => (c.id === contract.id ? { ...c, lastEvaluation: ev } : c)));
      setSelectedId(contract.id);
      notify(`Re-evaluated "${contract.name}": ${ev.status} (${ev.score}/100).`, ev.status === 'passing' ? 'success' : 'warning');
      return;
    }
    setEvaluatingId(contract.id);
    try {
      const res = await apiRequest<{ contract: DataContractDTO | null }>(
        `/contracts/${encodeURIComponent(contract.id)}/evaluate`,
        { method: 'POST' },
      );
      if (res.contract) {
        setContracts((prev) => prev.map((c) => (c.id === contract.id ? res.contract! : c)));
        setSelectedId(res.contract.id);
        notify(
          `Evaluated "${res.contract.name}": ${res.contract.lastEvaluation?.status ?? 'pending'}.`,
          res.contract.lastEvaluation?.status === 'passing' ? 'success' : 'warning',
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Evaluation failed.', 'error');
    } finally {
      setEvaluatingId(null);
    }
  };

  const handleDelete = async (contract: DataContractDTO) => {
    if (!isLiveMode) {
      setContracts((prev) => prev.filter((c) => c.id !== contract.id));
      notify(`Removed "${contract.name}" from preview.`, 'info');
      return;
    }
    try {
      await apiRequest(`/contracts/${encodeURIComponent(contract.id)}`, { method: 'DELETE' });
      setContracts((prev) => prev.filter((c) => c.id !== contract.id));
      notify(`Deleted data contract "${contract.name}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete contract.', 'error');
    }
  };

  const contractFilterDefs = useMemo(
    () => [
      { id: 'id', label: 'ID', type: 'text' as const, accessor: (c: DataContractDTO) => c.id },
      { id: 'name', label: 'Contract', type: 'text' as const, accessor: (c: DataContractDTO) => c.name },
      { id: 'targetTable', label: 'Target Table', type: 'text' as const, accessor: (c: DataContractDTO) => c.targetTable },
      { id: 'owner', label: 'Owner', type: 'select' as const, accessor: (c: DataContractDTO) => c.owner },
      { id: 'producerTeam', label: 'Producer Team', type: 'select' as const, accessor: (c: DataContractDTO) => c.producerTeam },
      { id: 'consumerTeam', label: 'Consumer Team', type: 'select' as const, accessor: (c: DataContractDTO) => c.consumerTeam },
      { id: 'enforcement', label: 'Enforcement', type: 'select' as const, accessor: (c: DataContractDTO) => c.enforcementMode },
      { id: 'status', label: 'Status', type: 'select' as const, accessor: (c: DataContractDTO) => c.lastEvaluation?.status ?? 'pending' },
      { id: 'freshness', label: 'SLA (min)', type: 'number' as const, accessor: (c: DataContractDTO) => c.maxFreshnessMinutes },
    ],
    [],
  );
  const contractFilters = useTableFilters(contracts, contractFilterDefs);

  const contractsTable = useTableState<
    DataContractDTO,
    'id' | 'name' | 'enforcement' | 'freshness' | 'status'
  >({
    rows: contractFilters.filteredRows,
    searchText: (c) =>
      `${c.id} ${c.name} ${c.targetTable} ${c.owner} ${c.producerTeam} ${c.consumerTeam} ${c.enforcementMode} ${c.lastEvaluation?.status ?? ''}`,
    sortValue: (c, key) => {
      if (key === 'id') return c.id;
      if (key === 'name') return c.name;
      if (key === 'enforcement') return c.enforcementMode;
      if (key === 'freshness') return c.maxFreshnessMinutes;
      return c.lastEvaluation?.score ?? -1;
    },
    initialSort: 'name',
    initialDir: 'asc',
  });

  const selected = contracts.find((c) => c.id === selectedId) ?? contracts[0] ?? null;
  const passingCount = contracts.filter((c) => c.lastEvaluation?.status === 'passing').length;
  const warningCount = contracts.filter((c) => c.lastEvaluation?.status === 'warning').length;
  const violatedCount = contracts.filter((c) => c.lastEvaluation?.status === 'violated').length;

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <SectionHero
        eyebrow="Data Governance"
        title={t.nav.contracts}
        description="Producer/consumer schema expectations, freshness SLAs, row-volume floors, and pipeline enforcement policies."
        countLabel={visibleCountLabel([{ count: contracts.length, singular: 'contract' }])}
        icon={FileCheck}
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard label="Total Contracts" value={String(contracts.length)} icon={FileCheck} tone="violet" />
        <KpiCard label="Passing" value={String(passingCount)} icon={CheckCircle2} tone="green" />
        <KpiCard label="Warning" value={String(warningCount)} icon={AlertTriangle} tone="amber" />
        <KpiCard label="Violated" value={String(violatedCount)} icon={XCircle} tone="red" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <TableContainer
          className="xl:col-span-2"
          toolbar={
            <TableToolbar
              className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
              title="Data Contracts Registry"
              subtitle="Schema expectations, freshness SLAs, and enforcement modes."
              searchValue={contractsTable.search}
              onSearchChange={contractsTable.onSearchChange}
              searchPlaceholder="Search contracts..."
              tableFilter={{
                columns: contractFilters.columns,
                rules: contractFilters.rules,
                onChange: (next) => {
                  contractFilters.setRules(next);
                  contractsTable.setPage(1);
                },
              }}
              viewMode={viewMode === 'grid' ? 'grid' : 'list'}
              onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
              actions={
                <>
                  {canWrite && <AddActionButton icon={FileCheck} label="New Contract" onClick={() => setDialogOpen(true)} />}
                  <RefreshIconButton label="Refresh contracts" onClick={() => void load()} />
                </>
              }
            />
          }
          footer={
            contracts.length > 0 ? (
              <TablePagination
                page={contractsTable.page}
                pageSize={contractsTable.pageSize}
                totalItems={contractsTable.filtered.length}
                onPageChange={contractsTable.setPage}
                onPageSizeChange={contractsTable.setPageSize}
                exportLabel="Export displayed contracts"
                onExport={() =>
                  downloadTableCsv(
                    'contracts',
                    ['ID', 'Name', 'Table', 'Enforcement', 'Freshness', 'Status', 'Score'],
                    contractsTable.pageRows.map((c) => [
                      c.id,
                      c.name,
                      c.targetTable,
                      c.enforcementMode,
                      c.maxFreshnessMinutes,
                      c.lastEvaluation?.status ?? '',
                      c.lastEvaluation?.score ?? '',
                    ]),
                  )
                }
              />
            ) : undefined
          }
        >
          {contracts.length === 0 ? (
            <EmptyState
              title="No data contracts registered"
              description="Define producer/consumer expectations to guard downstream analytics."
              action={
                canWrite ? <AddActionButton icon={FileCheck} label="New Contract" onClick={() => setDialogOpen(true)} /> : undefined
              }
            />
          ) : viewMode === 'grid' ? (
            <TableEntityGrid>
              {contractsTable.pageRows.length === 0 ? (
                <p className="col-span-full px-5 py-10 text-center text-xs text-ink-muted">
                  No contracts match this search.
                </p>
              ) : (
              contractsTable.pageRows.map((c) => (
                <TableEntityGridCard
                  key={c.id}
                  selected={selected?.id === c.id}
                  onClick={() => setSelectedId(c.id)}
                  title={c.name}
                  subtitle={c.targetTable}
                  status={<StatusLabel status={c.lastEvaluation?.status ?? 'pending'} />}
                  meta={
                    <p className="text-ink-muted capitalize">
                      {c.enforcementMode.replace(/_/g, ' ')} · {c.maxFreshnessMinutes}m
                    </p>
                  }
                />
              )))}
            </TableEntityGrid>
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell
                    className="w-[120px]"
                    sortDir={contractsTable.sortKey === 'id' ? contractsTable.sortDir : null}
                    onSort={() => contractsTable.toggleSort('id')}
                  >
                    ID
                  </TableHeaderCell>
                  <TableHeaderCell
                    sortDir={contractsTable.sortKey === 'name' ? contractsTable.sortDir : null}
                    onSort={() => contractsTable.toggleSort('name')}
                  >
                    Contract / Table
                  </TableHeaderCell>
                  <TableHeaderCell
                    sortDir={contractsTable.sortKey === 'enforcement' ? contractsTable.sortDir : null}
                    onSort={() => contractsTable.toggleSort('enforcement')}
                  >
                    Enforcement
                  </TableHeaderCell>
                  <TableHeaderCell
                    sortDir={contractsTable.sortKey === 'freshness' ? contractsTable.sortDir : null}
                    onSort={() => contractsTable.toggleSort('freshness')}
                  >
                    Freshness SLA
                  </TableHeaderCell>
                  <TableHeaderCell
                    sortDir={contractsTable.sortKey === 'status' ? contractsTable.sortDir : null}
                    onSort={() => contractsTable.toggleSort('status')}
                  >
                    Status / Score
                  </TableHeaderCell>
                  <TableHeaderCell align="end">Actions</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {contractsTable.pageRows.length === 0 ? (
                  <TableState colSpan={6}>No contracts match this search.</TableState>
                ) : (
                contractsTable.pageRows.map((c) => {
                  const active = selected?.id === c.id;
                  return (
                    <TableRow
                      key={c.id}
                      interactive
                      selected={active}
                      onClick={() => setSelectedId(c.id)}
                    >
                      <TableIdCell id={c.id} prefix="" className="w-[120px] max-w-[140px] truncate" />
                      <TableCell className="max-w-[220px]">
                        <p className="text-xs font-medium text-ink truncate">{c.name}</p>
                        <p className="text-[11px] font-mono text-ink-muted truncate">{c.targetTable}</p>
                      </TableCell>
                      <TableCell className="text-xs capitalize text-ink-secondary whitespace-nowrap">
                        {c.enforcementMode.replace(/_/g, ' ')}
                      </TableCell>
                      <TableCell mono className="text-xs text-ink-secondary whitespace-nowrap">
                        {c.maxFreshnessMinutes}m
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <StatusLabel status={c.lastEvaluation?.status ?? 'pending'} />
                        {c.lastEvaluation && (
                          <p className="text-[11px] tabular-nums text-ink-muted mt-0.5 whitespace-nowrap">
                            Score {c.lastEvaluation.score}/100
                          </p>
                        )}
                      </TableCell>
                      <TableCell align="end" className="whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          {canWrite && (
                            <>
                              <ActionIconButton
                                label={evaluatingId === c.id ? 'Evaluating contract' : `Evaluate ${c.name}`}
                                disabled={evaluatingId === c.id}
                                onClick={() => handleEvaluate(c)}
                              >
                                <RefreshCw className={`w-3.5 h-3.5 ${evaluatingId === c.id ? 'animate-spin' : ''}`} />
                              </ActionIconButton>
                              <ActionIconButton
                                tone="danger"
                                label={`Remove ${c.name}`}
                                onClick={() => handleDelete(c)}
                              >
                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.65} />
                              </ActionIconButton>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                }))}
              </TableBody>
            </Table>
          )}
        </TableContainer>

        <Panel
          title={selected ? selected.name : 'Evaluation Details'}
          subtitle={
            selected
              ? `${selected.producerTeam} → ${selected.consumerTeam}`
              : 'Select a contract to view checks.'
          }
          action={selected?.lastEvaluation ? <StatusLabel status={selected.lastEvaluation.status} /> : undefined}
        >
          <div className="p-5 space-y-3 text-xs">
            {!selected || !selected.lastEvaluation ? (
              <p className="text-ink-muted">Click Evaluate to inspect schema, freshness, and drift checks.</p>
            ) : (
              <>
                <p className="text-[11px] text-ink-muted tabular-nums">
                  Evaluated {formatDateTime(selected.lastEvaluation.evaluatedAt, locale)}
                </p>
                <ul className="space-y-2.5">
                  {selected.lastEvaluation.checks.map((chk) => {
                    const Icon =
                      chk.status === 'passed'
                        ? CheckCircle2
                        : chk.status === 'warning'
                          ? AlertTriangle
                          : XCircle;
                    const color =
                      chk.status === 'passed'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : chk.status === 'warning'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-rose-700 dark:text-rose-400';
                    return (
                      <li
                        key={chk.check}
                        className="rounded-lg border border-line bg-surface-subtle p-3 space-y-1"
                      >
                        <div className={`flex items-center gap-1.5 font-mono text-[11px] font-medium ${color}`}>
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{chk.check}</span>
                        </div>
                        <p className="text-ink-secondary leading-relaxed">{chk.detail}</p>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
        </Panel>
      </div>

      <Dialog
        open={dialogOpen}
        title="New Data Contract"
        description="Define schema expectations, freshness SLA, and automatic enforcement behavior."
        onClose={() => setDialogOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {formError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {formError}
            </div>
          )}
          <Field label="Contract Name" htmlFor="ctr-name">
            <input
              id="ctr-name"
              className={inputClass}
              placeholder="e.g. Orders Revenue SLA"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Producer Team" htmlFor="ctr-producer">
              <input
                id="ctr-producer"
                className={inputClass}
                placeholder="ERP Systems"
                value={form.producerTeam}
                onChange={(e) => setForm({ ...form, producerTeam: e.target.value })}
              />
            </Field>
            <Field label="Consumer Team" htmlFor="ctr-consumer">
              <input
                id="ctr-consumer"
                className={inputClass}
                placeholder="Commercial BI"
                value={form.consumerTeam}
                onChange={(e) => setForm({ ...form, consumerTeam: e.target.value })}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Target Table" htmlFor="ctr-table">
              <input
                id="ctr-table"
                dir="ltr"
                className={`${inputClass} font-mono text-xs`}
                value={form.targetTable}
                onChange={(e) => setForm({ ...form, targetTable: e.target.value })}
              />
            </Field>
            <Field label="Enforcement Mode" htmlFor="ctr-mode">
              <select
                id="ctr-mode"
                className={inputClass}
                value={form.enforcementMode}
                onChange={(e) => setForm({ ...form, enforcementMode: e.target.value as ContractEnforcementMode })}
              >
                <option value="block_pipeline">Block Pipeline</option>
                <option value="quarantine">Quarantine Rows</option>
                <option value="warn_only">Warn Only</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Max Freshness (minutes)" htmlFor="ctr-sla">
              <input
                id="ctr-sla"
                type="number"
                min={1}
                className={inputClass}
                value={form.maxFreshnessMinutes}
                onChange={(e) => setForm({ ...form, maxFreshnessMinutes: Number(e.target.value) })}
              />
            </Field>
            <Field label="Minimum Row Count" htmlFor="ctr-rows">
              <input
                id="ctr-rows"
                type="number"
                min={0}
                className={inputClass}
                value={form.minRowCount}
                onChange={(e) => setForm({ ...form, minRowCount: Number(e.target.value) })}
              />
            </Field>
          </div>
          <Field
            label="Required Columns (one per line: name:TYPE[:pk])"
            htmlFor="ctr-cols"
          >
            <textarea
              id="ctr-cols"
              rows={4}
              dir="ltr"
              className={`${inputClass} font-mono text-xs`}
              value={form.requiredColumnsText}
              onChange={(e) => setForm({ ...form, requiredColumnsText: e.target.value })}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Create & Evaluate'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
