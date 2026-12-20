'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, GitCompareArrows, Layers, RefreshCw } from 'lucide-react';
import type { PipelineTemplate, VersionDiffEntry, VersionDiffSummary } from '@legacy/shared/lib/pipeline-phase3';
import { apiRequest } from '@/shared/api/client';
import type { PipelineDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { INPUT_CLASS, LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/formStyles';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function TransformationsView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [templates, setTemplates] = useState<PipelineTemplate[]>([]);
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Version Diff state
  const [diffPipelineId, setDiffPipelineId] = useState('');
  const [baseVersion, setBaseVersion] = useState('1');
  const [targetVersion, setTargetVersion] = useState('2');
  const [diffResult, setDiffResult] = useState<{
    baseVersion: number;
    targetVersion: number;
    summary: VersionDiffSummary;
    diffs: VersionDiffEntry[];
  } | null>(null);

  // Backfill state
  const [backfillPipelineId, setBackfillPipelineId] = useState('');
  const [windowStart, setWindowStart] = useState('');
  const [windowEnd, setWindowEnd] = useState('');
  const [granularity, setGranularity] = useState<'single' | 'daily' | 'weekly' | 'monthly'>('daily');
  const [partitionColumn, setPartitionColumn] = useState('updated_at');
  const [replaceExistingWindow, setReplaceExistingWindow] = useState(false);

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const [tplRes, pipRes] = await Promise.all([
        apiRequest<{ templates: PipelineTemplate[] }>('/pipeline-templates'),
        apiRequest<{ pipelines: PipelineDto[] }>('/pipelines'),
      ]);
      setTemplates(tplRes.templates);
      setPipelines(pipRes.pipelines);
      const firstId = pipRes.pipelines[0]?.id;
      if (firstId) {
        setDiffPipelineId((prev) => prev || String(firstId));
        setBackfillPipelineId((prev) => prev || String(firstId));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load templates and pipelines.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  const runDiff = async () => {
    if (!diffPipelineId) return;
    setError(null);
    setNotice(null);
    setDiffResult(null);
    try {
      const res = await apiRequest<{
        pipelineId: number;
        baseVersion: number;
        targetVersion: number;
        summary: VersionDiffSummary;
        diffs: VersionDiffEntry[];
      }>(
        `/pipelines/${encodeURIComponent(diffPipelineId)}/versions/diff?base=${encodeURIComponent(baseVersion)}&target=${encodeURIComponent(targetVersion)}`,
      );
      setDiffResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compute version diff.');
    }
  };

  const queueBackfill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backfillPipelineId) return;
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ count: number; message: string }>(
        `/pipelines/${encodeURIComponent(backfillPipelineId)}/backfill`,
        {
          method: 'POST',
          body: JSON.stringify({
            windowStart,
            windowEnd,
            granularity,
            partitionColumn: partitionColumn.trim() || undefined,
            replaceExistingWindow,
          }),
        },
      );
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue backfill windows.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Integration"
        title="Transformations & Templates"
        description="Reusable pipeline blueprints, field-level version comparison, and chunked historical backfill orchestration backed by live Next.js /api/v1 endpoints."
        actions={
          firebaseUser ? (
            <Button onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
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
          {notice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
              {notice}
            </div>
          )}

          <Panel
            title={`Pipeline Templates (${templates.length})`}
            description="Metadata-driven blueprints loaded from GET /api/v1/pipeline-templates."
          >
            <div className="grid gap-4 p-5 md:grid-cols-2 lg:grid-cols-3">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-4 dark:border-slate-800"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">
                      <Layers className="h-3.5 w-3.5" />
                      <span className="font-mono uppercase">{tpl.category}</span>
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {tpl.name}
                    </h3>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {tpl.summary}
                    </p>
                  </div>
                  <div className="border-t border-slate-100 pt-2.5 font-mono text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400" dir="ltr">
                    {tpl.extractionStrategy} → {tpl.loadStrategy}
                  </div>
                </div>
              ))}
              {templates.length === 0 && !loading && (
                <div className="col-span-full py-6 text-center text-xs text-slate-500">
                  No pipeline templates returned.
                </div>
              )}
            </div>
          </Panel>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel
              title="Version Diff Inspector"
              description="Compare two immutable pipeline versions via GET /api/v1/pipelines/:id/versions/diff."
            >
              <div className="space-y-4 p-5">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className={LABEL_CLASS}>Pipeline</label>
                    <select
                      className={SELECT_CLASS}
                      value={diffPipelineId}
                      onChange={(e) => setDiffPipelineId(e.target.value)}
                    >
                      <option value="">Select pipeline…</option>
                      {pipelines.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} (v{p.currentVersion})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Base Version</label>
                    <input
                      type="number"
                      min={1}
                      className={INPUT_CLASS}
                      value={baseVersion}
                      onChange={(e) => setBaseVersion(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Target Version</label>
                    <input
                      type="number"
                      min={1}
                      className={INPUT_CLASS}
                      value={targetVersion}
                      onChange={(e) => setTargetVersion(e.target.value)}
                    />
                  </div>
                </div>

                <Button variant="primary" onClick={() => void runDiff()} disabled={!diffPipelineId}>
                  <GitCompareArrows className="h-3.5 w-3.5" />
                  Compare Versions
                </Button>

                {diffResult && (
                  <div className="overflow-hidden rounded-md border border-slate-200 dark:border-slate-800">
                    <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                      <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                        v{diffResult.baseVersion} → v{diffResult.targetVersion}
                      </span>
                      <span>Changed: {diffResult.summary.changed}</span>
                      <span>Breaking: {diffResult.summary.breaking}</span>
                    </div>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {diffResult.diffs.map((entry) => (
                        <div key={entry.field} className="grid grid-cols-3 gap-2 px-3 py-2 text-xs">
                          <div className="font-mono text-slate-800 dark:text-slate-200" dir="ltr">
                            {entry.field}
                          </div>
                          <div>
                            <StatusLabel status={entry.impact} />
                          </div>
                          <div className="truncate font-mono text-[11px] text-slate-500" dir="ltr">
                            {entry.status}: {JSON.stringify(entry.before)} → {JSON.stringify(entry.after)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </Panel>

            <Panel
              title="Historical Backfill Queue"
              description="Split a time range into chunked PostgreSQL backfill executions via POST /api/v1/pipelines/:id/backfill."
            >
              <form onSubmit={(e) => void queueBackfill(e)} className="space-y-4 p-5">
                <div>
                  <label className={LABEL_CLASS}>Pipeline</label>
                  <select
                    className={SELECT_CLASS}
                    value={backfillPipelineId}
                    onChange={(e) => setBackfillPipelineId(e.target.value)}
                    required
                  >
                    <option value="">Select pipeline…</option>
                    {pipelines.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className={LABEL_CLASS}>Window Start (ISO date)</label>
                    <input
                      type="date"
                      className={INPUT_CLASS}
                      value={windowStart}
                      onChange={(e) => setWindowStart(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Window End (ISO date)</label>
                    <input
                      type="date"
                      className={INPUT_CLASS}
                      value={windowEnd}
                      onChange={(e) => setWindowEnd(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className={LABEL_CLASS}>Chunk Granularity</label>
                    <select
                      className={SELECT_CLASS}
                      value={granularity}
                      onChange={(e) =>
                        setGranularity(e.target.value as 'single' | 'daily' | 'weekly' | 'monthly')
                      }
                    >
                      <option value="single">Single Window</option>
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly</option>
                    </select>
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Partition Column</label>
                    <input
                      className={INPUT_CLASS}
                      value={partitionColumn}
                      onChange={(e) => setPartitionColumn(e.target.value)}
                      placeholder="updated_at"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <input
                    type="checkbox"
                    checked={replaceExistingWindow}
                    onChange={(e) => setReplaceExistingWindow(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  Replace existing destination window partitions
                </label>

                <Button type="submit" variant="primary" disabled={!backfillPipelineId}>
                  <CalendarClock className="h-3.5 w-3.5" />
                  Queue Backfill Windows
                </Button>
              </form>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
