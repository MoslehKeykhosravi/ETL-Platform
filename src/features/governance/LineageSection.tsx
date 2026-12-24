import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, GitFork, Play } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_COLUMN_LINEAGE } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { useTableState } from '../../shared/lib/use-table-state';
import {
  parseSqlColumnLineage,
  traceColumnImpact,
  type ColumnLineageEdge,
} from '../../shared/lib/phase5-governance';
import { Button } from '../../shared/ui/Button';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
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
  TablePagination,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { useTableFilters } from '../../shared/ui/TableFilter';
import { DEMO_LINEAGE_RECORDS } from '../../shared/api/demo-seed-phase11';
import type { LineageRecordDTO } from '../../shared/types/phase11';

const SAMPLE_SQL = `SELECT
  e.EmployeeID,
  UPPER(TRIM(e.FullName)) AS full_name_clean,
  CAST(s.NetAmountEUR AS DECIMAL(18,2)) AS net_amount_eur,
  COALESCE(s.DiscountEUR, 0) + s.NetAmountEUR AS gross_amount_eur
FROM ERP_PROD.dbo.EmployeeMaster e
INNER JOIN ERP_PROD.dbo.FactBatchSales s ON e.EmployeeID = s.EmployeeID`;

export function LineageSection() {
  const { isLiveMode, notify, t } = useApp();
  const [edges, setEdges] = useState<ColumnLineageEdge[]>(() =>
    isLiveMode ? [] : DEMO_COLUMN_LINEAGE,
  );
  const [selectedEdge, setSelectedEdge] = useState<ColumnLineageEdge | null>(() =>
    isLiveMode ? null : (DEMO_COLUMN_LINEAGE[1] ?? null),
  );
  const [sqlInput, setSqlInput] = useState(SAMPLE_SQL);
  const [targetTable, setTargetTable] = useState('analytics_dw.fact_sales_enriched');
  const [parsedEdges, setParsedEdges] = useState<ColumnLineageEdge[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [lineageRecords, setLineageRecords] = useState<LineageRecordDTO[]>(() =>
    isLiveMode ? [] : DEMO_LINEAGE_RECORDS,
  );
  const [reverseFilter, setReverseFilter] = useState('');

  const loadGraph = useCallback(async () => {
    if (!isLiveMode) {
      setEdges(DEMO_COLUMN_LINEAGE);
      setSelectedEdge(DEMO_COLUMN_LINEAGE[1] ?? null);
      return;
    }
    try {
      const res = await apiRequest<{ edges: ColumnLineageEdge[] }>('/lineage/graph');
      setEdges(res.edges);
      setSelectedEdge(res.edges[0] ?? null);
    } catch {
      setEdges([]);
      setSelectedEdge(null);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void loadGraph();
    if (!isLiveMode) {
      setLineageRecords(DEMO_LINEAGE_RECORDS);
      return;
    }
    apiRequest<{ lineage: LineageRecordDTO[] }>('/phase11/lineage')
      .then((res) => setLineageRecords(res.lineage))
      .catch(() => setLineageRecords([]));
  }, [loadGraph, isLiveMode]);

  const flows = [
    {
      name: 'ERP Employee Master Flow',
      hops: ['SQL Server · EmployeeMaster', 'Parquet Landing', 'Polars Transform', 'ClickHouse · dim_employee', 'HR Analytics'],
    },
    {
      name: 'Pharmaceutical Batch Sales Flow',
      hops: ['SQL Server · FactBatchSales', 'Parquet Landing', 'Partition Validation', 'ClickHouse · fact_batch_sales', 'Commercial BI'],
    },
    {
      name: 'Clinical Samples CDC Flow',
      hops: ['PostgreSQL · lab_samples', 'CDC LSN Stream', 'Schema Drift Gate', 'ClickHouse · fact_lab_samples', 'R&D Compliance'],
    },
  ];

  const impact = useMemo(() => {
    if (!selectedEdge) return null;
    const pool = parsedEdges.length > 0 ? [...edges, ...parsedEdges] : edges;
    return traceColumnImpact(pool, selectedEdge.sourceTable, selectedEdge.sourceColumn);
  }, [edges, parsedEdges, selectedEdge]);

  const edgeFilterDefs = useMemo(
    () => [
      { id: 'id', label: 'ID', type: 'text' as const, accessor: (edge: ColumnLineageEdge) => edge.id },
      { id: 'sourceTable', label: 'Source Table', type: 'select' as const, accessor: (edge: ColumnLineageEdge) => edge.sourceTable },
      { id: 'sourceColumn', label: 'Source Column', type: 'text' as const, accessor: (edge: ColumnLineageEdge) => edge.sourceColumn },
      { id: 'transform', label: 'Transform', type: 'select' as const, accessor: (edge: ColumnLineageEdge) => edge.transformType },
      { id: 'targetTable', label: 'Target Table', type: 'select' as const, accessor: (edge: ColumnLineageEdge) => edge.targetTable },
      { id: 'targetColumn', label: 'Target Column', type: 'text' as const, accessor: (edge: ColumnLineageEdge) => edge.targetColumn },
    ],
    [],
  );
  const edgeFilters = useTableFilters(edges, edgeFilterDefs);

  const edgesTable = useTableState<ColumnLineageEdge, 'id' | 'source' | 'transform' | 'target'>({
    rows: edgeFilters.filteredRows,
    searchText: (edge) =>
      `${edge.id} ${edge.sourceTable} ${edge.sourceColumn} ${edge.targetTable} ${edge.targetColumn} ${edge.transformType} ${edge.expression}`,
    sortValue: (edge, key) => {
      if (key === 'id') return edge.id;
      if (key === 'source') return `${edge.sourceTable} ${edge.sourceColumn}`;
      if (key === 'transform') return edge.transformType;
      return `${edge.targetTable} ${edge.targetColumn}`;
    },
    initialSort: 'id',
    initialDir: 'asc',
  });

  const parsedEdgesTable = useTableState<
    ColumnLineageEdge,
    'id' | 'sourceTable' | 'sourceColumn' | 'transform' | 'targetColumn' | 'expression'
  >({
    rows: parsedEdges,
    searchText: (edge) =>
      `${edge.id} ${edge.sourceTable} ${edge.sourceColumn} ${edge.targetTable} ${edge.targetColumn} ${edge.transformType} ${edge.expression}`,
    sortValue: (edge, key) => {
      if (key === 'id') return edge.id;
      if (key === 'sourceTable') return edge.sourceTable;
      if (key === 'sourceColumn') return edge.sourceColumn;
      if (key === 'transform') return edge.transformType;
      if (key === 'targetColumn') return edge.targetColumn;
      return edge.expression;
    },
    initialSort: 'targetColumn',
    initialDir: 'asc',
  });

  const handleParseSql = async (e: React.FormEvent) => {
    e.preventDefault();
    setParseError(null);
    setParsing(true);
    try {
      if (!isLiveMode) {
        const res = parseSqlColumnLineage(sqlInput, targetTable);
        if (res.error) {
          setParseError(res.error);
          setParsedEdges([]);
        } else {
          setParsedEdges(res.edges);
          setSelectedEdge(res.edges[0] ?? null);
          notify(`Extracted ${res.edges.length} column-level lineage edge(s).`, 'success');
        }
        return;
      }
      const res = await apiRequest<{ edges: ColumnLineageEdge[] }>('/lineage/parse', {
        method: 'POST',
        body: JSON.stringify({ sql: sqlInput, targetTable }),
      });
      setParsedEdges(res.edges);
      setSelectedEdge(res.edges[0] ?? null);
      notify(`Parsed ${res.edges.length} column-level lineage edge(s).`, 'success');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse SQL statement.');
      setParsedEdges([]);
    } finally {
      setParsing(false);
    }
  };

  const filteredLineageRecords = lineageRecords.filter((r) => {
    const q = reverseFilter.trim().toLowerCase();
    if (!q) return true;
    return (
      r.destinationTable.toLowerCase().includes(q) ||
      r.sourceTable.toLowerCase().includes(q) ||
      r.sourceConnectionName.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <SectionHero
        eyebrow="Data Governance"
        title={t.nav.lineage}
        description="End-to-end dataset lineage, column-level SQL lineage parser, and downstream impact tracing."
        countLabel={visibleCountLabel([
          { count: edges.length, singular: 'edge' },
          { count: lineageRecords.length, singular: 'flow' },
        ])}
        icon={GitFork}
      />

      <Panel
        title="End-to-End Dataset Lineage Explorer"
        subtitle="Trace any destination table back to its source connection, extraction strategy, pipeline version, transforms, and DQ status."
        action={
          <input
            type="text"
            placeholder="Filter destination table..."
            value={reverseFilter}
            onChange={(e) => setReverseFilter(e.target.value)}
            className={`${inputClass} py-1.5 text-xs w-64`}
          />
        }
      >
        <div className="divide-y divide-line-subtle">
          {filteredLineageRecords.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-ink-muted">
              No lineage flows recorded yet.
            </div>
          ) : (
            filteredLineageRecords.map((rec) => (
              <div key={rec.id} className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-medium text-ink">
                    {rec.pipelineName ?? `Pipeline #${rec.pipelineId}`}{' '}
                    <span className="font-mono text-[11px] text-ink-muted">
                      v{rec.pipelineVersion} · exec #{rec.executionId ?? '—'} · {rec.rowLineagePrefix || 'dataset-level'}
                    </span>
                  </div>
                  <StatusLabel status={rec.qualityStatus} />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono" dir="ltr">
                  <span className="rounded border border-line bg-surface-subtle text-ink px-2.5 py-1.5">
                    {rec.sourceConnectionName} · {rec.sourceDatabase}.{rec.sourceTable}
                  </span>
                  {rec.transformNodes.map((tNode) => (
                    <span key={tNode} className="inline-flex items-center gap-2">
                      <ArrowRight className="w-3.5 h-3.5 text-ink-subtle shrink-0" />
                      <span className="rounded border border-violet-200 dark:border-violet-500/35 bg-violet-50/80 dark:bg-violet-500/15 px-2.5 py-1.5 text-violet-800 dark:text-violet-300">
                        {tNode}
                      </span>
                    </span>
                  ))}
                  <span className="inline-flex items-center gap-2">
                    <ArrowRight className="w-3.5 h-3.5 text-ink-subtle shrink-0" />
                    <span className="rounded border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/80 dark:bg-emerald-500/15 px-2.5 py-1.5 text-emerald-800 dark:text-emerald-300 font-semibold">
                      {rec.destinationConnectionName} · {rec.destinationTable}
                    </span>
                  </span>
                </div>
                <p className="text-[11px] text-ink-muted font-mono">
                  Extraction: {JSON.stringify(rec.extractionConfig)}
                </p>
              </div>
            ))
          )}
        </div>
      </Panel>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <TableContainer
          className="xl:col-span-2"
          toolbar={
            <TableToolbar
              className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
              title="Column-Level Lineage Edges"
              searchValue={edgesTable.search}
              onSearchChange={edgesTable.onSearchChange}
              searchPlaceholder="Search lineage edges..."
              tableFilter={{
                columns: edgeFilters.columns,
                rules: edgeFilters.rules,
                onChange: (next) => {
                  edgeFilters.setRules(next);
                  edgesTable.setPage(1);
                },
              }}
              viewMode={viewMode === 'grid' ? 'grid' : 'list'}
              onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
            />
          }
          footer={
            edges.length > 0 ? (
              <TablePagination
                page={edgesTable.page}
                pageSize={edgesTable.pageSize}
                totalItems={edgesTable.filtered.length}
                onPageChange={edgesTable.setPage}
                onPageSizeChange={edgesTable.setPageSize}
                exportLabel="Export displayed lineage edges"
                onExport={() =>
                  downloadTableCsv(
                    'column-lineage-edges',
                    ['ID', 'Source', 'Transform', 'Target', 'Expression'],
                    edgesTable.pageRows.map((edge) => [
                      edge.id,
                      `${edge.sourceTable}.${edge.sourceColumn}`,
                      edge.transformType,
                      `${edge.targetTable}.${edge.targetColumn}`,
                      edge.expression,
                    ]),
                  )
                }
              />
            ) : undefined
          }
        >
          {viewMode === 'grid' ? (
            <TableEntityGrid>
              {edgesTable.pageRows.length === 0 ? (
                <p className="col-span-full px-5 py-10 text-center text-xs text-ink-muted">
                  {edges.length === 0
                    ? 'No column lineage edges derived yet. Register metadata assets or parse a SQL SELECT below.'
                    : 'No lineage edges match this search.'}
                </p>
              ) : (
              edgesTable.pageRows.map((edge) => (
                <TableEntityGridCard
                  key={edge.id}
                  selected={selectedEdge?.id === edge.id}
                  onClick={() => setSelectedEdge(edge)}
                  title={edge.targetColumn}
                  subtitle={`${edge.sourceColumn} → ${edge.targetColumn}`}
                  meta={<p className="capitalize text-ink-muted">{edge.transformType.replace(/_/g, ' ')}</p>}
                />
              )))}
            </TableEntityGrid>
          ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell
                  className="w-[88px]"
                  sortDir={edgesTable.sortKey === 'id' ? edgesTable.sortDir : null}
                  onSort={() => edgesTable.toggleSort('id')}
                >
                  ID
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={edgesTable.sortKey === 'source' ? edgesTable.sortDir : null}
                  onSort={() => edgesTable.toggleSort('source')}
                >
                  Source Column
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={edgesTable.sortKey === 'transform' ? edgesTable.sortDir : null}
                  onSort={() => edgesTable.toggleSort('transform')}
                >
                  Transform
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={edgesTable.sortKey === 'target' ? edgesTable.sortDir : null}
                  onSort={() => edgesTable.toggleSort('target')}
                >
                  Target Column &amp; Expression
                </TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {edges.length === 0 ? (
                <TableState colSpan={4}>
                  No column lineage edges derived yet. Register metadata assets or parse a SQL SELECT below.
                </TableState>
              ) : edgesTable.pageRows.length === 0 ? (
                <TableState colSpan={4}>No lineage edges match this search.</TableState>
              ) : (
                edgesTable.pageRows.map((edge) => {
                  const active = selectedEdge?.id === edge.id;
                  return (
                    <TableRow
                      key={edge.id}
                      interactive
                      selected={active}
                      onClick={() => setSelectedEdge(edge)}
                    >
                      <TableIdCell id={edge.id} prefix="" className="max-w-[100px] truncate" />
                      <TableCell mono className="text-xs text-ink">
                        <div className="truncate max-w-[200px]" title={edge.sourceColumn}>{edge.sourceColumn}</div>
                        <div className="text-[11px] text-ink-muted break-words">{edge.sourceTable}</div>
                      </TableCell>
                      <TableCell className="text-xs capitalize text-violet-700 dark:text-violet-400 font-medium whitespace-nowrap">
                        {edge.transformType.replace(/_/g, ' ')}
                      </TableCell>
                      <TableCell mono className="text-xs text-ink">
                        <div className="truncate max-w-[220px]" title={edge.targetColumn}>{edge.targetColumn}</div>
                        <div className="text-[11px] text-ink-muted break-words">{edge.targetTable}</div>
                        {edge.expression !== edge.targetColumn && (
                          <div className="text-[11px] text-ink-subtle mt-0.5 break-words">
                            expr: {edge.expression}
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          )}
        </TableContainer>

        <Panel
          title="Impact & Blast Radius"
          subtitle={
            selectedEdge
              ? `${selectedEdge.sourceTable}.${selectedEdge.sourceColumn}`
              : 'Select any column edge to trace dependencies.'
          }
        >
          <div className="p-5 space-y-4 text-xs">
            {!selectedEdge || !impact ? (
              <p className="text-ink-muted">Click a row in the lineage table to inspect downstream impact.</p>
            ) : (
              <>
                <div className="flex items-center gap-2 text-ink font-medium">
                  <GitFork className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                  <span>{impact.downstream.length} downstream column(s) affected</span>
                </div>
                <div className="space-y-2">
                  <p className="text-[11px] uppercase tracking-wide text-ink-muted font-medium">
                    Downstream Targets
                  </p>
                  {impact.downstream.length === 0 ? (
                    <p className="text-ink-muted">Terminal leaf column — no downstream targets mapped.</p>
                  ) : (
                    impact.downstream.map((d) => (
                      <div
                        key={d.id}
                        className="rounded-lg border border-line bg-surface-subtle px-3 py-2 font-mono text-[11px] text-ink break-all"
                      >
                        {d.targetTable}.{d.targetColumn}
                      </div>
                    ))
                  )}
                </div>
                {impact.affectedTables.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-line-subtle">
                    <p className="text-[11px] uppercase tracking-wide text-ink-muted font-medium">
                      Affected Tables
                    </p>
                    <p className="font-mono text-[11px] text-ink-secondary break-words">
                      {impact.affectedTables.join(', ')}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </Panel>
      </div>

      <Panel
        title="SQL Column-Level Lineage Parser"
        subtitle="Read-only SELECT AST extraction — mutating SQL statements are rejected automatically."
      >
        <form onSubmit={handleParseSql} className="p-5 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2">
              <Field label="Transformation SQL (SELECT only)" htmlFor="lineage-sql">
                <textarea
                  id="lineage-sql"
                  rows={5}
                  dir="ltr"
                  className={`${inputClass} font-mono text-xs leading-relaxed`}
                  value={sqlInput}
                  onChange={(e) => setSqlInput(e.target.value)}
                />
              </Field>
            </div>
            <div className="space-y-4">
              <Field label="Target Table" htmlFor="lineage-target">
                <input
                  id="lineage-target"
                  dir="ltr"
                  className={`${inputClass} font-mono text-xs`}
                  value={targetTable}
                  onChange={(e) => setTargetTable(e.target.value)}
                />
              </Field>
              <Button variant="primary" type="submit" disabled={parsing} className="w-full">
                <Play className="w-3.5 h-3.5" />
                {parsing ? 'Parsing...' : 'Parse Column Lineage'}
              </Button>
            </div>
          </div>

          {parseError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {parseError}
            </div>
          )}

          {parsedEdges.length > 0 && (
            <TableContainer
              toolbar={
                <TableToolbar
                  className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                  title="Parsed Column Lineage"
                  searchValue={parsedEdgesTable.search}
                  onSearchChange={parsedEdgesTable.onSearchChange}
                  searchPlaceholder="Search parsed edges..."
                />
              }
              footer={
                <TablePagination
                  page={parsedEdgesTable.page}
                  pageSize={parsedEdgesTable.pageSize}
                  totalItems={parsedEdgesTable.filtered.length}
                  onPageChange={parsedEdgesTable.setPage}
                  onPageSizeChange={parsedEdgesTable.setPageSize}
                  exportLabel="Export displayed parsed edges"
                  onExport={() =>
                    downloadTableCsv(
                      'parsed-column-lineage',
                      ['Source Table', 'Source Column', 'Transform', 'Target Column', 'Expression'],
                      parsedEdgesTable.pageRows.map((edge) => [
                        edge.sourceTable,
                        edge.sourceColumn,
                        edge.transformType,
                        edge.targetColumn,
                        edge.expression,
                      ]),
                    )
                  }
                />
              }
            >
              <Table>
                <TableHead>
                  <tr>
                    <TableHeaderCell
                      className="w-[88px]"
                      sortDir={parsedEdgesTable.sortKey === 'id' ? parsedEdgesTable.sortDir : null}
                      onSort={() => parsedEdgesTable.toggleSort('id')}
                    >
                      ID
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={parsedEdgesTable.sortKey === 'sourceTable' ? parsedEdgesTable.sortDir : null}
                      onSort={() => parsedEdgesTable.toggleSort('sourceTable')}
                    >
                      Source Table
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={parsedEdgesTable.sortKey === 'sourceColumn' ? parsedEdgesTable.sortDir : null}
                      onSort={() => parsedEdgesTable.toggleSort('sourceColumn')}
                    >
                      Source Column
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={parsedEdgesTable.sortKey === 'transform' ? parsedEdgesTable.sortDir : null}
                      onSort={() => parsedEdgesTable.toggleSort('transform')}
                    >
                      Transform
                    </TableHeaderCell>
                    <TableHeaderCell
                      sortDir={parsedEdgesTable.sortKey === 'targetColumn' ? parsedEdgesTable.sortDir : null}
                      onSort={() => parsedEdgesTable.toggleSort('targetColumn')}
                    >
                      Target Column
                    </TableHeaderCell>
                    <TableHeaderCell
                      align="end"
                      sortDir={parsedEdgesTable.sortKey === 'expression' ? parsedEdgesTable.sortDir : null}
                      onSort={() => parsedEdgesTable.toggleSort('expression')}
                    >
                      Expression
                    </TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {parsedEdgesTable.pageRows.length === 0 ? (
                    <TableState colSpan={6}>No parsed edges match this search.</TableState>
                  ) : (
                    parsedEdgesTable.pageRows.map((edge, idx) => (
                      <TableRow key={`${edge.id}-${idx}`}>
                        <TableIdCell id={idx + 1} />
                        <TableCell mono className="text-ink-muted">{edge.sourceTable}</TableCell>
                        <TableCell mono className="text-ink">{edge.sourceColumn}</TableCell>
                        <TableCell className="capitalize text-violet-700 dark:text-violet-400 font-medium">
                          {edge.transformType.replace(/_/g, ' ')}
                        </TableCell>
                        <TableCell mono className="text-ink">{edge.targetColumn}</TableCell>
                        <TableCell mono align="end" className="text-ink-muted max-w-[260px] truncate">
                          {edge.expression}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </form>
      </Panel>

      <div className="space-y-4">
        {flows.map((flow) => (
          <Panel key={flow.name} title={flow.name}>
            <div className="p-5 flex flex-wrap items-center gap-3" dir="ltr">
              {flow.hops.map((hop, idx) => (
                <div key={hop} className="flex items-center gap-3">
                  <span className="px-3.5 py-2 rounded-lg border border-line bg-surface-subtle font-mono text-xs text-ink">
                    {hop}
                  </span>
                  {idx < flow.hops.length - 1 && <ArrowRight className="w-4 h-4 text-ink-subtle shrink-0" />}
                </div>
              ))}
            </div>
          </Panel>
        ))}
      </div>
    </div>
  );
}
