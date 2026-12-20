import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Code2, History, RotateCcw } from 'lucide-react';
import {
  diffPipelineVersions,
  formatDiffValue,
  summarizeVersionDiff,
  type DiffImpact,
} from '../../shared/lib/pipeline-phase3';
import { useApp } from '../../shared/lib/app-context';
import type { PipelineVersionDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';

interface VersionDiffViewerProps {
  versions: PipelineVersionDTO[];
  pipelineCode?: string;
  onRestoreVersion?: (versionNumber: number) => void;
  restoring?: boolean;
  compact?: boolean;
}

const IMPACT_STYLES: Record<DiffImpact, string> = {
  breaking:
    'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900/60',
  warning:
    'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900/60',
  compatible:
    'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900/60',
};

export function VersionDiffViewer({
  versions,
  pipelineCode,
  onRestoreVersion,
  restoring = false,
  compact = false,
}: VersionDiffViewerProps) {
  const { t } = useApp();
  const sorted = useMemo(
    () => [...versions].sort((a, b) => b.versionNumber - a.versionNumber),
    [versions],
  );

  const [baseNum, setBaseNum] = useState<number>(() => sorted[1]?.versionNumber ?? sorted[0]?.versionNumber ?? 0);
  const [targetNum, setTargetNum] = useState<number>(() => sorted[0]?.versionNumber ?? 0);
  const [changesOnly, setChangesOnly] = useState(true);
  const [rawView, setRawView] = useState(false);

  useEffect(() => {
    if (sorted.length === 0) return;
    if (!sorted.some((v) => v.versionNumber === targetNum)) {
      setTargetNum(sorted[0].versionNumber);
    }
    if (!sorted.some((v) => v.versionNumber === baseNum)) {
      setBaseNum(sorted[1]?.versionNumber ?? sorted[0].versionNumber);
    }
  }, [sorted, baseNum, targetNum]);

  const baseVersion = sorted.find((v) => v.versionNumber === baseNum) ?? sorted[1] ?? sorted[0];
  const targetVersion = sorted.find((v) => v.versionNumber === targetNum) ?? sorted[0];

  const allEntries = useMemo(
    () => diffPipelineVersions(baseVersion?.definitionJson, targetVersion?.definitionJson),
    [baseVersion, targetVersion],
  );
  const summary = useMemo(() => summarizeVersionDiff(allEntries), [allEntries]);
  const visibleEntries = changesOnly ? allEntries.filter((e) => e.status !== 'unchanged') : allEntries;

  if (sorted.length < 2) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-4 text-xs text-slate-500 dark:text-slate-400">
        Publish at least two immutable versions{pipelineCode ? ` for ${pipelineCode}` : ''} to inspect field-level diffs.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="text-slate-500 dark:text-slate-400" htmlFor="diff-base-ver">
            Base
          </label>
          <select
            id="diff-base-ver"
            value={baseVersion?.versionNumber ?? ''}
            onChange={(e) => setBaseNum(Number(e.target.value))}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
          >
            {sorted.map((v) => (
              <option key={v.id} value={v.versionNumber}>
                v{v.versionNumber} ({v.lifecycleState})
              </option>
            ))}
          </select>
          <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <label className="text-slate-500 dark:text-slate-400" htmlFor="diff-target-ver">
            Compare
          </label>
          <select
            id="diff-target-ver"
            value={targetVersion?.versionNumber ?? ''}
            onChange={(e) => setTargetNum(Number(e.target.value))}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
          >
            {sorted.map((v) => (
              <option key={v.id} value={v.versionNumber}>
                v{v.versionNumber} ({v.lifecycleState})
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setChangesOnly(true)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                changesOnly
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {t.phase3.changesOnly}
            </button>
            <button
              type="button"
              onClick={() => setChangesOnly(false)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                !changesOnly
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {t.phase3.allFields}
            </button>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setRawView((prev) => !prev)}>
            <Code2 className="w-3.5 h-3.5" />
            {rawView ? 'Table' : 'JSON'}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
          <span className="inline-flex items-center gap-1">
            <History className="w-3.5 h-3.5 text-slate-400" />
            {summary.changed} changed
          </span>
          <span className="text-emerald-700 dark:text-emerald-400">+{summary.added} added</span>
          <span className="text-rose-700 dark:text-rose-400">-{summary.removed} removed</span>
          {summary.breaking > 0 && (
            <span className={`px-1.5 py-0.5 rounded font-sans font-medium ${IMPACT_STYLES.breaking}`}>
              {summary.breaking} breaking
            </span>
          )}
          {summary.warning > 0 && (
            <span className={`px-1.5 py-0.5 rounded font-sans font-medium ${IMPACT_STYLES.warning}`}>
              {summary.warning} warning
            </span>
          )}
        </div>
        {onRestoreVersion && baseVersion && baseVersion.versionNumber !== sorted[0]?.versionNumber && (
          <Button
            size="sm"
            variant="secondary"
            disabled={restoring}
            onClick={() => onRestoreVersion(baseVersion.versionNumber)}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {t.phase3.restoreVersion} (v{baseVersion.versionNumber})
          </Button>
        )}
      </div>

      {rawView ? (
        <div className={`grid grid-cols-1 ${compact ? '' : 'md:grid-cols-2'} gap-3`} dir="ltr">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-3 py-1.5 text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
              v{baseVersion?.versionNumber} (base)
            </div>
            <pre className="p-3 text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 overflow-x-auto max-h-64">
              {JSON.stringify(baseVersion?.definitionJson ?? {}, null, 2)}
            </pre>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-3 py-1.5 text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
              v{targetVersion?.versionNumber} (compare)
            </div>
            <pre className="p-3 text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 overflow-x-auto max-h-64">
              {JSON.stringify(targetVersion?.definitionJson ?? {}, null, 2)}
            </pre>
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400">
                <th className="text-start font-medium px-3 py-2">Field</th>
                <th className="text-start font-medium px-3 py-2">v{baseVersion?.versionNumber}</th>
                <th className="text-start font-medium px-3 py-2">v{targetVersion?.versionNumber}</th>
                <th className="text-end font-medium px-3 py-2">Impact</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {visibleEntries.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-slate-500 dark:text-slate-400">
                    No differences detected between v{baseVersion?.versionNumber} and v{targetVersion?.versionNumber}.
                  </td>
                </tr>
              ) : (
                visibleEntries.map((entry) => {
                  const rowChanged = entry.status !== 'unchanged';
                  return (
                    <tr
                      key={entry.field}
                      className={rowChanged ? 'bg-white dark:bg-slate-900' : 'opacity-65'}
                    >
                      <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {entry.label}
                        <span className="block font-mono text-[10px] font-normal text-slate-400">
                          {entry.field}
                        </span>
                      </td>
                      <td
                        className={`px-3 py-2 font-mono text-[11px] break-all ${
                          entry.status === 'changed' || entry.status === 'removed'
                            ? 'bg-rose-50/70 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                        dir="ltr"
                      >
                        {formatDiffValue(entry.before)}
                      </td>
                      <td
                        className={`px-3 py-2 font-mono text-[11px] break-all ${
                          entry.status === 'changed' || entry.status === 'added'
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                        dir="ltr"
                      >
                        {formatDiffValue(entry.after)}
                      </td>
                      <td className="px-3 py-2 text-end whitespace-nowrap">
                        {rowChanged ? (
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium capitalize ${IMPACT_STYLES[entry.impact]}`}>
                            {entry.impact}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400">unchanged</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
