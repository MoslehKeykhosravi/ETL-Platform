import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Play,
  RotateCcw,
  Search,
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
  DEMO_EXECUTION_SUMMARY,
  DEMO_QUARANTINED_RECORDS,
  DEMO_REJECTION_TREND,
} from '../../shared/api/demo-seed-enterprise';
import {
  buildCorrectionDiff,
  validateFieldValue,
  type ExpectedFieldRule,
} from '../../server/domain/quarantine-logic';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime, formatNumber } from '../../shared/lib/format';
import type { QuarantinedRecordDTO } from '../../shared/types/enterprise';
import { Button } from '../../shared/ui/Button';
import { Drawer } from '../../shared/ui/Dialog';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel, PanelHeader } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

export function QuarantinePage({ embedded = false }: { embedded?: boolean }) {
  const { isLiveMode, locale, notify } = useApp();
  const [records, setRecords] = useState<QuarantinedRecordDTO[]>(DEMO_QUARANTINED_RECORDS);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<QuarantinedRecordDTO | null>(null);
  const [draftPayload, setDraftPayload] = useState<Record<string, string>>({});
  const [correctionNote, setCorrectionNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!isLiveMode) {
      setRecords(DEMO_QUARANTINED_RECORDS);
      return;
    }
    try {
      const res = await apiRequest<{ records: QuarantinedRecordDTO[] }>('/data-quality/quarantine');
      setRecords(res.records);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load quarantined records.', 'error');
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode]);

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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.businessKey.toLowerCase().includes(q) ||
        r.errorCode.toLowerCase().includes(q) ||
        r.errorMessage.toLowerCase().includes(q) ||
        r.sourceTable.toLowerCase().includes(q)
      );
    });
  }, [records, statusFilter, search]);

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
    <div className="space-y-6">
      {!embedded && (
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Quarantined Records
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Isolated invalid rows from partial executions. Correct fields without mutating original payloads and reprocess idempotently without re-extracting the full source.
          </p>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Latest Run Extracted</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {formatNumber(DEMO_EXECUTION_SUMMARY.sourceRowsExtracted, locale)}
          </p>
          <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1 font-mono tabular-nums">
            {formatNumber(DEMO_EXECUTION_SUMMARY.rowsValidatedOk, locale)} valid loaded
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Open Quarantined</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-red-700 dark:text-red-400 mt-1">
            {openCount}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">Requires review or correction</p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Ready to Reprocess</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-sky-700 dark:text-sky-400 mt-1">
            {readyCount}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">Validated corrections pending load</p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Resolved &amp; Loaded</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
            {resolvedCount}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">Idempotently merged</p>
        </div>
      </div>

      {/* Rejection Trend Chart */}
      <Panel>
        <PanelHeader
          title="Rejection &amp; Resolution Trend (Last 7 Days)"
          subtitle="Daily isolated invalid records compared against targeted resolutions."
        />
        <div className="h-[220px] px-4 pb-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={DEMO_REJECTION_TREND}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
              <XAxis dataKey="day" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
              <Tooltip />
              <Bar dataKey="rejected" name="Quarantined" fill="#e11d48" radius={[4, 4, 0, 0]} />
              <Bar dataKey="resolved" name="Resolved" fill="#059669" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
          {['all', 'pending', 'investigating', 'corrected', 'ready_for_reprocessing', 'resolved'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer capitalize whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {st.replace(/_/g, ' ')}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search key, rule, error..."
            className={`${inputClass} ps-8 text-xs`}
          />
        </div>
      </div>

      {/* Records Table */}
      <Panel>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="text-start font-medium px-5 py-3">Business Key</th>
                <th className="text-start font-medium px-3 py-3">Pipeline / Source</th>
                <th className="text-start font-medium px-3 py-3">Validation Failure</th>
                <th className="text-start font-medium px-3 py-3">Status</th>
                <th className="text-end font-medium px-5 py-3">Detected</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-xs text-slate-500">
                    No quarantined records match the active filter.
                  </td>
                </tr>
              ) : (
                filtered.map((rec) => (
                  <tr
                    key={rec.id}
                    onClick={() => void openRecord(rec)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                  >
                    <td className="px-5 py-3.5 font-mono text-xs font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {rec.businessKey}
                    </td>
                    <td className="px-3 py-3.5 text-xs">
                      <p className="font-medium text-slate-800 dark:text-slate-200">
                        {rec.pipelineName ?? rec.pipelineCode ?? `Pipeline #${rec.pipelineId}`}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">{rec.sourceTable}</p>
                    </td>
                    <td className="px-3 py-3.5 text-xs">
                      <p className="font-mono text-red-700 dark:text-red-400 font-medium">{rec.errorCode}</p>
                      <p className="text-slate-600 dark:text-slate-400 line-clamp-1">{rec.errorMessage}</p>
                    </td>
                    <td className="px-3 py-3.5">
                      <StatusLabel status={rec.status} />
                    </td>
                    <td className="px-5 py-3.5 text-end font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {formatDateTime(rec.detectedAt, locale)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>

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
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                  Interactive Field Correction
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    const reset: Record<string, string> = {};
                    for (const [k, v] of Object.entries(selected.originalPayload)) {
                      reset[k] = v == null ? '' : String(v);
                    }
                    setDraftPayload(reset);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Reset to original
                </button>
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

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void handleSaveCorrection()}>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Save Correction
                </Button>
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void handleReprocess()}>
                  <Play className="w-3.5 h-3.5" />
                  Validate &amp; Reprocess Record
                </Button>
              </div>
              <p className="text-[11px] text-slate-500">
                Reprocessing executes an idempotent targeted upsert for this single business key without rerunning full source extraction.
              </p>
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
                    <p className="text-[10px] text-slate-400">
                      {c.actorEmail} · {formatDateTime(c.createdAt, locale)}
                    </p>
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
