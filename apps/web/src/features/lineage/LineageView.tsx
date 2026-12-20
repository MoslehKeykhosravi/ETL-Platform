'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Code2, RefreshCw } from 'lucide-react';
import type { ColumnLineageEdge } from '@legacy/shared/lib/phase5-governance';
import { apiRequest } from '@/shared/api/client';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { PageHeader, Panel } from '@/shared/ui/LayoutPrimitives';
import { INPUT_CLASS, LABEL_CLASS, TEXTAREA_CLASS } from '@/shared/ui/formStyles';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function LineageView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [edges, setEdges] = useState<ColumnLineageEdge[]>([]);
  const [pipelineCount, setPipelineCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sql, setSql] = useState('SELECT o.id AS order_id, CAST(o.total AS DECIMAL) AS total_amt FROM sales.orders o');
  const [targetTable, setTargetTable] = useState('mart.fct_orders');
  const [parsedEdges, setParsedEdges] = useState<ColumnLineageEdge[]>([]);

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ pipelines: number; edges: ColumnLineageEdge[] }>('/lineage/graph');
      setPipelineCount(res.pipelines);
      setEdges(res.edges);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load lineage graph.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  const parseSql = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ edges: ColumnLineageEdge[] }>('/lineage/parse', {
        method: 'POST',
        body: JSON.stringify({ sql, targetTable }),
      });
      setParsedEdges(res.edges);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SQL lineage parse failed.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Governance"
        title="Column-Level Lineage"
        description="Tenant-scoped column graph derived from registered pipelines and metadata assets, plus a read-only SQL SELECT lineage parser."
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

          <Panel
            title="Read-Only SQL Column Parser"
            description="Mutating statements (INSERT, UPDATE, DELETE, DROP) are strictly rejected server-side."
          >
            <form onSubmit={(e) => void parseSql(e)} className="space-y-4 p-5">
              <div>
                <label className={LABEL_CLASS}>Target Table</label>
                <input
                  className={INPUT_CLASS}
                  dir="ltr"
                  value={targetTable}
                  onChange={(e) => setTargetTable(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>SQL SELECT Statement</label>
                <textarea
                  className={`${TEXTAREA_CLASS} font-mono text-xs`}
                  dir="ltr"
                  rows={4}
                  value={sql}
                  onChange={(e) => setSql(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" variant="primary">
                <Code2 className="h-3.5 w-3.5" />
                Parse Column Lineage
              </Button>
              {parsedEdges.length > 0 && (
                <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-start text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-900/50">
                      <tr>
                        <th className="px-4 py-2 text-start">Source</th>
                        <th className="px-4 py-2 text-start">Transform</th>
                        <th className="px-4 py-2 text-start">Target</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 font-mono dark:divide-slate-800" dir="ltr">
                      {parsedEdges.map((edge) => (
                        <tr key={edge.id}>
                          <td className="px-4 py-2 text-slate-700 dark:text-slate-300">
                            {edge.sourceTable}.{edge.sourceColumn}
                          </td>
                          <td className="px-4 py-2 text-indigo-600 dark:text-indigo-400">
                            {edge.transformType}
                          </td>
                          <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                            {edge.targetTable}.{edge.targetColumn}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </form>
          </Panel>

          <Panel
            title={`Catalog Lineage Graph (${edges.length} edges across ${pipelineCount} pipelines)`}
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-start text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-900/50">
                  <tr>
                    <th className="px-5 py-3 text-start">Pipeline</th>
                    <th className="px-5 py-3 text-start">Source Column</th>
                    <th className="px-5 py-3 text-start">Flow</th>
                    <th className="px-5 py-3 text-start">Destination Column</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono dark:divide-slate-800" dir="ltr">
                  {edges.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-8 text-center font-sans text-xs text-slate-500">
                        {loading ? 'Building lineage graph…' : 'No catalog lineage edges derived yet.'}
                      </td>
                    </tr>
                  ) : (
                    edges.slice(0, 100).map((edge) => (
                      <tr key={edge.id}>
                        <td className="px-5 py-2.5 text-slate-600 dark:text-slate-400">
                          {edge.pipelineCode}
                        </td>
                        <td className="px-5 py-2.5 text-slate-800 dark:text-slate-200">
                          {edge.sourceTable}.{edge.sourceColumn}
                        </td>
                        <td className="px-5 py-2.5">
                          <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                        </td>
                        <td className="px-5 py-2.5 text-slate-900 dark:text-slate-100">
                          {edge.targetTable}.{edge.targetColumn}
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
