'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import type { UserDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { SELECT_CLASS } from '@/shared/ui/formStyles';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

const ROLES = [
  'platform_admin',
  'tenant_admin',
  'data_engineer',
  'operator',
  'data_analyst',
  'data_steward',
  'auditor',
];

export function IamView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [users, setUsers] = useState<UserDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ users: UserDto[] }>('/users');
      setUsers(data.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load users.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  const updateRole = async (userId: number, role: string) => {
    setError(null);
    try {
      await apiRequest(`/users/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Users & Roles (IAM)"
        description="Manage workspace-scoped user accounts and 7-tier RBAC assignments via /api/v1/users."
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
          <Panel title={`Accounts (${users.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Email</th>
                    <th className="px-5 py-3 text-start">Display Name</th>
                    <th className="px-5 py-3 text-start">Status</th>
                    <th className="px-5 py-3 text-start">Role</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {users.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading users…' : 'No accounts visible.'}
                      </td>
                    </tr>
                  ) : (
                    users.map((u) => (
                      <tr key={u.id}>
                        <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                          {u.email}
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-400">
                          {u.displayName || '—'}
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={u.status} />
                        </td>
                        <td className="px-5 py-3">
                          <select
                            value={u.role}
                            onChange={(e) => void updateRole(u.id, e.target.value)}
                            aria-label={`Role for ${u.email}`}
                            className={`${SELECT_CLASS} w-44`}
                          >
                            {ROLES.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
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
