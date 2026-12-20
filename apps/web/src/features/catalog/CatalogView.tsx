'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import type { MetadataAssetDto, SchemaChangeDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function CatalogView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [assets, setAssets] = useState<MetadataAssetDto[]>([]);
  const [changes, setChanges] = useState<SchemaChangeDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{
        assets: MetadataAssetDto[];
        schemaChanges: SchemaChangeDto[];
      }>('/metadata');
      setAssets(data.assets);
      setChanges(data.schemaChanges);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load catalog metadata.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  const resolveChange = async (changeId: number, resolutionStatus: 'approved' | 'blocked') => {
    setError(null);
    try {
      await apiRequest(`/schema-changes/${changeId}/resolve`, {
        method: 'PATCH',
        body: JSON.stringify({ resolutionStatus }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve schema change.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Integration"
        title="Data Catalog & Schema Drift"
        description="Inspect synced table metadata and approve or block detected schema changes via /api/v1/metadata and /api/v1/schema-changes."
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

          <Panel title={`Catalog Assets (${assets.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Asset</th>
                    <th className="px-5 py-3 text-start">Domain</th>
                    <th className="px-5 py-3 text-start">Sensitivity</th>
                    <th className="px-5 py-3 text-end">Est. Rows</th>
                    <th className="px-5 py-3 text-start">Quality</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {assets.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading catalog…' : 'No metadata assets discovered yet.'}
                      </td>
                    </tr>
                  ) : (
                    assets.map((a) => (
                      <tr key={a.id}>
                        <td className="px-5 py-3 font-mono text-xs text-slate-900 dark:text-slate-100">
                          {a.databaseName}.{a.schemaName}.{a.tableName}
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {a.domain}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {a.sensitivity}
                        </td>
                        <td className="px-5 py-3 text-end font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                          {Number(a.rowCountEstimate).toLocaleString()}
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={a.qualityStatus} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title={`Schema Changes (${changes.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Table / Column</th>
                    <th className="px-5 py-3 text-start">Change</th>
                    <th className="px-5 py-3 text-start">Severity</th>
                    <th className="px-5 py-3 text-start">Resolution</th>
                    <th className="px-5 py-3 text-end">Steward Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {changes.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading schema drift…' : 'No schema changes recorded.'}
                      </td>
                    </tr>
                  ) : (
                    changes.map((c) => (
                      <tr key={c.id}>
                        <td className="px-5 py-3 font-mono text-xs text-slate-900 dark:text-slate-100">
                          {c.schemaName}.{c.tableName}
                          {c.columnName ? `.${c.columnName}` : ''}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {c.changeType}
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={c.severity} />
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={c.resolutionStatus} />
                        </td>
                        <td className="px-5 py-3 text-end">
                          <div className="inline-flex gap-1.5">
                            <Button size="sm" onClick={() => void resolveChange(c.id, 'approved')}>
                              Approve
                            </Button>
                            <Button size="sm" onClick={() => void resolveChange(c.id, 'blocked')}>
                              Block
                            </Button>
                          </div>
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
