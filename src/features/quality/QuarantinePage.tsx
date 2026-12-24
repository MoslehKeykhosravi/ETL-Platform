import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Play,
  ShieldAlert,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../../shared/api/client';
import {
  buildCorrectionDiff,
  validateFieldValue,
  type ExpectedFieldRule,
} from '../../server/domain/quarantine-logic';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { useApp } from '../../shared/lib/app-context';
import { useTableState } from '../../shared/lib/use-table-state';
import { InlineEditActions } from '../../shared/ui/InlineEditActions';
import { formatDateTime, formatNumber } from '../../shared/lib/format';
import type { QuarantinedRecordDTO } from '../../shared/types/enterprise';
import { Button } from '../../shared/ui/Button';
import {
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
import { Drawer } from '../../shared/ui/Dialog';
import { UserTag } from '../../shared/ui/EntityTags';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { Panel, PanelHeader } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { useTableFilters } from '../../shared/ui/TableFilter';

export function QuarantinePage({ embedded = false }: { embedded?: boolean }) {
  const { isLiveMode, locale, notify, can, activeTenantId } = useApp();
  const canWrite = can('quality:write');
  const [records, setRecords] = useState<QuarantinedRecordDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [selected, setSelected] = useState<QuarantinedRecordDTO | null>(null);
  const [draftPayload, setDraftPayload] = useState<Record<string, string>>({});
  const [correctionNote, setCorrectionNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!isLiveMode) {
      setRecords([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const tenantQuery = typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
      const res = await apiRequest<{ records: QuarantinedRecordDTO[] }>(`/data-quality/quarantine${tenantQuery}`);
      setRecords(res.records ?? []);
    } catch (err) {
      setRecords([]);
      notify(err instanceof Error ? err.message : 'Failed to load quarantined records.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode, activeTenantId]);

  const openRecord = async (rec: QuarantinedRecordDTO) => {
    setSelected(rec);
    const active = rec.correctedPayload ?? rec.originalPayload;
    const mapped: Record<string, string> = {};
    for (const [k, v] of Object.entries(active)) {
      mapped[k] = v == null ? '' : String(v);
    }
    setDraftPayload(mapped);
    setCorrectionNote('');

    if (isLiveMode) {
      try {
        const res = await apiRequest<{ record: QuarantinedRecordDTO }>(
          `/data-quality/quarantine/${rec.id}`,
        );
        setSelected(res.record);
      } catch {
        // Keep summary record
      }
    }
  };

  const statusFiltered = useMemo(
    () => records.filter((r) => statusFilter === 'all' || r.status === statusFilter),
    [records, statusFilter],
  );

  const filterDefs = useMemo(
    () => [
      { id: 'id', label: 'ID', type: 'number' as const, accessor: (r: QuarantinedRecordDTO) => r.id },
      { id: 'businessKey', label: 'Business Key', type: 'text' as const, accessor: (r: QuarantinedRecordDTO) => r.businessKey },
      {
        id: 'pipeline',
        label: 'Pipeline',
        accessor: (r: QuarantinedRecordDTO) => r.pipelineName ?? r.pipelineCode ?? `Pipeline #${r.pipelineId}`,
      },
      { id: 'sourceTable', label: 'Source Table', accessor: (r: QuarantinedRecordDTO) => r.sourceTable },
      { id: 'errorCode', label: 'Error Code', accessor: (r: QuarantinedRecordDTO) => r.errorCode },
      { id: 'status', label: 'Status', accessor: (r: QuarantinedRecordDTO) => r.status },
      { id: 'detectedAt', label: 'Detected', type: 'date' as const, accessor: (r: QuarantinedRecordDTO) => r.detectedAt },
    ],
    [],
  );

  const tableFilters = useTableFilters(statusFiltered, filterDefs);

  const recordsTable = useTableState<
    QuarantinedRecordDTO,
    'id' | 'businessKey' | 'pipeline' | 'failure' | 'status' | 'detectedAt'
  >({
    rows: tableFilters.filteredRows,
    searchText: (r) =>
      `${r.id} ${r.businessKey} ${r.errorCode} ${r.errorMessage} ${r.sourceTable} ${r.pipelineName ?? ''} ${r.pipelineCode ?? ''} ${r.status}`,
    sortValue: (r, key) => {
      if (key === 'id') return r.id;
      if (key === 'businessKey') return r.businessKey;
      if (key === 'pipeline') return r.pipelineName ?? r.pipelineCode ?? String(r.pipelineId);
      if (key === 'failure') return `${r.errorCode} ${r.errorMessage}`;
      if (key === 'status') return r.status;
      return r.detectedAt;
    },
    initialSort: 'detectedAt',
    initialDir: 'desc',
  });

  const trendData = useMemo(() => {
    const days: Array<{ key: string; day: string; rejected: number; resolved: number }> = [];
    const now = new Date();
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const day = d.toLocaleDateString(locale === 'fa' ? 'fa-IR' : 'en-US', {
        month: 'short',
        day: 'numeric',
      });
      days.push({ key, day, rejected: 0, resolved: 0 });
    }
    const bucket = new Map(days.map((entry) => [entry.key, entry]));
    for (const rec of records) {
      const key = rec.detectedAt ? rec.detectedAt.slice(0, 10) : '';
      const entry = bucket.get(key);
      if (!entry) continue;
      entry.rejected += 1;
      if (rec.status === 'resolved') entry.resolved += 1;
    }
    return days;
  }, [records, locale]);

  const totalCount = records.length;
  const openCount = records.filter((r) => !['resolved', 'ignored'].includes(r.status)).length;
  const readyCount = records.filter((r) => r.status === 'ready_for_reprocessing').length;
  const resolvedCount = records.filter((r) => r.status === 'resolved').length;

  const validateDraft = (rec: QuarantinedRecordDTO, payload: Record<string, string>) => {
    const errs = [];
    for (const [col, expected] of Object.entries(rec.expectedDataTypes ?? {})) {
      const normalized = expected.toUpperCase().split('(')[0] as ExpectedFieldRule['expectedType'];
      const err = validateFieldValue(payload[col], { column: col, expectedType: normalized });
      if (err) errs.push(err);
    }
    return errs;
  };

  const handleSaveCorrection = async () => {
    if (!selected) return;
    if (!correctionNote.trim()) {
      notify('Enter a brief correction note for the audit trail.', 'warning');
      return;
    }

    const validationErrors = validateDraft(selected, draftPayload);
    const nextStatus = validationErrors.length === 0 ? 'ready_for_reprocessing' : 'corrected';

    if (!isLiveMode) {
      const diff = buildCorrectionDiff(selected.correctedPayload ?? selected.originalPayload, draftPayload);
      const updated: QuarantinedRecordDTO = {
        ...selected,
        // Original payload stays immutable!
        correctedPayload: { ...draftPayload },
        status: nextStatus,
        updatedAt: new Date().toISOString(),
        corrections: [
          {
            id: Date.now(),
            quarantinedRecordId: selected.id,
            correctedPayload: { ...draftPayload },
            changedFields: diff,
            note: correctionNote.trim(),
            actorEmail: 'preview-steward@meridian.example',
            createdAt: new Date().toISOString(),
          },
          ...selected.corrections,
        ],
      };
      setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setSelected(updated);
      setCorrectionNote('');
      notify(
        validationErrors.length === 0
          ? 'Correction saved and validated. Ready for targeted idempotent reprocessing.'
          : `Correction saved with ${validationErrors.length} remaining validation issue(s).`,
        validationErrors.length === 0 ? 'success' : 'warning',
      );
      return;
    }

    setBusy(true);
    try {
      const res = await apiRequest<{ record: QuarantinedRecordDTO }>(
        `/data-quality/quarantine/${selected.id}/correct`,
        {
          method: 'POST',
          body: JSON.stringify({
            correctedPayload: draftPayload,
            note: correctionNote.trim(),
            markStatus: nextStatus,
          }),
        },
      );
      setRecords((prev) => prev.map((r) => (r.id === res.record.id ? res.record : r)));
      setSelected(res.record);
      setCorrectionNote('');
      notify('Correction saved. Original rejected payload preserved.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save correction.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReprocess = async () => {
    if (!selected) return;
    const validationErrors = validateDraft(selected, draftPayload);
    if (validationErrors.length > 0) {
      notify(`Cannot reprocess: ${validationErrors[0].message}`, 'error');
      return;
    }

    if (!isLiveMode) {
      const idempKey = `qr:${selected.id}:${selected.businessKey}`;
      if (selected.reprocessingHistory.some((h) => h.idempotencyKey === idempKey && h.status === 'succeeded')) {
        notify('Idempotency guard prevented duplicate reprocessing of this record.', 'warning');
        return;
      }
      const updated: QuarantinedRecordDTO = {
        ...selected,
        correctedPayload: { ...draftPayload },
        status: 'resolved',
        updatedAt: new Date().toISOString(),
        reprocessingHistory: [
          {
            id: Date.now(),
            quarantinedRecordId: selected.id,
            strategy: 'upsert_merge',
            idempotencyKey: idempKey,
            status: 'succeeded',
            rowsAffected: 1,
            message: 'Targeted idempotent upsert_merge executed without rerunning full source extraction (preview).',
            actorEmail: 'preview-steward@meridian.example',
            processedAt: new Date().toISOString(),
          },
          ...selected.reprocessingHistory,
        ],
      };
      setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setSelected(updated);
      notify(`Record ${selected.businessKey} reprocessed idempotently without re-extracting source table.`, 'success');
      return;
    }

    setBusy(true);
    try {
      const res = await apiRequest<{ ok: boolean; record: QuarantinedRecordDTO; reason?: string }>(
        `/data-quality/quarantine/${selected.id}/reprocess`,
        {
          method: 'POST',
          body: JSON.stringify({ strategy: 'upsert_merge' }),
        },
      );
      setRecords((prev) => prev.map((r) => (r.id === res.record.id ? res.record : r)));
      setSelected(res.record);
      notify(
        res.ok
          ? `Reprocessed ${selected.businessKey} idempotently.`
          : res.reason ?? 'Reprocessing blocked.',
        res.ok ? 'success' : 'warning',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Reprocessing failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {!embedded && (
        <SectionHero
          eyebrow="Data Quality"
          title="Quarantined Records"
          description="Isolated invalid rows from partial executions. Correct fields without mutating original payloads and reprocess idempotently without re-extracting the full source."
          countLabel={visibleCountLabel([{ count: openCount, singular: 'open record', plural: 'open' }])}
          icon={ShieldAlert}
        />
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-[var(--gradian-radius-card)] border border-line/85 bg-surface soft-surface-card p-5">
          <p className="text-xs text-ink-muted">Total Quarantined</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-ink mt-1">
            {formatNumber(totalCount, locale)}
          </p>
          <p className="text-[11px] text-ink-subtle mt-1">Records captured in workspace</p>
        </div>
        <div className="rounded-[var(--gradian-radius-card)] border border-line/85 bg-surface soft-surface-card p-5">
          <p className="text-xs text-ink-muted">Open Quarantined</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-red-700 dark:text-red-400 mt-1">
            {formatNumber(openCount, locale)}
          </p>
          <p className="text-[11px] text-ink-subtle mt-1">Requires review or correction</p>
        </div>
        <div className="rounded-[var(--gradian-radius-card)] border border-line/85 bg-surface soft-surface-card p-5">
          <p className="text-xs text-ink-muted">Ready to Reprocess</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-sky-700 dark:text-sky-400 mt-1">
            {formatNumber(readyCount, locale)}
          </p>
          <p className="text-[11px] text-ink-subtle mt-1">Validated corrections pending load</p>
        </div>
        <div className="rounded-[var(--gradian-radius-card)] border border-line/85 bg-surface soft-surface-card p-5">
          <p className="text-xs text-ink-muted">Resolved &amp; Loaded</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
            {formatNumber(resolvedCount, locale)}
          </p>
          <p className="text-[11px] text-ink-subtle mt-1">Idempotently merged</p>
        </div>
      </div>

      {/* Rejection Trend Chart */}
      <Panel>
        <PanelHeader
          title="Rejection &amp; Resolution Trend (Last 7 Days)"
          subtitle="Daily isolated invalid records compared against targeted resolutions."
        />
        <div className="h-[220px] px-4 pb-4">
          {records.length === 0 ? (
            <div className="h-full flex items-center justify-center">
              <EmptyState
                title="No quarantine activity in the last 7 days"
                description="Rejection and resolution bars appear automatically when real quarantined records are recorded."
                icon={ShieldAlert}
              />
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trendData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="rejected" name="Quarantined" fill="#e11d48" radius={[4, 4, 0, 0]} />
                <Bar dataKey="resolved" name="Resolved" fill="#059669" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </Panel>

      {/* Records Table */}
      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            searchValue={recordsTable.search}
            onSearchChange={recordsTable.onSearchChange}
            searchPlaceholder="Search key, rule, error..."
            tableFilter={{
              columns: tableFilters.columns,
              rules: tableFilters.rules,
              onChange: (next) => {
                tableFilters.setRules(next);
                recordsTable.setPage(1);
              },
            }}
            viewMode={viewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
            filters={
              <SegmentedTabs
                ariaLabel="Filter quarantined records by status"
                value={statusFilter}
                onChange={setStatusFilter}
                options={['all', 'pending', 'investigating', 'corrected', 'ready_for_reprocessing', 'resolved'].map((st) => ({
                  id: st,
                  label: st.replace(/_/g, ' '),
                }))}
              />
            }
          />
        }
        footer={
          records.length > 0 ? (
            <TablePagination
              page={recordsTable.page}
              pageSize={recordsTable.pageSize}
              totalItems={recordsTable.filtered.length}
              onPageChange={recordsTable.setPage}
              onPageSizeChange={recordsTable.setPageSize}
              exportLabel="Export displayed quarantined records"
              onExport={() =>
                downloadTableCsv(
                  'quarantined-records',
                  ['ID', 'Business Key', 'Pipeline', 'Source Table', 'Error Code', 'Error Message', 'Status', 'Detected'],
                  recordsTable.pageRows.map((rec) => [
                    rec.id,
                    rec.businessKey,
                    rec.pipelineName ?? rec.pipelineCode ?? `Pipeline #${rec.pipelineId}`,
                    rec.sourceTable,
                    rec.errorCode,
                    rec.errorMessage,
                    rec.status,
                    rec.detectedAt,
                  ]),
                )
              }
            />
          ) : undefined
        }
      >
        {loading && records.length === 0 ? (
          <p className="px-4 py-10 text-center text-xs text-ink-muted">Loading quarantined records…</p>
        ) : records.length === 0 ? (
          <EmptyState
            title="No quarantined records"
            description="Isolated invalid rows from live pipeline executions will appear here."
            icon={ShieldAlert}
          />
        ) : viewMode === 'grid' ? (
          <TableEntityGrid>
            {recordsTable.pageRows.map((rec) => (
              <TableEntityGridCard
                key={rec.id}
                selected={selected?.id === rec.id}
                onClick={() => void openRecord(rec)}
                title={rec.businessKey}
                subtitle={`#${rec.id} · ${rec.pipelineName ?? rec.pipelineCode ?? `Pipeline #${rec.pipelineId}`}`}
                status={<StatusLabel status={rec.status} />}
                meta={<p className="font-mono text-red-700 dark:text-red-400 truncate">{rec.errorCode}</p>}
              />
            ))}
          </TableEntityGrid>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell className="w-[76px]" sortDir={recordsTable.sortKey === 'id' ? recordsTable.sortDir : null} onSort={() => recordsTable.toggleSort('id')}>ID</TableHeaderCell>
                <TableHeaderCell sortDir={recordsTable.sortKey === 'businessKey' ? recordsTable.sortDir : null} onSort={() => recordsTable.toggleSort('businessKey')}>Business Key</TableHeaderCell>
                <TableHeaderCell sortDir={recordsTable.sortKey === 'pipeline' ? recordsTable.sortDir : null} onSort={() => recordsTable.toggleSort('pipeline')}>Pipeline / Source</TableHeaderCell>
                <TableHeaderCell sortDir={recordsTable.sortKey === 'failure' ? recordsTable.sortDir : null} onSort={() => recordsTable.toggleSort('failure')}>Validation Failure</TableHeaderCell>
                <TableHeaderCell sortDir={recordsTable.sortKey === 'status' ? recordsTable.sortDir : null} onSort={() => recordsTable.toggleSort('status')}>Status</TableHeaderCell>
                <TableHeaderCell align="end" sortDir={recordsTable.sortKey === 'detectedAt' ? recordsTable.sortDir : null} onSort={() => recordsTable.toggleSort('detectedAt')}>Detected</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {recordsTable.pageRows.length === 0 ? (
                <TableState colSpan={6}>No quarantined records match this search.</TableState>
              ) : recordsTable.pageRows.map((rec) => (
                <TableRow
                  key={rec.id}
                  interactive
                  selected={selected?.id === rec.id}
                  onClick={() => void openRecord(rec)}
                >
                  <TableIdCell id={rec.id} />
                  <TableCell mono className="font-medium text-ink whitespace-nowrap">
                    {rec.businessKey}
                  </TableCell>
                  <TableCell className="max-w-[240px]">
                    <p className="font-medium text-ink truncate">
                      {rec.pipelineName ?? rec.pipelineCode ?? `Pipeline #${rec.pipelineId}`}
                    </p>
                    <p className="font-mono text-[11px] text-ink-muted truncate">{rec.sourceTable}</p>
                  </TableCell>
                  <TableCell className="max-w-[280px]">
                    <p className="font-mono text-xs text-red-700 dark:text-red-400 font-medium truncate">{rec.errorCode}</p>
                    <p className="text-xs text-ink-muted line-clamp-1">{rec.errorMessage}</p>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <StatusLabel status={rec.status} />
                  </TableCell>
                  <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                    {formatDateTime(rec.detectedAt, locale)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableContainer>

      {/* Interactive Correction & Reprocessing Drawer */}
      <Drawer
        open={Boolean(selected)}
        title={selected ? `Quarantined Record — ${selected.businessKey}` : ''}
        subtitle={selected ? `${selected.sourceTable} → ${selected.destinationTable}` : undefined}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <div className="space-y-5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <StatusLabel status={selected.status} />
              <span className="font-mono text-[11px] text-slate-400">
                {selected.executionCode ?? `Exec #${selected.executionId ?? '—'}`} · v{selected.pipelineVersion}
              </span>
            </div>

            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 p-3 space-y-1">
              <p className="font-semibold text-red-800 dark:text-red-300 inline-flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                {selected.errorCode} ({selected.failedRule})
              </p>
              <p className="text-red-700 dark:text-red-300">{selected.errorMessage}</p>
            </div>

            {/* Interactive Field Editor */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[length:var(--gradian-fs-card-title)] font-semibold text-ink">
                  {canWrite ? 'Interactive Field Correction' : 'Record Fields'}
                </h3>
                {canWrite && <InlineEditActions
                  onSave={() => void handleSaveCorrection()}
                  onCancel={() => {
                    const reset: Record<string, string> = {};
                    for (const [k, v] of Object.entries(selected.originalPayload)) {
                      reset[k] = v == null ? '' : String(v);
                    }
                    setDraftPayload(reset);
                    setCorrectionNote('');
                  }}
                  saving={busy}
                  saveLabel="Apply"
                  cancelLabel="Cancel"
                />}
              </div>

              {Object.keys(selected.originalPayload).map((col) => {
                const origVal = selected.originalPayload[col];
                const expectedType = selected.expectedDataTypes[col];
                const hasError = selected.errors.some((e) => e.column === col);
                const liveErr = expectedType
                  ? validateFieldValue(draftPayload[col], {
                      column: col,
                      expectedType: expectedType.toUpperCase().split('(')[0] as ExpectedFieldRule['expectedType'],
                    })
                  : null;
                return (
                  <div key={col} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor={`qc-${col}`} className="font-mono font-medium text-slate-800 dark:text-slate-200">
                        {col}
                        {hasError && <span className="ms-1 text-red-600">*</span>}
                      </label>
                      <span className="font-mono text-slate-400">
                        orig: {String(origVal ?? 'null')}
                        {expectedType ? ` → ${expectedType}` : ''}
                      </span>
                    </div>
                    <input
                      id={`qc-${col}`}
                      readOnly={!canWrite}
                      dir="ltr"
                      className={`${inputClass} font-mono text-xs ${
                        liveErr ? '!border-red-500 focus:!ring-red-500' : ''
                      }`}
                      value={draftPayload[col] ?? ''}
                      onChange={(e) => setDraftPayload((prev) => ({ ...prev, [col]: e.target.value }))}
                    />
                    {liveErr && (
                      <p className="text-[11px] text-red-600 inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> {liveErr.message}
                      </p>
                    )}
                  </div>
                );
              })}

              {canWrite && <>
              <Field label="Correction Note (required for audit trail)" htmlFor="qc-note">
                <textarea
                  id="qc-note"
                  rows={2}
                  className={inputClass}
                  value={correctionNote}
                  onChange={(e) => setCorrectionNote(e.target.value)}
                  placeholder="Verified valid value with ERP source owner..."
                />
              </Field>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleReprocess()}>
                  <Play className="w-3.5 h-3.5" strokeWidth={1.65} />
                  Validate &amp; Reprocess Record
                </Button>
                <span className="text-[length:var(--gradian-fs-meta)] text-ink-subtle">
                  Use check / X above to save or discard inline field edits.
                </span>
              </div>
              <p className="text-[length:var(--gradian-fs-meta)] text-ink-muted">
                Reprocessing executes an idempotent targeted upsert for this single business key without rerunning full source extraction.
              </p>
              </>}
            </div>

            {/* Immutable Original Payload */}
            <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                Immutable Original Payload
              </h3>
              <pre dir="ltr" className="font-mono text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3 overflow-x-auto text-slate-600 dark:text-slate-300">
                {JSON.stringify(selected.originalPayload, null, 2)}
              </pre>
            </div>

            {/* Correction & Reprocessing Audit History */}
            {(selected.corrections.length > 0 || selected.reprocessingHistory.length > 0) && (
              <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">Audit History</h3>
                {selected.corrections.map((c) => (
                  <div key={c.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 space-y-1">
                    <p className="text-slate-800 dark:text-slate-200 font-medium">{c.note}</p>
                    {c.changedFields.map((ch) => (
                      <p key={ch.field} className="font-mono text-[11px] text-slate-500">
                        {ch.field}: <span className="line-through text-red-500">{String(ch.before)}</span> →{' '}
                        <span className="text-emerald-600">{String(ch.after)}</span>
                      </p>
                    ))}
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                      <UserTag username={c.actorEmail} />
                      <span>{formatDateTime(c.createdAt, locale)}</span>
                    </div>
                  </div>
                ))}
                {selected.reprocessingHistory.map((h) => (
                  <div key={h.id} className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/30 p-2.5 space-y-0.5">
                    <p className="font-medium text-emerald-800 dark:text-emerald-300">
                      Reprocessed ({h.strategy}) — {h.status}
                    </p>
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-400">{h.message}</p>
                    <p className="font-mono text-[10px] text-slate-500">
                      key: {h.idempotencyKey} · {formatDateTime(h.processedAt, locale)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
