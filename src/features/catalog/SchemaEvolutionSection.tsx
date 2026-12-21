import { useCallback, useEffect, useState } from 'react';
import { Check, GitCompare, ShieldAlert, XCircle } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_SCHEMA_EVOLUTION } from '../../shared/api/demo-seed-phase11';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type { SchemaEvolutionDTO } from '../../shared/types/phase11';
import { Button } from '../../shared/ui/Button';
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
  const { isLiveMode, locale, notify } = useApp();
  const [records, setRecords] = useState<SchemaEvolutionDTO[]>(DEMO_SCHEMA_EVOLUTION);
  const [selectedId, setSelectedId] = useState<number>(DEMO_SCHEMA_EVOLUTION[0]?.id ?? 1);
  const [mappingDraft, setMappingDraft] = useState<Record<string, string>>(
    DEMO_SCHEMA_EVOLUTION[0]?.mappings ?? {},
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
        <Panel className="xl:col-span-2">
          <PanelHeader
            title="Schema Evolution History"
            subtitle="Versioned diffs across source, intermediate, transform, and destination layers."
            action={<GitCompare className="w-4 h-4 text-slate-400" />}
          />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                  <th className="text-start font-medium px-3.5 py-2.5">Dataset / Version</th>
                  <th className="text-start font-medium px-2 py-2.5">Layer</th>
                  <th className="text-start font-medium px-2 py-2.5">Class</th>
                  <th className="text-start font-medium px-2 py-2.5">Status</th>
                  <th className="text-end font-medium px-3.5 py-2.5 whitespace-nowrap">Detected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {records.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-xs text-slate-500">
                      No schema evolution proposals recorded yet.
                    </td>
                  </tr>
                ) : (
                  records.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => handleSelect(r)}
                      className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                        selected?.id === r.id ? 'bg-violet-50/40 dark:bg-violet-950/20' : ''
                      }`}
                    >
                      <td className="px-3.5 py-2.5 min-w-0">
                        <p className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100 break-all">
                          {r.datasetName}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          v{r.schemaVersion} · {r.diffSummary.length} change{r.diffSummary.length === 1 ? '' : 's'}
                        </p>
                      </td>
                      <td className="px-2 py-2.5 text-[11px] capitalize text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {r.layer}
                      </td>
                      <td className={`px-2 py-2.5 text-[11px] font-medium capitalize leading-snug ${CLASS_STYLES[r.classification] ?? ''}`}>
                        {r.classification.replace(/_/g, ' ')}
                      </td>
                      <td className="px-2 py-2.5 whitespace-nowrap">
                        <StatusLabel status={r.status} />
                      </td>
                      <td className="px-3.5 py-2.5 text-end font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {formatDateTime(r.createdAt, locale)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Panel>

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

                {selected.status === 'pending_review' && (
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
