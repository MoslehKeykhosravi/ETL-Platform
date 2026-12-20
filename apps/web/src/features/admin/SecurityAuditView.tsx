'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest, fetchPublicHealth } from '@/shared/api/client';
import type { HealthReport } from '@/shared/types/api';
import type { AuditLogDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { PageHeader, Panel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function SecurityAuditView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [health, setHealth] = useState<HealthReport | null>(null);
  const [logs, setLogs] = useState<AuditLogDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPublic = useCallback(async () => {
    try {
      setHealth(await fetchPublicHealth());
    } catch {
      // handled gracefully below
    }
  }, []);

  const loadAudit = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ auditLogs: AuditLogDto[] }>('/audit');
      setLogs(data.auditLogs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit trail.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void loadPublic();
    void loadAudit();
  }, [loadPublic, loadAudit]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Security & Audit Trail"
        description="Live server-side security configuration presence checks (no secret values exposed) and immutable audit events from /api/v1/audit."
        actions={
          firebaseUser ? (
            <Button onClick={() => void loadAudit()} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          ) : null
        }
      />

      {health && (
        <Panel title="Server Security Key Presence">
          <div className="grid gap-4 p-5 sm:grid-cols-3">
            {[
              { label: 'SECRET_ENCRYPTION_KEY', ok: health.securityReadiness.secretEncryptionKeyConfigured },
              { label: 'ETL_WORKER_API_TOKEN', ok: health.securityReadiness.workerApiTokenConfigured },
              { label: 'Firebase Admin Project', ok: health.securityReadiness.firebaseAdminConfigured },
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between rounded-md border border-slate-200 px-4 py-3 dark:border-slate-800"
              >
                <span className="font-mono text-xs text-slate-700 dark:text-slate-300">{item.label}</span>
                <span
                  className={
                    item.ok
                      ? 'font-mono text-xs font-medium text-emerald-700 dark:text-emerald-400'
                      : 'font-mono text-xs font-medium text-amber-700 dark:text-amber-400'
                  }
                >
                  {item.ok ? 'Present' : 'Unset'}
                </span>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {authLoading ? (
        <div className="text-sm text-slate-500">Checking authentication session…</div>
      ) : !firebaseUser ? (
        <AuthRequiredState message="Sign in with an authorized role (platform_admin, tenant_admin, or auditor) to inspect immutable audit trail entries." />
      ) : (
        <>
          {error && <ErrorBanner message={error} />}
          <Panel title={`Audit Events (${logs.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Time</th>
                    <th className="px-5 py-3 text-start">Actor</th>
                    <th className="px-5 py-3 text-start">Action</th>
                    <th className="px-5 py-3 text-start">Resource</th>
                    <th className="px-5 py-3 text-start">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {logs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading audit trail…' : 'No audit entries recorded.'}
                      </td>
                    </tr>
                  ) : (
                    logs.map((entry) => (
                      <tr key={entry.id}>
                        <td className="px-5 py-3 font-mono text-xs text-slate-500">
                          {new Date(entry.timestamp).toLocaleString()}
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-700 dark:text-slate-300">
                          {entry.actorEmail}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-indigo-700 dark:text-indigo-400">
                          {entry.action}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {entry.resourceType}#{entry.resourceId}
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {entry.summary}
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
