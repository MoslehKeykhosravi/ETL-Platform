import { useCallback, useEffect, useState } from 'react';
import { Building2, Pencil, Server, Settings, ShieldCheck, Trash2, Users } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_AUDIT, DEMO_WORKERS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime } from '../../shared/lib/format';
import { useTableState } from '../../shared/lib/use-table-state';
import type { WorkerHeartbeatDTO } from '../../shared/lib/phase4-ops';
import type {
  AuditLogDTO,
  AuthProviderType,
  TenantDTO,
  UserDTO,
} from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import {
  ActionIconButton,
  AddActionButton,
  EditSessionActions,
  RefreshIconButton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableEntityGrid,
  TableEntityGridCard,
  TableExportBar,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TablePagination,
  TableRow,
  TableState,
  TableToolbar,
  type SortDirection,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { InlineEditActions } from '../../shared/ui/InlineEditActions';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { QuotasBenchmarksSection } from './QuotasBenchmarksSection';

type RoleOption = { id: string; name: string; description: string };

function RoleOptions({ roles, current }: { roles: RoleOption[]; current: string }) {
  return (
    <>
      {!current && <option value="" disabled>{roles.length ? 'Choose a role' : 'No roles available'}</option>}
      {current && !roles.some((role) => role.id === current) && (
        <option value={current} disabled>{current.replace(/_/g, ' ')} (current)</option>
      )}
      {roles.map(({ id, name, description }) => (
        <option key={id} value={id} title={description}>{name}</option>
      ))}
    </>
  );
}

const roleScopeHint = 'Each tenant can have a different role. The account role applies without memberships. Platform administrators have global access.';

export function UsersRolesPage() {
  const { locale, notify, isPlatformAdmin, accessibleTenants, globalSearch, t } = useApp();
  const [users, setUsers] = useState<UserDTO[]>([]);
  const [tenants, setTenants] = useState<TenantDTO[]>([]);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [localSearch, setLocalSearch] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    displayName: '',
    username: '',
    authProvider: 'local' as AuthProviderType,
    ldapDn: '',
    email: '',
    initialPassword: '',
    status: 'active' as 'active' | 'disabled',
    role: '',
    tenantId: '',
    tenantRole: '',
  });

  const [viewTarget, setViewTarget] = useState<UserDTO | null>(null);
  const [detailMode, setDetailMode] = useState<'view' | 'edit'>('view');
  const [editTarget, setEditTarget] = useState<UserDTO | null>(null);
  const [sortKey, setSortKey] = useState<'id' | 'uid' | 'username' | 'displayName' | 'status' | 'role' | 'lastLogin' | 'auth' | 'tenants'>('id');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [editForm, setEditForm] = useState({
    displayName: '',
    email: '',
    authProvider: 'local' as AuthProviderType,
    ldapDn: '',
    role: '',
    status: 'active' as 'active' | 'disabled',
  });

  const [resetTarget, setResetTarget] = useState<UserDTO | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const [assignTarget, setAssignTarget] = useState<UserDTO | null>(null);
  const [assignments, setAssignments] = useState<Array<{ tenantId: number; role: string }>>([]);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, tRes, rRes] = await Promise.all([
        apiRequest<{ users: UserDTO[] }>('/users'),
        apiRequest<{ tenants: TenantDTO[] }>('/tenants'),
        apiRequest<{ roles: RoleOption[] }>('/roles/options'),
      ]);
      setUsers(uRes.users);
      setViewTarget((prev) => prev ? uRes.users.find((u) => u.id === prev.id) ?? null : null);
      setTenants(tRes.tenants);
      setRoles(rRes.roles);
      setCreateForm((prev) => ({
        ...prev,
        role: rRes.roles.some((r) => r.id === prev.role) ? prev.role : '',
        tenantRole: rRes.roles.some((r) => r.id === prev.tenantRole) ? prev.tenantRole : '',
        tenantId: prev.tenantId || (tRes.tenants[0] ? String(tRes.tenants[0].id) : ''),
      }));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load users.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const tenantList = tenants.length > 0 ? tenants : accessibleTenants;
  const tenantRoles = roles.filter((role) => role.id !== 'platform_admin');
  const accountRoles = isPlatformAdmin ? roles : tenantRoles;
  const roleNames = new Map(roles.map(({ id, name }) => [id, name]));
  const roleName = (id: string) => roleNames.get(id) ?? id.replace(/_/g, ' ');

  const toggleSort = (key: typeof sortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    }
  };

  const filtered = users
    .filter((u) => {
      const q = (localSearch || globalSearch).trim().toLowerCase();
      if (!q) return true;
      return (
        String(u.id).includes(q) ||
        (u.uid ?? '').toLowerCase().includes(q) ||
        (u.username ?? '').toLowerCase().includes(q) ||
        (u.email ?? '').toLowerCase().includes(q) ||
        (u.displayName ?? '').toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q) ||
        roleName(u.role).toLowerCase().includes(q) ||
        u.memberships?.some((m) => roleName(m.role).toLowerCase().includes(q))
      );
    })
    .sort((a, b) => {
      const dir = sortDir === 'desc' ? -1 : 1;
      if (sortKey === 'id') return (a.id - b.id) * dir;
      if (sortKey === 'uid') return (a.uid ?? '').localeCompare(b.uid ?? '') * dir;
      if (sortKey === 'username') return (a.username ?? '').localeCompare(b.username ?? '') * dir;
      if (sortKey === 'displayName') return (a.displayName ?? '').localeCompare(b.displayName ?? '') * dir;
      if (sortKey === 'status') return a.status.localeCompare(b.status) * dir;
      if (sortKey === 'auth') return a.authProvider.localeCompare(b.authProvider) * dir;
      if (sortKey === 'role') return roleName(a.role).localeCompare(roleName(b.role)) * dir;
      if (sortKey === 'tenants') {
        const left = (a.memberships ?? []).map((m) => m.tenantName || String(m.tenantId)).join(', ');
        const right = (b.memberships ?? []).map((m) => m.tenantName || String(m.tenantId)).join(', ');
        return left.localeCompare(right) * dir;
      }
      return (a.lastLoginAt ?? '').localeCompare(b.lastLoginAt ?? '') * dir;
    });
  const pagedUsers = filtered.slice((page - 1) * pageSize, page * pageSize);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        displayName: createForm.displayName.trim(),
        username: createForm.username.trim().toLowerCase(),
        authProvider: createForm.authProvider,
        ldapDn: createForm.ldapDn.trim(),
        email: createForm.email.trim().toLowerCase(),
        status: createForm.status,
        role: createForm.role,
        tenantAssignments:
          createForm.tenantId && createForm.role !== 'platform_admin'
            ? [
                {
                  tenantId: Number(createForm.tenantId),
                  role: createForm.tenantRole,
                },
              ]
            : [],
      };
      if (createForm.authProvider === 'local' && createForm.initialPassword.trim()) {
        payload.initialPassword = createForm.initialPassword;
      }
      const res = await apiRequest<{ user: UserDTO; warning?: string }>('/users', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const warning = createForm.authProvider === 'local' && res.warning;
      notify(warning ? `User created. ${warning}` : `User "${res.user.username}" created.`, warning ? 'warning' : 'success');
      setCreateOpen(false);
      setCreateForm((prev) => ({
        ...prev,
        displayName: '',
        username: '',
        ldapDn: '',
        email: '',
        initialPassword: '',
        role: '',
        tenantRole: '',
      }));
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create user.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openViewUser = (u: UserDTO) => {
    setViewTarget(u);
    setEditTarget(null);
    setDetailMode('view');
  };

  const openEditUser = (u: UserDTO) => {
    setViewTarget(u);
    setEditTarget(u);
    setDetailMode('edit');
    setEditForm({
      displayName: u.displayName || '',
      email: u.email || '',
      authProvider: u.authProvider === 'ldap' ? 'ldap' : 'local',
      ldapDn: u.ldapDn || '',
      role: u.role,
      status: u.status === 'disabled' ? 'disabled' : 'active',
    });
  };

  const cancelEditUser = () => {
    setEditTarget(null);
    setViewTarget(null);
    setDetailMode('view');
  };

  const handleUpdateUser = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!editTarget) return;
    if (!editForm.displayName.trim()) {
      notify('Full name is required.', 'warning');
      return;
    }
    setSubmitting(true);
    try {
      const body: Record<string, unknown> = {
        displayName: editForm.displayName.trim(),
        email: editForm.email.trim().toLowerCase(),
        authProvider: editForm.authProvider,
        ldapDn: editForm.ldapDn.trim(),
        status: editForm.status,
      };
      if (editForm.role !== editTarget.role) body.role = editForm.role;
      await apiRequest(`/users/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      notify(`Updated "${editTarget.username}".`, 'success');
      cancelEditUser();
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update user.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/users/${resetTarget.id}/password`, {
        method: 'PATCH',
        body: JSON.stringify({ password: newPassword }),
      });
      notify(`Password updated for "${resetTarget.username}".`, 'success');
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to reset password.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openTenantAssignments = (u: UserDTO) => {
    setAssignTarget(u);
    const existing = (u.memberships ?? [])
      .filter((m) => isPlatformAdmin || tenantList.some((tenant) => tenant.id === m.tenantId))
      .map(({ tenantId, role }) => ({ tenantId, role }));
    setAssignments(existing);
  };

  const handleSaveAssignments = async () => {
    if (!assignTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/users/${assignTarget.id}/tenants`, {
        method: 'PATCH',
        body: JSON.stringify({ assignments }),
      });
      notify(`Tenant assignments updated for "${assignTarget.username}".`, 'success');
      setAssignTarget(null);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update assignments.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveMembership = async (userId: number, tenantId: number) => {
    try {
      await apiRequest(`/users/${userId}/tenants/${tenantId}`, { method: 'DELETE' });
      setAssignments((prev) => prev.filter((item) => item.tenantId !== tenantId));
      notify('Removed user from tenant.', 'info');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to remove tenant assignment.', 'error');
    }
  };

  const addAssignmentRow = () => {
    const unused = tenantList.find((item) => !assignments.some((a) => a.tenantId === item.id));
    if (!unused) return;
    setAssignments((prev) => [...prev, { tenantId: unused.id, role: '' }]);
  };

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow="Administration"
        title={t.nav.iam}
        description="Create local accounts or grant LDAP access. Sign-in uses the account type automatically. Assign a tenant role for each workspace; tenant users can hold different roles."
        countLabel={visibleCountLabel([{ count: filtered.length, singular: 'user' }])}
        icon={Users}
      />

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            searchValue={localSearch}
            onSearchChange={(val) => {
              setLocalSearch(val);
              setPage(1);
            }}
            searchPlaceholder="Search users by ID, username, name, or role..."
            viewMode={viewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
            actions={
              <>
                <AddActionButton icon={Users} label="Create User" onClick={() => setCreateOpen(true)} />
                <RefreshIconButton label="Refresh users" onClick={() => void load()} spinning={loading} disabled={loading} />
              </>
            }
          />
        }
        footer={
          filtered.length > 0 ? (
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalItems={filtered.length}
              onPageChange={setPage}
              onPageSizeChange={(n) => {
                setPageSize(n);
                setPage(1);
              }}
              onExport={() =>
                downloadTableCsv(
                  'users',
                  ['ID', 'Code', 'Username', 'Full Name', 'Auth', 'Status', 'Account Role', 'Last Login'],
                  filtered.map((u) => [
                    u.id,
                    u.uid,
                    u.username,
                    u.displayName,
                    u.authProvider,
                    u.status,
                    roleName(u.role),
                    u.lastLoginAt,
                  ]),
                )
              }
              exportLabel="Export displayed users"
            />
          ) : undefined
        }
      >
        {loading ? (
          <div className="px-6 py-12 text-center text-sm text-ink-muted">{t.common.loading}</div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No users found"
            description="Create a user account and assign it to one or more tenants."
            icon={Users}
            action={
              <AddActionButton icon={Users} label="Create User" onClick={() => setCreateOpen(true)} />
            }
          />
        ) : viewMode === 'grid' ? (
          <TableEntityGrid>
            {pagedUsers.map((u) => (
              <TableEntityGridCard
                key={u.id}
                selected={viewTarget?.id === u.id}
                onClick={() => openViewUser(u)}
                title={u.displayName || u.username}
                subtitle={`#${u.id} · ${u.username}`}
                status={<StatusLabel status={u.status} />}
                meta={
                  <>
                    <p className="text-ink-secondary">Account: {roleName(u.role)}</p>
                    {u.role !== 'platform_admin' && u.memberships?.map((m) => (
                      <p key={m.tenantId} className="text-ink-muted">{m.tenantName || m.tenantCode}: {roleName(m.role)}</p>
                    ))}
                    <p className="text-ink-muted">
                      {u.authProvider === 'ldap' ? 'LDAP / AD' : 'Local'} · {formatDateTime(u.lastLoginAt, locale)}
                    </p>
                  </>
                }
                actions={
                  <ActionIconButton label={`Edit ${u.username}`} onClick={() => openEditUser(u)}>
                    <Pencil className="w-4 h-4" strokeWidth={1.7} />
                  </ActionIconButton>
                }
              />
            ))}
          </TableEntityGrid>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell
                  className="w-[76px]"
                  sortDir={sortKey === 'id' ? sortDir : null}
                  onSort={() => toggleSort('id')}
                >
                  ID
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'uid' ? sortDir : null} onSort={() => toggleSort('uid')}>
                  Code
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'username' ? sortDir : null} onSort={() => toggleSort('username')}>
                  Username
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'displayName' ? sortDir : null} onSort={() => toggleSort('displayName')}>
                  Full Name
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'auth' ? sortDir : null} onSort={() => toggleSort('auth')}>
                  Auth
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'status' ? sortDir : null} onSort={() => toggleSort('status')}>
                  Status
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'tenants' ? sortDir : null} onSort={() => toggleSort('tenants')}>Assigned Tenant(s)</TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'role' ? sortDir : null} onSort={() => toggleSort('role')}>
                  Account Role
                </TableHeaderCell>
                <TableHeaderCell
                  align="end"
                  sortDir={sortKey === 'lastLogin' ? sortDir : null}
                  onSort={() => toggleSort('lastLogin')}
                >
                  Last Login
                </TableHeaderCell>
                <TableHeaderCell align="end">Actions</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {pagedUsers.map((u) => {
                const membershipList = u.memberships ?? [];
                return (
                  <TableRow
                    key={u.id}
                    interactive
                    selected={viewTarget?.id === u.id}
                    onClick={() => openViewUser(u)}
                  >
                    <TableIdCell id={u.id} />
                    <TableCell mono className="whitespace-nowrap">
                      {u.uid || '—'}
                    </TableCell>
                    <TableCell mono className="font-medium text-ink whitespace-nowrap max-w-[180px] truncate">
                      <span title={u.username || u.email}>{u.username || u.email}</span>
                    </TableCell>
                    <TableCell className="text-ink-secondary max-w-[180px] truncate">
                      {u.displayName || '—'}
                    </TableCell>
                    <TableCell className="text-xs uppercase tracking-wide text-ink-muted whitespace-nowrap">
                      {u.authProvider === 'ldap' ? 'LDAP / AD' : 'Local'}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <StatusLabel status={u.status} />
                    </TableCell>
                    <TableCell className="text-xs text-ink-secondary">
                      {u.role === 'platform_admin' ? (
                        <span className="text-violet-700 dark:text-violet-400 font-medium whitespace-nowrap">All Tenants (Global)</span>
                      ) : membershipList.length === 0 ? (
                        <span className="text-ink-subtle">Unassigned</span>
                      ) : (
                        <div className="space-y-0.5">
                          {membershipList.map((m) => (
                            <div key={m.tenantId} className="whitespace-nowrap">
                              <span className="font-medium">{m.tenantName || m.tenantCode || `Tenant #${m.tenantId}`}</span>
                              <span className="text-ink-subtle ms-1.5">({roleName(m.role)})</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-ink-secondary whitespace-nowrap">
                      {roleName(u.role)}
                    </TableCell>
                    <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                      {formatDateTime(u.lastLoginAt, locale)}
                    </TableCell>
                    <TableCell align="end" className="whitespace-nowrap">
                      <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <ActionIconButton
                          label={`Edit ${u.username}`}
                          onClick={() => openEditUser(u)}
                        >
                          <Pencil className="w-4 h-4" strokeWidth={1.7} />
                        </ActionIconButton>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableContainer>

      <Dialog
        open={Boolean(viewTarget)}
        title={viewTarget ? viewTarget.displayName || viewTarget.username : ''}
        description={viewTarget ? `User ID: #${viewTarget.id} · Code: ${viewTarget.uid || '—'}` : ''}
        onClose={cancelEditUser}
        maxWidthClass="max-w-lg"
        footer={
          viewTarget ? (
            detailMode === 'edit' ? (
              <EditSessionActions saving={submitting} onCancel={cancelEditUser} onApply={() => void handleUpdateUser()} />
            ) : (
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="secondary" onClick={cancelEditUser}>
                  Close
                </Button>
                {viewTarget.role !== 'platform_admin' && (
                  <Button variant="secondary" onClick={() => openTenantAssignments(viewTarget)}>
                    Assign Tenants
                  </Button>
                )}
                {viewTarget.authProvider !== 'ldap' && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setResetTarget(viewTarget);
                      setNewPassword('');
                    }}
                  >
                    Reset Password
                  </Button>
                )}
                <Button variant="secondary" onClick={() => openEditUser(viewTarget)}>
                  Edit User
                </Button>
              </div>
            )
          ) : null
        }
      >
        {viewTarget && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (detailMode === 'edit') void handleUpdateUser();
            }}
          >
            {detailMode === 'edit' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Full Name" htmlFor="edit-user-name">
                  <input
                    id="edit-user-name"
                    required
                    className={inputClass}
                    value={editForm.displayName}
                    onChange={(e) => setEditForm({ ...editForm, displayName: e.target.value })}
                  />
                </Field>
                <Field label="Email" htmlFor="edit-user-email">
                  <input
                    id="edit-user-email"
                    type="email"
                    className={inputClass}
                    value={editForm.email}
                    onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                  />
                </Field>
                <Field label="Auth Provider" htmlFor="edit-user-auth">
                  <select
                    id="edit-user-auth"
                    className={inputClass}
                    value={editForm.authProvider}
                    onChange={(e) => setEditForm({ ...editForm, authProvider: e.target.value as AuthProviderType })}
                  >
                    <option value="local">Local Account</option>
                    <option value="ldap">LDAP / Active Directory</option>
                  </select>
                </Field>
                {editForm.authProvider === 'ldap' && (
                  <Field label="LDAP DN" htmlFor="edit-user-ldap">
                    <input
                      id="edit-user-ldap"
                      className={inputClass}
                      value={editForm.ldapDn}
                      onChange={(e) => setEditForm({ ...editForm, ldapDn: e.target.value })}
                    />
                  </Field>
                )}
                <Field label="Account Role" htmlFor="edit-user-role">
                  <select
                    id="edit-user-role"
                    className={inputClass}
                    value={editForm.role}
                    onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                  >
                    <RoleOptions roles={accountRoles} current={editForm.role} />
                  </select>
                </Field>
                <Field label="Status" htmlFor="edit-user-status">
                  <select
                    id="edit-user-status"
                    className={inputClass}
                    value={editForm.status}
                    onChange={(e) => setEditForm({ ...editForm, status: e.target.value as 'active' | 'disabled' })}
                  >
                    <option value="active">Active</option>
                    <option value="disabled">Disabled</option>
                  </select>
                </Field>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-slate-500">Username</p>
                  <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">{viewTarget.username}</p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-slate-500">Full Name</p>
                  <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">{viewTarget.displayName || '—'}</p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-slate-500">Email</p>
                  <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">{viewTarget.email || '—'}</p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-slate-500">Auth Provider</p>
                  <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                    {viewTarget.authProvider === 'ldap' ? 'LDAP / AD' : 'Local'}
                  </p>
                </div>
                {viewTarget.authProvider === 'ldap' && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 col-span-2">
                    <p className="text-slate-500">LDAP DN</p>
                    <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">{viewTarget.ldapDn || '—'}</p>
                  </div>
                )}
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-slate-500">Account Role</p>
                  <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">{roleName(viewTarget.role)}</p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-slate-500">Status</p>
                  <div className="mt-1">
                    <StatusLabel status={viewTarget.status} />
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 col-span-2">
                  <p className="text-slate-500">Assigned Tenants</p>
                  <p className="mt-1 text-slate-900 dark:text-slate-100">
                    {viewTarget.role === 'platform_admin'
                      ? 'All Tenants (Global)'
                      : (viewTarget.memberships ?? []).length === 0
                        ? 'Unassigned'
                        : (viewTarget.memberships ?? [])
                            .map((m) => `${m.tenantName || m.tenantCode} (${roleName(m.role)})`)
                            .join(', ')}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 col-span-2">
                  <p className="text-slate-500">Last Login</p>
                  <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                    {formatDateTime(viewTarget.lastLoginAt, locale)}
                  </p>
                </div>
              </div>
            )}
          </form>
        )}
        <p className="mt-3 text-xs text-ink-muted">{roleScopeHint}</p>
      </Dialog>

      {/* Create User Modal */}
      <Dialog
        open={createOpen}
        title="Create User"
        description="Create a local or LDAP / Active Directory account."
        onClose={() => setCreateOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleCreateUser} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Username" htmlFor="user-username">
              <input
                id="user-username"
                required
                className={inputClass}
                value={createForm.username}
                onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })}
                placeholder="sara.moradi"
              />
            </Field>
            <Field label="Auth Provider" htmlFor="user-auth-provider">
              <select
                id="user-auth-provider"
                className={inputClass}
                value={createForm.authProvider}
                onChange={(e) =>
                  setCreateForm({ ...createForm, authProvider: e.target.value as AuthProviderType })
                }
              >
                <option value="local">Local Account</option>
                <option value="ldap">LDAP / Active Directory</option>
              </select>
            </Field>
          </div>
          <Field label="Full Name" htmlFor="user-name">
            <input
              id="user-name"
              required
              className={inputClass}
              value={createForm.displayName}
              onChange={(e) => setCreateForm({ ...createForm, displayName: e.target.value })}
              placeholder="Sara Moradi"
            />
          </Field>
          {createForm.authProvider === 'local' ? (
            <Field
              label="Initial Password"
              htmlFor="user-pass"
              hint="Stored only as a salted scrypt hash; leave blank to assign later via Reset Password."
            >
              <input
                id="user-pass"
                type="password"
                autoComplete="new-password"
                className={inputClass}
                value={createForm.initialPassword}
                onChange={(e) => setCreateForm({ ...createForm, initialPassword: e.target.value })}
                placeholder="Minimum 8 characters"
              />
            </Field>
          ) : (
            <Field label="LDAP Distinguished Name (optional)" htmlFor="user-ldap-dn">
              <input
                id="user-ldap-dn"
                className={inputClass}
                value={createForm.ldapDn}
                onChange={(e) => setCreateForm({ ...createForm, ldapDn: e.target.value })}
                placeholder="CN=Sara Moradi,OU=Engineering,DC=corp,DC=local"
              />
            </Field>
          )}
          <Field label="Email (optional)" htmlFor="user-email">
            <input
              id="user-email"
              type="email"
              className={inputClass}
              value={createForm.email}
              onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
              placeholder="Optional contact address"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status" htmlFor="user-status">
              <select
                id="user-status"
                className={inputClass}
                value={createForm.status}
                onChange={(e) => setCreateForm({ ...createForm, status: e.target.value as 'active' | 'disabled' })}
              >
                <option value="active">Active</option>
                <option value="disabled">Disabled</option>
              </select>
            </Field>
            <Field label="Account Role" htmlFor="user-platform-role">
              <select
                id="user-platform-role"
                required
                className={inputClass}
                value={createForm.role}
                onChange={(e) => {
                  const role = e.target.value;
                  const tenantRole = createForm.tenantRole || role;
                  setCreateForm({ ...createForm, role, tenantRole: role === 'platform_admin' ? '' : tenantRole });
                }}
              >
                <RoleOptions roles={accountRoles} current={createForm.role} />
              </select>
            </Field>
          </div>
          {createForm.role !== 'platform_admin' && (
            <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
              <Field label="Initial Tenant" htmlFor="user-tenant">
                <select
                  id="user-tenant"
                  className={inputClass}
                  required={!isPlatformAdmin}
                  value={createForm.tenantId}
                  onChange={(e) => setCreateForm({ ...createForm, tenantId: e.target.value })}
                >
                  <option value="" disabled={!isPlatformAdmin}>{isPlatformAdmin ? 'No tenant yet' : 'Choose tenant'}</option>
                  {tenantList.map((ten) => (
                    <option key={ten.id} value={ten.id}>
                      {ten.name} ({ten.code})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Tenant Role" htmlFor="user-tenant-role">
                <select
                  id="user-tenant-role"
                  className={inputClass}
                  disabled={!createForm.tenantId}
                  required={Boolean(createForm.tenantId)}
                  value={createForm.tenantRole}
                  onChange={(e) => setCreateForm({ ...createForm, tenantRole: e.target.value })}
                >
                  <RoleOptions roles={tenantRoles} current={createForm.tenantRole} />
                </select>
              </Field>
            </div>
          )}
          <p className="text-xs text-ink-muted">{roleScopeHint}</p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="primary" type="submit" disabled={submitting}>
              {submitting ? 'Creating...' : 'Create User'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Reset Local Password Modal */}
      <Dialog
        open={Boolean(resetTarget)}
        title={resetTarget ? `Reset Password — ${resetTarget.username}` : 'Reset Password'}
        description="Set a new password for this local account. It is immediately stored as a salted scrypt hash."
        onClose={() => {
          setResetTarget(null);
          setNewPassword('');
        }}
        maxWidthClass="max-w-sm"
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          <Field label="New Password" htmlFor="reset-user-password">
            <input
              id="reset-user-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              className={inputClass}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimum 8 characters"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => {
                setResetTarget(null);
                setNewPassword('');
              }}
            >
              {t.common.cancel}
            </Button>
            <Button variant="primary" type="submit" disabled={submitting || newPassword.length < 8}>
              {submitting ? 'Updating...' : 'Update Password'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Tenant Assignments Modal */}
      <Dialog
        open={Boolean(assignTarget)}
        title={assignTarget ? `Tenant Assignments — ${assignTarget.displayName || assignTarget.username}` : 'Tenant Assignments'}
        description="Choose a role for each tenant. It takes precedence over the account role in that tenant."
        onClose={() => setAssignTarget(null)}
        maxWidthClass="max-w-lg"
      >
        {assignTarget && (
          <div className="space-y-4">
            {assignments.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                No tenants assigned yet. Add a tenant below to grant scoped access.
              </p>
            ) : (
              <div className="space-y-2.5">
                {assignments.map((row, idx) => (
                  <div key={`${row.tenantId}-${idx}`} className="flex items-center gap-2">
                    <select
                      aria-label="Assigned tenant"
                      className={inputClass}
                      value={row.tenantId}
                      onChange={(e) =>
                        setAssignments((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, tenantId: Number(e.target.value) } : item,
                          ),
                        )
                      }
                    >
                      {tenantList.map((ten) => (
                        <option key={ten.id} value={ten.id} disabled={assignments.some((a, i) => i !== idx && a.tenantId === ten.id)}>
                          {ten.name} ({ten.code})
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Tenant role"
                      className={inputClass}
                      value={row.role}
                      onChange={(e) =>
                        setAssignments((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, role: e.target.value } : item,
                          ),
                        )
                      }
                    >
                      <RoleOptions roles={tenantRoles} current={row.role} />
                    </select>
                    <button
                      type="button"
                      aria-label="Remove tenant"
                      onClick={() => {
                        const existing = (assignTarget.memberships ?? []).some((m) => m.tenantId === row.tenantId);
                        if (existing) {
                          void handleRemoveMembership(assignTarget.id, row.tenantId);
                        } else {
                          setAssignments((prev) => prev.filter((_, i) => i !== idx));
                        }
                      }}
                      className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
              <AddActionButton
                icon={Building2}
                label="Add Tenant"
                onClick={addAssignmentRow}
                disabled={!tenantRoles.length || assignments.length >= tenantList.length}
              />
              <div className="flex items-center gap-2">
                <Button variant="secondary" onClick={() => setAssignTarget(null)}>
                  {t.common.cancel}
                </Button>
                <Button variant="primary" disabled={submitting || assignments.some((a) => !a.role)} onClick={() => void handleSaveAssignments()}>
                  {submitting ? 'Saving...' : 'Save Assignments'}
                </Button>
              </div>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

export function SecurityAuditPage() {
  const { isLiveMode, locale, t } = useApp();
  const [events, setEvents] = useState<AuditLogDTO[]>(() => (isLiveMode ? [] : DEMO_AUDIT));
  const [loading, setLoading] = useState<boolean>(isLiveMode);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const auditTable = useTableState<
    AuditLogDTO,
    'id' | 'timestamp' | 'actor' | 'action' | 'resource' | 'summary'
  >({
    rows: events,
    searchText: (evt) =>
      `${evt.id} ${evt.timestamp} ${evt.actorEmail} ${evt.action} ${evt.resourceType} ${evt.resourceId} ${evt.summary}`,
    sortValue: (evt, key) => {
      if (key === 'id') return evt.id;
      if (key === 'timestamp') return evt.timestamp;
      if (key === 'actor') return evt.actorEmail;
      if (key === 'action') return evt.action;
      if (key === 'resource') return `${evt.resourceType}:${evt.resourceId}`;
      return evt.summary;
    },
    initialSort: 'timestamp',
    initialDir: 'desc',
  });

  const loadEvents = useCallback(() => {
    if (!isLiveMode) {
      setEvents(DEMO_AUDIT);
      setLoading(false);
      return;
    }
    setLoading(true);
    apiRequest<{ events: AuditLogDTO[] }>('/audit')
      .then((res) => setEvents(res.events))
      .catch(() => setEvents([]))
      .finally(() => setLoading(false));
  }, [isLiveMode]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <SectionHero
        eyebrow="Governance & Security"
        title={t.nav.security}
        description="Immutable security and governance audit trail stored in PostgreSQL audit_logs."
        countLabel={visibleCountLabel([{ count: events.length, singular: 'event' }])}
        icon={ShieldCheck}
      />
      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            searchValue={auditTable.search}
            onSearchChange={auditTable.onSearchChange}
            searchPlaceholder="Search audit events by ID, actor, action, or summary..."
            viewMode={viewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
            actions={
              <RefreshIconButton label="Refresh audit events" onClick={loadEvents} spinning={loading} disabled={loading} />
            }
          />
        }
        footer={
          auditTable.filtered.length > 0 ? (
            <TablePagination
              page={auditTable.page}
              pageSize={auditTable.pageSize}
              totalItems={auditTable.filtered.length}
              onPageChange={auditTable.setPage}
              onPageSizeChange={auditTable.setPageSize}
              onExport={() =>
                downloadTableCsv(
                  'audit-events',
                  ['ID', 'Timestamp', 'Actor', 'Action', 'Resource', 'Summary'],
                  auditTable.pageRows.map((evt) => [
                    evt.id,
                    evt.timestamp,
                    evt.actorEmail,
                    evt.action,
                    `${evt.resourceType}:${evt.resourceId}`,
                    evt.summary,
                  ]),
                )
              }
              exportLabel="Export displayed audit events"
            />
          ) : undefined
        }
      >
        {loading ? (
          <div className="px-6 py-12 text-center text-sm text-ink-muted">{t.common.loading}</div>
        ) : auditTable.filtered.length === 0 ? (
          <EmptyState
            title="No audit events recorded"
            description="Security and governance actions will appear here automatically."
            icon={ShieldCheck}
          />
        ) : viewMode === 'grid' ? (
          <TableEntityGrid>
            {auditTable.pageRows.map((evt) => (
              <TableEntityGridCard
                key={evt.id}
                title={evt.action}
                subtitle={`#${evt.id} · ${formatDateTime(evt.timestamp, locale)}`}
                meta={
                  <>
                    <p className="text-ink-secondary truncate">{evt.actorEmail}</p>
                    <p className="text-ink-muted truncate">{evt.summary}</p>
                  </>
                }
              />
            ))}
          </TableEntityGrid>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell
                  className="w-[76px]"
                  sortDir={auditTable.sortKey === 'id' ? auditTable.sortDir : null}
                  onSort={() => auditTable.toggleSort('id')}
                >
                  ID
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={auditTable.sortKey === 'timestamp' ? auditTable.sortDir : null}
                  onSort={() => auditTable.toggleSort('timestamp')}
                >
                  Timestamp
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={auditTable.sortKey === 'actor' ? auditTable.sortDir : null}
                  onSort={() => auditTable.toggleSort('actor')}
                >
                  Actor
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={auditTable.sortKey === 'action' ? auditTable.sortDir : null}
                  onSort={() => auditTable.toggleSort('action')}
                >
                  Action
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={auditTable.sortKey === 'resource' ? auditTable.sortDir : null}
                  onSort={() => auditTable.toggleSort('resource')}
                >
                  Resource
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={auditTable.sortKey === 'summary' ? auditTable.sortDir : null}
                  onSort={() => auditTable.toggleSort('summary')}
                >
                  Summary
                </TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {auditTable.pageRows.length === 0 ? (
                <TableState colSpan={6}>No audit events match this search.</TableState>
              ) : auditTable.pageRows.map((evt) => (
                <TableRow key={evt.id}>
                  <TableIdCell id={evt.id} />
                  <TableCell mono className="text-ink-muted whitespace-nowrap">
                    {formatDateTime(evt.timestamp, locale)}
                  </TableCell>
                  <TableCell className="text-ink-secondary whitespace-nowrap max-w-[200px] truncate">
                    {evt.actorEmail}
                  </TableCell>
                  <TableCell mono className="text-ink whitespace-nowrap">
                    {evt.action}
                  </TableCell>
                  <TableCell mono className="text-ink-muted whitespace-nowrap">
                    {evt.resourceType}:{evt.resourceId}
                  </TableCell>
                  <TableCell className="text-xs text-ink-secondary max-w-[320px] truncate">
                    <span title={evt.summary}>{evt.summary}</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableContainer>
    </div>
  );
}

export function InfrastructurePage() {
  const { isLiveMode, infrastructure, locale, t } = useApp();
  const [workers, setWorkers] = useState<WorkerHeartbeatDTO[]>(() => (isLiveMode ? [] : DEMO_WORKERS));
  const [loadingWorkers, setLoadingWorkers] = useState<boolean>(isLiveMode);
  const [workerViewMode, setWorkerViewMode] = useState<'table' | 'grid'>('table');
  const [infraViewMode, setInfraViewMode] = useState<'table' | 'grid'>('table');
  const infraTable = useTableState({
    rows: infrastructure,
    searchText: (row) => `${row.id} ${row.name} ${row.plane} ${row.configuredVia} ${row.detail} ${row.status}`,
    sortValue: (row, key) => {
      if (key === 'id') return row.id;
      if (key === 'name') return row.name;
      if (key === 'plane') return row.plane;
      if (key === 'config') return row.configuredVia;
      if (key === 'detail') return row.detail;
      return row.status;
    },
    initialSort: 'name',
  });
  const workerTable = useTableState({
    rows: workers,
    searchText: (row) => `${row.workerId} ${row.hostname} ${row.health} ${row.version} ${row.queue} ${row.capabilities.join(' ')}`,
    sortValue: (row, key) => {
      if (key === 'id') return row.workerId;
      if (key === 'hostname') return row.hostname;
      if (key === 'health') return row.health;
      if (key === 'version') return row.version;
      if (key === 'load') return row.activeJobs;
      if (key === 'capabilities') return row.capabilities.join(', ');
      return row.lastHeartbeatAt ?? '';
    },
    initialSort: 'hostname',
  });

  const loadWorkers = useCallback(async () => {
    if (!isLiveMode) {
      setWorkers(DEMO_WORKERS);
      return;
    }
    setLoadingWorkers(true);
    try {
      const res = await apiRequest<{ workers: WorkerHeartbeatDTO[] }>('/workers');
      setWorkers(res.workers);
    } catch {
      setWorkers([]);
    } finally {
      setLoadingWorkers(false);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void loadWorkers();
  }, [loadWorkers]);

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <SectionHero
        eyebrow="Operations"
        title={t.nav.infrastructure}
        description="Transparent architectural plane health and live Python Data Plane worker heartbeat registry."
        countLabel={visibleCountLabel([{ count: workers.length, singular: 'worker' }])}
        icon={Server}
      />
      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Service & Integration Matrix"
            subtitle="Configured infrastructure planes and runtime dependencies."
            searchValue={infraTable.search}
            onSearchChange={infraTable.onSearchChange}
            searchPlaceholder="Search infrastructure..."
            viewMode={infraViewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setInfraViewMode(mode === 'grid' ? 'grid' : 'table')}
          />
        }
        footer={
          <TablePagination
            page={infraTable.page}
            pageSize={infraTable.pageSize}
            totalItems={infraTable.filtered.length}
            onPageChange={infraTable.setPage}
            onPageSizeChange={infraTable.setPageSize}
            exportLabel="Export displayed infrastructure"
            onExport={() =>
              downloadTableCsv(
                'infrastructure',
                ['ID', 'Component', 'Plane', 'Configuration', 'Detail', 'Status'],
                infraTable.pageRows.map((svc) => [svc.id, svc.name, svc.plane, svc.configuredVia, svc.detail, svc.status]),
              )
            }
          />
        }
      >
        {infraViewMode === 'grid' ? (
          <TableEntityGrid>
            {infraTable.pageRows.map((svc) => (
              <TableEntityGridCard
                key={svc.id}
                title={svc.name}
                subtitle={`${svc.id} · ${svc.plane}`}
                status={<StatusLabel status={svc.status} />}
                meta={<p className="text-ink-muted truncate">{svc.detail}</p>}
              />
            ))}
          </TableEntityGrid>
        ) : (
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell className="w-[120px]" sortDir={infraTable.sortKey === 'id' ? infraTable.sortDir : null} onSort={() => infraTable.toggleSort('id')}>ID</TableHeaderCell>
              <TableHeaderCell sortDir={infraTable.sortKey === 'name' ? infraTable.sortDir : null} onSort={() => infraTable.toggleSort('name')}>Component</TableHeaderCell>
              <TableHeaderCell sortDir={infraTable.sortKey === 'plane' ? infraTable.sortDir : null} onSort={() => infraTable.toggleSort('plane')}>Plane</TableHeaderCell>
              <TableHeaderCell sortDir={infraTable.sortKey === 'config' ? infraTable.sortDir : null} onSort={() => infraTable.toggleSort('config')}>Configuration</TableHeaderCell>
              <TableHeaderCell sortDir={infraTable.sortKey === 'detail' ? infraTable.sortDir : null} onSort={() => infraTable.toggleSort('detail')}>Detail</TableHeaderCell>
              <TableHeaderCell align="end" sortDir={infraTable.sortKey === 'status' ? infraTable.sortDir : null} onSort={() => infraTable.toggleSort('status')}>Status</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {infraTable.pageRows.length === 0 ? (
              <TableState colSpan={6}>No infrastructure components match this search.</TableState>
            ) : infraTable.pageRows.map((svc) => (
              <TableRow key={svc.id}>
                <TableIdCell id={svc.id} prefix="" className="w-[120px]" />
                <TableCell className="text-xs font-medium text-ink whitespace-nowrap">
                  {svc.name}
                </TableCell>
                <TableCell className="text-xs text-ink-muted whitespace-nowrap">
                  {svc.plane}
                </TableCell>
                <TableCell mono className="text-[11px] text-ink-muted whitespace-nowrap">
                  {svc.configuredVia}
                </TableCell>
                <TableCell className="text-xs text-ink-secondary max-w-[300px] truncate">
                  <span title={svc.detail}>{svc.detail}</span>
                </TableCell>
                <TableCell align="end" className="whitespace-nowrap">
                  <StatusLabel status={svc.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        )}
      </TableContainer>

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Worker Heartbeat Registry"
            subtitle="Workers register via POST /api/v1/workers/heartbeat using ETL_WORKER_API_TOKEN (online <= 90s, stale <= 5m)."
            searchValue={workerTable.search}
            onSearchChange={workerTable.onSearchChange}
            searchPlaceholder="Search workers..."
            viewMode={workerViewMode === 'grid' ? 'grid' : 'list'}
            onViewModeChange={(mode) => setWorkerViewMode(mode === 'grid' ? 'grid' : 'table')}
            actions={
              <RefreshIconButton
                label="Refresh workers"
                onClick={loadWorkers}
                spinning={loadingWorkers}
                disabled={loadingWorkers}
              />
            }
          />
        }
        footer={
          workerTable.filtered.length > 0 ? (
            <TablePagination
              page={workerTable.page}
              pageSize={workerTable.pageSize}
              totalItems={workerTable.filtered.length}
              onPageChange={workerTable.setPage}
              onPageSizeChange={workerTable.setPageSize}
              exportLabel="Export displayed workers"
              onExport={() =>
                downloadTableCsv(
                  'workers',
                  ['ID', 'Hostname', 'Health', 'Version', 'Queue', 'Last Heartbeat'],
                  workerTable.pageRows.map((w) => [w.workerId, w.hostname, w.health, w.version, w.queue, w.lastHeartbeatAt ?? '']),
                )
              }
            />
          ) : undefined
        }
      >
        {workers.length === 0 ? (
          <EmptyState
            title="No workers registered"
            description="No workers have reported a heartbeat yet. Point Python workers to POST /api/v1/workers/heartbeat with ETL_WORKER_API_TOKEN."
            icon={Server}
          />
        ) : workerViewMode === 'grid' ? (
          <TableEntityGrid>
            {workerTable.pageRows.map((w) => (
              <TableEntityGridCard
                key={w.workerId}
                title={w.hostname}
                subtitle={w.workerId}
                status={<StatusLabel status={w.health} />}
                meta={
                  <>
                    <p className="font-mono text-ink-muted">v{w.version} · {w.queue}</p>
                    <p className="text-ink-muted">{w.activeJobs} active · {formatDateTime(w.lastHeartbeatAt, locale)}</p>
                  </>
                }
              />
            ))}
          </TableEntityGrid>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell className="w-[140px]" sortDir={workerTable.sortKey === 'id' ? workerTable.sortDir : null} onSort={() => workerTable.toggleSort('id')}>ID</TableHeaderCell>
                <TableHeaderCell sortDir={workerTable.sortKey === 'hostname' ? workerTable.sortDir : null} onSort={() => workerTable.toggleSort('hostname')}>Hostname</TableHeaderCell>
                <TableHeaderCell sortDir={workerTable.sortKey === 'health' ? workerTable.sortDir : null} onSort={() => workerTable.toggleSort('health')}>Health</TableHeaderCell>
                <TableHeaderCell sortDir={workerTable.sortKey === 'version' ? workerTable.sortDir : null} onSort={() => workerTable.toggleSort('version')}>Version / Queue</TableHeaderCell>
                <TableHeaderCell sortDir={workerTable.sortKey === 'load' ? workerTable.sortDir : null} onSort={() => workerTable.toggleSort('load')}>Load</TableHeaderCell>
                <TableHeaderCell sortDir={workerTable.sortKey === 'capabilities' ? workerTable.sortDir : null} onSort={() => workerTable.toggleSort('capabilities')}>Capabilities</TableHeaderCell>
                <TableHeaderCell align="end" sortDir={workerTable.sortKey === 'heartbeat' ? workerTable.sortDir : null} onSort={() => workerTable.toggleSort('heartbeat')}>Last Heartbeat</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {workerTable.pageRows.length === 0 ? (
                <TableState colSpan={7}>No workers match this search.</TableState>
              ) : workerTable.pageRows.map((w) => (
                <TableRow key={w.workerId}>
                  <TableIdCell id={w.workerId} prefix="" className="w-[140px] max-w-[160px] truncate" />
                  <TableCell mono className="text-xs text-ink whitespace-nowrap">
                    {w.hostname}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <StatusLabel status={w.health} />
                  </TableCell>
                  <TableCell className="text-xs text-ink-muted whitespace-nowrap">
                    <span className="font-mono">v{w.version}</span>
                    <span className="text-ink-subtle mx-1.5">/</span>
                    <span className="font-mono">{w.queue}</span>
                  </TableCell>
                  <TableCell className="text-xs tabular-nums text-ink-secondary whitespace-nowrap">
                    <div>{w.activeJobs} active job{w.activeJobs === 1 ? '' : 's'}</div>
                    <div className="text-[11px] text-ink-muted">
                      CPU {w.cpuPercent.toFixed(1)}% · {Math.round(w.memoryMb)} MB
                    </div>
                  </TableCell>
                  <TableCell mono className="text-[11px] text-ink-muted max-w-[220px] truncate">
                    <span title={w.capabilities.join(', ')}>{w.capabilities.join(', ') || '—'}</span>
                  </TableCell>
                  <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                    {formatDateTime(w.lastHeartbeatAt, locale)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableContainer>
      <QuotasBenchmarksSection />
    </div>
  );
}

export function SettingsPage() {
  const { isLiveMode, notify, t } = useApp();
  const initialDefaults = {
    defaultBatchSize: 50000,
    defaultConcurrency: 4,
    defaultRetryCount: 3,
    executionTimeoutSeconds: 3600,
    logRetentionDays: 90,
    defaultTimezone: 'UTC',
  };
  const [savedForm, setSavedForm] = useState(initialDefaults);
  const [form, setForm] = useState(initialDefaults);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isLiveMode) return;
    apiRequest<{ settings: Record<string, Record<string, unknown>> }>('/settings')
      .then((res) => {
        const defaults = res.settings?.['etl_defaults'];
        if (defaults) {
          setSavedForm((prev) => {
            const next = {
              ...prev,
              defaultBatchSize: Number(defaults.defaultBatchSize ?? prev.defaultBatchSize),
              defaultConcurrency: Number(defaults.defaultConcurrency ?? prev.defaultConcurrency),
              defaultRetryCount: Number(defaults.defaultRetryCount ?? prev.defaultRetryCount),
              executionTimeoutSeconds: Number(defaults.executionTimeoutSeconds ?? prev.executionTimeoutSeconds),
              logRetentionDays: Number(defaults.logRetentionDays ?? prev.logRetentionDays),
              defaultTimezone: String(defaults.defaultTimezone ?? prev.defaultTimezone),
            };
            setForm(next);
            return next;
          });
        }
      })
      .catch(() => {});
  }, [isLiveMode]);

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!isLiveMode) {
      setSavedForm(form);
      setEditing(false);
      notify('Preview mode: changes updated locally. Sign in to persist in PostgreSQL.', 'warning');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/settings/etl_defaults', {
        method: 'PUT',
        body: JSON.stringify({ category: 'execution', valueJson: form }),
      });
      setSavedForm(form);
      setEditing(false);
      notify('Workspace defaults persisted to PostgreSQL.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelEdit = () => {
    setForm(savedForm);
    setEditing(false);
  };

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow="Administration"
        title={t.nav.settings}
        description="Default batch sizing, retry policies, retention windows, and localization settings."
        icon={Settings}
      />
      <Panel
        title="ETL Execution Defaults"
        subtitle={editing ? 'Editing defaults — Apply saves changes, Cancel restores the previous values.' : 'Click edit to modify default execution parameters.'}
        action={
          editing ? (
            <InlineEditActions
              onSave={() => void handleSave()}
              onCancel={handleCancelEdit}
              saving={saving}
              saveLabel="Apply"
              cancelLabel="Cancel"
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditing(true)}
              title="Edit defaults"
              aria-label="Edit defaults"
              className="w-7 h-7 rounded-[var(--gradian-radius-sm)] inline-flex items-center justify-center text-ink-muted bg-surface-muted border border-line hover:text-accent-ink hover:bg-accent-soft hover:border-[var(--gradian-primary-border)] transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
            >
              <Pencil className="w-3.5 h-3.5" strokeWidth={1.65} aria-hidden="true" />
            </button>
          )
        }
      >
        <form onSubmit={handleSave} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Field label="Default Batch Size" htmlFor="st-batch">
              <input
                id="st-batch"
                type="number"
                disabled={!editing}
                className={inputClass}
                value={form.defaultBatchSize}
                onChange={(e) => setForm({ ...form, defaultBatchSize: Number(e.target.value) })}
              />
            </Field>
            <Field label="Default Concurrency" htmlFor="st-conc">
              <input
                id="st-conc"
                type="number"
                disabled={!editing}
                className={inputClass}
                value={form.defaultConcurrency}
                onChange={(e) => setForm({ ...form, defaultConcurrency: Number(e.target.value) })}
              />
            </Field>
            <Field label="Retry Policy Attempts" htmlFor="st-retry">
              <input
                id="st-retry"
                type="number"
                disabled={!editing}
                className={inputClass}
                value={form.defaultRetryCount}
                onChange={(e) => setForm({ ...form, defaultRetryCount: Number(e.target.value) })}
              />
            </Field>
            <Field label="Execution Timeout (s)" htmlFor="st-timeout">
              <input
                id="st-timeout"
                type="number"
                disabled={!editing}
                className={inputClass}
                value={form.executionTimeoutSeconds}
                onChange={(e) => setForm({ ...form, executionTimeoutSeconds: Number(e.target.value) })}
              />
            </Field>
            <Field label="Log Retention (Days)" htmlFor="st-ret">
              <input
                id="st-ret"
                type="number"
                disabled={!editing}
                className={inputClass}
                value={form.logRetentionDays}
                onChange={(e) => setForm({ ...form, logRetentionDays: Number(e.target.value) })}
              />
            </Field>
            <Field label="Default Timezone" htmlFor="st-tz">
              <input
                id="st-tz"
                disabled={!editing}
                className={inputClass}
                value={form.defaultTimezone}
                onChange={(e) => setForm({ ...form, defaultTimezone: e.target.value })}
              />
            </Field>
          </div>
          {editing && (
            <div className="flex items-center justify-end pt-2 border-t border-line-subtle">
              <InlineEditActions
                saveType="submit"
                onCancel={handleCancelEdit}
                saving={saving}
                saveLabel="Apply"
                cancelLabel="Cancel"
              />
            </div>
          )}
        </form>
      </Panel>
    </div>
  );
}
