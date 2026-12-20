'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import type { DashboardSummaryDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { KpiCard, PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function DashboardView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [summary, setSummary] = useState<DashboardSummaryDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<DashboardSummaryDto>('/dashboard/summary');
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard summary.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Control Plane Telemetry"
        title="Operational Dashboard"
        description="Live tenant-scoped metrics computed directly from PostgreSQL operational tables via GET /api/v1/dashboard/summary. Freshness reports real elapsed minutes since the latest succeeded run."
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

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Accessible Tenants"
              value={summary ? summary.totalTenants : '—'}
              hint="Scoped to verified memberships"
            />
            <KpiCard
              label="Active Pipelines"
              value={summary ? `${summary.activePipelines} / ${summary.totalPipelines}` : '—'}
              hint="Published or scheduled"
            />
            <KpiCard
              label="Healthy Connections"
              value={summary ? `${summary.healthyConnections} / ${summary.totalConnections}` : '—'}
              hint="Registered source & target systems"
            />
            <KpiCard
              label="Data Freshness"
              value={
                summary
                  ? summary.avgFreshnessMinutes === null
                    ? '—'
                    : `${summary.avgFreshnessMinutes} min`
                  : '—'
              }
              hint="Since last succeeded execution"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="Executions (24h)" value={summary ? summary.executions24h : '—'} />
            <KpiCard
              label="Succeeded / Failed (24h)"
              value={summary ? `${summary.succeeded24h} / ${summary.failed24h}` : '—'}
            />
            <KpiCard
              label="Rows Loaded (24h)"
              value={summary ? summary.rowsLoaded24h.toLocaleString() : '—'}
            />
            <KpiCard
              label="Open Schema Drift"
              value={summary ? summary.openSchemaChanges : '—'}
              hint={summary ? `${summary.qualityRulesEnabled} quality rules active` : undefined}
            />
          </div>

          {summary && (
            <Panel
              title="Infrastructure Readiness"
              description="Current Control Plane and decoupled Data Plane configuration status."
            >
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] text-start text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                    <tr>
                      <th className="px-5 py-3 text-start">Component</th>
                      <th className="px-5 py-3 text-start">Plane</th>
                      <th className="px-5 py-3 text-start">Status</th>
                      <th className="px-5 py-3 text-start">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {summary.infrastructure.map((item) => (
                      <tr key={item.id}>
                        <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                          {item.name}
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {item.plane}
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={item.status} />
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {item.detail}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
