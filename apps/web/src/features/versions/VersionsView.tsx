'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, RotateCcw } from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import type { PipelineVersionDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function VersionsView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [versions, setVersions] = useState<PipelineVersionDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ versions: PipelineVersionDto[] }>('/pipeline-versions');
      setVersions(data.versions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load pipeline versions.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  const rollback = async (v: PipelineVersionDto) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ pipeline: { code: string; currentVersion: number } }>(
        `/pipelines/${v.pipelineId}/rollback`,
        {
          method: 'POST',
          body: JSON.stringify({
            sourceVersionNumber: v.versionNumber,
            changeSummary: `Rolled back from v${v.versionNumber}`,
          }),
        },
      );
      setNotice(`Rolled back ${res.pipeline.code} to v${v.versionNumber} as v${res.pipeline.currentVersion}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rollback failed.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Governance"
        title="Versions & Rollback"
        description="Immutable pipeline version ledger backed by /api/v1/pipeline-versions. Rollbacks always append a new published version to preserve auditability."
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
          <Panel title={`Immutable Versions (${versions.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Pipeline ID</th>
                    <th className="px-5 py-3 text-start">Version</th>
                    <th className="px-5 py-3 text-start">State</th>
                    <th className="px-5 py-3 text-start">Summary</th>
                    <th className="px-5 py-3 text-start">Published By</th>
                    <th className="px-5 py-3 text-end">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {versions.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading versions…' : 'No pipeline versions found.'}
                      </td>
                    </tr>
                  ) : (
                    versions.map((v) => (
                      <tr key={v.id}>
                        <td className="px-5 py-3 font-mono text-xs text-slate-700 dark:text-slate-300">
                          #{v.pipelineId}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          v{v.versionNumber}
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={v.lifecycleState} />
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {v.changeSummary}
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-500">
                          {v.publishedBy ?? '—'}
                        </td>
                        <td className="px-5 py-3 text-end">
                          <Button size="sm" onClick={() => void rollback(v)}>
                            <RotateCcw className="h-3.5 w-3.5" />
                            Rollback as New
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
