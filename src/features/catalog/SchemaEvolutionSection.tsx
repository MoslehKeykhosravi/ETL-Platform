import { useCallback, useEffect, useState } from 'react';
import { Check, GitCompare, ShieldAlert, XCircle } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_SCHEMA_EVOLUTION } from '../../shared/api/demo-seed-phase11';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { useApp } from '../../shared/lib/app-context';
import { useTableState } from '../../shared/lib/use-table-state';
import { formatDateTime } from '../../shared/lib/format';
import type { SchemaEvolutionDTO } from '../../shared/types/phase11';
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
  TablePagination,
  TableRow,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { Panel, PanelHeader } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

const CLASS_STYLES: Record<string, string> = {
  compatible: 'text-emerald-700 dark:text-emerald-400',
  requires_mapping: 'text-sky-700 dark:text-sky-400',
  requires_approval: 'text-amber-700 dark:text-amber-400',
  potentially_destructive: 'text-orange-700 dark:text-orange-400',
  incompatible: 'text-red-700 dark:text-red-400',
};

export function SchemaEvolutionSection() {
  const { isLiveMode, locale, notify, can } = useApp();
  const canWrite = can('quality:write');
  const [records, setRecords] = useState<SchemaEvolutionDTO[]>(() =>
    isLiveMode ? [] : DEMO_SCHEMA_EVOLUTION,
  );
  const [selectedId, setSelectedId] = useState<number>(() =>
    isLiveMode ? 0 : (DEMO_SCHEMA_EVOLUTION[0]?.id ?? 1),
  );
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [mappingDraft, setMappingDraft] = useState<Record<string, string>>(() =>
    isLiveMode ? {} : (DEMO_SCHEMA_EVOLUTION[0]?.mappings ?? {}),
  );
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!isLiveMode) {
      setRecords(DEMO_SCHEMA_EVOLUTION);
      setSelectedId(DEMO_SCHEMA_EVOLUTION[0]?.id ?? 1);
      setMappingDraft(DEMO_SCHEMA_EVOLUTION[0]?.mappings ?? {});
      return;
    }
    try {
      const res = await apiRequest<{ records: SchemaEvolutionDTO[] }>('/phase11/schema-evolution');
      setRecords(res.records);
      if (res.records[0]) {
        setSelectedId(res.records[0].id);
        setMappingDraft(res.records[0].mappings ?? {});
      }
    } catch {
      setRecords([]);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = records.find((r) => r.id === selectedId) ?? records[0] ?? null;

  const evolutionTable = useTableState<
    SchemaEvolutionDTO,
    'id' | 'dataset' | 'layer' | 'class' | 'status' | 'createdAt'
  >({
    rows: records,
    searchText: (r) =>
      `${r.id} ${r.datasetName} ${r.schemaVersion} ${r.layer} ${r.classification} ${r.status} ${r.diffSummary.map((d) => d.column).join(' ')}`,
    sortValue: (r, key) => {
      if (key === 'id') return r.id;
      if (key === 'dataset') return `${r.datasetName}${r.schemaVersion}`;
      if (key === 'layer') return r.layer;
      if (key === 'class') return r.classification;
      if (key === 'status') return r.status;
      return r.createdAt;
    },
    initialSort: 'createdAt',
    initialDir: 'desc',
  });

  const handleSelect = (r: SchemaEvolutionDTO) => {
    setSelectedId(r.id);
    setMappingDraft(r.mappings ?? {});
  };

  const handleDecision = async (decision: 'approved' | 'rejected') => {
    if (!selected) return;
    if (!isLiveMode) {
      setRecords((prev) =>
        prev.map((r) =>
          r.id === selected.id
            ? {
                ...r,
                status: decision,
                mappings: mappingDraft,
                approvedBy: 'preview@meridian.example',
                approvedAt: new Date().toISOString(),
              }
            : r,
        ),
      );
      notify(
        `Preview: schema v${selected.schemaVersion} marked ${decision}. Destination columns remain preserved.`,
        decision === 'approved' ? 'success' : 'warning',
      );
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/phase11/schema-evolution/${selected.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ decision, mappings: mappingDraft }),
      });
      notify(`Schema v${selected.schemaVersion} ${decision}.`, 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update schema decision.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-4 py-3 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
        <span>
          Non-destructive evolution policy: removed columns are never auto-dropped from destinations.
          Rename candidates require explicit mapping before approval.
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <TableContainer
          className="xl:col-span-2"
          toolbar={
            <TableToolbar
              className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
              title="Schema Evolution History"
              subtitle="Versioned diffs across source, intermediate, transform, and destination layers."
              searchValue={evolutionTable.search}
              onSearchChange={evolutionTable.onSearchChange}
              searchPlaceholder="Search schema evolution..."
              viewMode={viewMode === 'grid' ? 'grid' : 'list'}
              onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
              actions={<GitCompare className="w-4 h-4 text-ink-subtle" />}
            />
          }
          footer={
            records.length > 0 ? (
              <TablePagination
                page={evolutionTable.page}
                pageSize={evolutionTable.pageSize}
                totalItems={evolutionTable.filtered.length}
                onPageChange={evolutionTable.setPage}
                onPageSizeChange={evolutionTable.setPageSize}
                exportLabel="Export displayed schema evolution"
                onExport={() =>
                  downloadTableCsv(
                    'schema-evolution',
                    ['ID', 'Dataset', 'Version', 'Layer', 'Classification', 'Status', 'Detected'],
                    evolutionTable.pageRows.map((r) => [
                      r.id,
                      r.datasetName,
                      r.schemaVersion,
                      r.layer,
                      r.classification,
                      r.status,
                      r.createdAt,
                    ]),
                  )
                }
              />
            ) : undefined
          }
        >
          {records.length === 0 ? (
            <EmptyState
              title="No schema evolution proposals"
              description="Schema evolution diffs appear here when source structures change."
              icon={GitCompare}
            />
          ) : viewMode === 'grid' ? (
            <TableEntityGrid>
              {evolutionTable.pageRows.map((r) => (
                <TableEntityGridCard
                  key={r.id}
                  selected={selected?.id === r.id}
                  onClick={() => handleSelect(r)}
                  title={r.datasetName}
                  subtitle={`#${r.id} · v${r.schemaVersion}`}
                  status={<StatusLabel status={r.status} />}
                  meta={<p className="capitalize text-ink-muted">{r.layer} · {r.classification.replace(/_/g, ' ')}</p>}
                />
              ))}
            </TableEntityGrid>
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell className="w-[76px]" sortDir={evolutionTable.sortKey === 'id' ? evolutionTable.sortDir : null} onSort={() => evolutionTable.toggleSort('id')}>ID</TableHeaderCell>
                  <TableHeaderCell sortDir={evolutionTable.sortKey === 'dataset' ? evolutionTable.sortDir : null} onSort={() => evolutionTable.toggleSort('dataset')}>Dataset / Version</TableHeaderCell>
                  <TableHeaderCell sortDir={evolutionTable.sortKey === 'layer' ? evolutionTable.sortDir : null} onSort={() => evolutionTable.toggleSort('layer')}>Layer</TableHeaderCell>
                  <TableHeaderCell sortDir={evolutionTable.sortKey === 'class' ? evolutionTable.sortDir : null} onSort={() => evolutionTable.toggleSort('class')}>Class</TableHeaderCell>
                  <TableHeaderCell sortDir={evolutionTable.sortKey === 'status' ? evolutionTable.sortDir : null} onSort={() => evolutionTable.toggleSort('status')}>Status</TableHeaderCell>
                  <TableHeaderCell align="end" sortDir={evolutionTable.sortKey === 'createdAt' ? evolutionTable.sortDir : null} onSort={() => evolutionTable.toggleSort('createdAt')}>Detected</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {evolutionTable.pageRows.length === 0 ? (
                  <TableState colSpan={6}>No schema evolution records match this search.</TableState>
                ) : evolutionTable.pageRows.map((r) => (
                  <TableRow
                    key={r.id}
                    interactive
                    selected={selected?.id === r.id}
                    onClick={() => handleSelect(r)}
                  >
                    <TableIdCell id={r.id} />
                    <TableCell className="max-w-[240px]">
                      <p className="font-mono text-xs font-medium text-ink truncate" title={r.datasetName}>
                        {r.datasetName}
                      </p>
                      <p className="text-[11px] text-ink-muted">
                        v{r.schemaVersion} · {r.diffSummary.length} change{r.diffSummary.length === 1 ? '' : 's'}
                      </p>
                    </TableCell>
                    <TableCell className="text-xs capitalize text-ink-secondary whitespace-nowrap">
                      {r.layer}
                    </TableCell>
                    <TableCell className={`text-xs font-medium capitalize whitespace-nowrap ${CLASS_STYLES[r.classification] ?? ''}`}>
                      {r.classification.replace(/_/g, ' ')}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <StatusLabel status={r.status} />
                    </TableCell>
                    <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                      {formatDateTime(r.createdAt, locale)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TableContainer>

        <Panel>
          <PanelHeader
            title={selected ? `Diff · v${selected.schemaVersion}` : 'Schema Comparison'}
            subtitle={selected ? selected.datasetName : 'Select a schema version to inspect.'}
          />
          <div className="p-4 space-y-3 text-xs">
            {!selected ? (
              <p className="text-slate-500">No record selected.</p>
            ) : (
              <>
                <div className="space-y-2">
                  {selected.diffSummary.map((item, idx) => (
                    <div
                      key={`${item.column}-${idx}`}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {item.column}
                        </span>
                        <span className={`text-[11px] font-medium capitalize ${CLASS_STYLES[item.classification] ?? ''}`}>
                          {item.classification.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{item.detail}</p>
                      {(item.before || item.after) && (
                        <p className="font-mono text-[11px] text-slate-500" dir="ltr">
                          {item.before ?? '∅'} → {item.after ?? 'preserved'}
                        </p>
                      )}
                      {item.kind === 'renamed_candidate' && item.previousColumn && (
                        <div className="pt-1">
                          <label className="block text-[10px] uppercase text-slate-500 mb-1">
                            Map Previous Column ({item.previousColumn}) →
                          </label>
                          <input
                            type="text"
                            dir="ltr"
                            value={mappingDraft[item.previousColumn] ?? item.column}
                            onChange={(e) =>
                              setMappingDraft((prev) => ({
                                ...prev,
                                [item.previousColumn!]: e.target.value,
                              }))
                            }
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-mono text-[11px]"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {canWrite && selected.status === 'pending_review' && (
                  <div className="flex items-center gap-2 pt-2">
                    <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleDecision('approved')}>
                      <Check className="w-3.5 h-3.5" />
                      Approve &amp; Save Mapping
                    </Button>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleDecision('rejected')}>
                      <XCircle className="w-3.5 h-3.5 text-red-600" />
                      Reject
                    </Button>
                  </div>
                )}
                {selected.approvedBy && (
                  <p className="text-[11px] text-slate-400">
                    Reviewed by {selected.approvedBy}
                    {selected.approvedAt ? ` · ${formatDateTime(selected.approvedAt, locale)}` : ''}
                  </p>
                )}
              </>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
