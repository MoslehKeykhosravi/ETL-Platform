import { useCallback, useEffect, useState } from 'react';
import { Building2, KeyRound, Pencil, Plus, RefreshCw, Server, Settings, ShieldCheck, Trash2, Users } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_AUDIT, DEMO_WORKERS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type { WorkerHeartbeatDTO } from '../../shared/lib/phase4-ops';
import type {
  AuditLogDTO,
  AuthProviderType,
  TenantDTO,
  TenantMembershipDTO,
  UserDTO,
  UserRole,
} from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import {
  ActionIconButton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TablePagination,
  TableRow,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { InlineEditActions } from '../../shared/ui/InlineEditActions';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { QuotasBenchmarksSection } from './QuotasBenchmarksSection';

const PLATFORM_ROLES: UserRole[] = [
  'platform_admin',
  'tenant_admin',
  'data_engineer',
  'operator',
  'data_analyst',
  'data_steward',
  'auditor',
];

const TENANT_ROLES: Exclude<UserRole, 'platform_admin'>[] = [
  'tenant_admin',
  'data_engineer',
  'operator',
  'data_analyst',
  'data_steward',
  'auditor',
];

export function UsersRolesPage() {
  const { locale, notify, isPlatformAdmin, accessibleTenants, globalSearch, t } = useApp();
  const [users, setUsers] = useState<UserDTO[]>([]);
  const [tenants, setTenants] = useState<TenantDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [localSearch, setLocalSearch] = useState('');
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
    role: 'data_analyst' as UserRole,
    tenantId: '' as string,
    tenantRole: 'data_analyst' as Exclude<UserRole, 'platform_admin'>,
  });

  const [editTarget, setEditTarget] = useState<UserDTO | null>(null);
  const [editForm, setEditForm] = useState({
    displayName: '',
    email: '',
    authProvider: 'local' as AuthProviderType,
    ldapDn: '',
    role: 'data_analyst' as UserRole,
    status: 'active' as 'active' | 'disabled',
  });

  const [resetTarget, setResetTarget] = useState<UserDTO | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const [assignTarget, setAssignTarget] = useState<UserDTO | null>(null);
  const [assignments, setAssignments] = useState<Array<{ tenantId: number; role: Exclude<UserRole, 'platform_admin'> }>>([]);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, tRes] = await Promise.all([
        apiRequest<{ users: UserDTO[] }>('/users'),
        apiRequest<{ tenants: TenantDTO[] }>('/tenants'),
      ]);
      setUsers(uRes.users);
      setTenants(tRes.tenants);
      setCreateForm((prev) => ({
        ...prev,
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

  const filtered = users.filter((u) => {
    const q = (localSearch || globalSearch).trim().toLowerCase();
    if (!q) return true;
    return (
      String(u.id).includes(q) ||
      (u.username ?? '').toLowerCase().includes(q) ||
      (u.email ?? '').toLowerCase().includes(q) ||
      (u.displayName ?? '').toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    );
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
        role: isPlatformAdmin ? createForm.role : 'data_analyst',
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
      notify(
        res.warning ? `User created. ${res.warning}` : `User "${res.user.username}" created.`,
        res.warning ? 'warning' : 'success',
      );
      setCreateOpen(false);
      setCreateForm((prev) => ({
        ...prev,
        displayName: '',
        username: '',
        ldapDn: '',
        email: '',
        initialPassword: '',
      }));
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create user.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditUser = (u: UserDTO) => {
    setEditTarget(u);
    setEditForm({
      displayName: u.displayName || '',
      email: u.email || '',
      authProvider: u.authProvider === 'ldap' ? 'ldap' : 'local',
      ldapDn: u.ldapDn || '',
      role: u.role,
      status: u.status === 'disabled' ? 'disabled' : 'active',
    });
  };

  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSubmitting(true);
    try {
      const body: Record<string, unknown> = {
        displayName: editForm.displayName.trim(),
        email: editForm.email.trim().toLowerCase(),
        authProvider: editForm.authProvider,
        ldapDn: editForm.ldapDn.trim(),
        status: editForm.status,
      };
      if (isPlatformAdmin) body.role = editForm.role;
      await apiRequest(`/users/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      notify(`Updated "${editTarget.username}".`, 'success');
      setEditTarget(null);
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

  const handleToggleStatus = async (u: UserDTO) => {
    const nextStatus = u.status === 'disabled' ? 'active' : 'disabled';
    try {
      await apiRequest(`/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      notify(`User "${u.username}" set to ${nextStatus}.`, 'success');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Status update failed.', 'error');
    }
  };

  const openTenantAssignments = (u: UserDTO) => {
    setAssignTarget(u);
    const existing = (u.memberships ?? []).map((m: TenantMembershipDTO) => ({
      tenantId: m.tenantId,
      role: (TENANT_ROLES.includes(m.role as Exclude<UserRole, 'platform_admin'>)
        ? m.role
        : 'data_analyst') as Exclude<UserRole, 'platform_admin'>,
    }));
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
    setAssignments((prev) => [...prev, { tenantId: unused.id, role: 'data_analyst' }]);
  };

  return (
    <div className="space-y-6">
      <SectionHero
        eyebrow="Administration"
        title={t.nav.iam}
        description="Manage local and future LDAP / Active Directory accounts, password resets, and multi-tenant role assignments."
        countLabel={`${filtered.length} ${filtered.length === 1 ? 'user' : 'users'}`}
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
            actions={
              <>
                <Button size="sm" variant="secondary" onClick={() => void load()} disabled={loading}>
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Refresh
                </Button>
                <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
                  <Plus className="w-3.5 h-3.5" />
                  Create User
                </Button>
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
              <Button variant="primary" onClick={() => setCreateOpen(true)}>
                Create User
              </Button>
            }
          />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell className="w-[76px]">ID</TableHeaderCell>
                <TableHeaderCell>Username</TableHeaderCell>
                <TableHeaderCell>Full Name</TableHeaderCell>
                <TableHeaderCell>Auth</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
                <TableHeaderCell>Assigned Tenant(s)</TableHeaderCell>
                <TableHeaderCell>Role</TableHeaderCell>
                <TableHeaderCell align="end">Last Login</TableHeaderCell>
                <TableHeaderCell align="end">Actions</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {pagedUsers.map((u) => {
                const membershipList = u.memberships ?? [];
                const roleLabel = u.role === 'platform_admin' ? 'Administrator' : u.role.replace(/_/g, ' ');
                return (
                  <TableRow key={u.id}>
                    <TableIdCell id={u.id} />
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
                              <span className="text-ink-subtle ms-1.5 capitalize">({m.role.replace(/_/g, ' ')})</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-xs capitalize text-ink-secondary whitespace-nowrap">
                      {roleLabel}
                    </TableCell>
                    <TableCell align="end" mono className="text-ink-muted whitespace-nowrap">
                      {formatDateTime(u.lastLoginAt, locale)}
                    </TableCell>
                    <TableCell align="end" className="whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <ActionIconButton
                          tone="accent"
                          label={`Assign tenants for ${u.username}`}
                          onClick={() => openTenantAssignments(u)}
                        >
                          <Building2 className="w-4 h-4" strokeWidth={1.7} />
                        </ActionIconButton>
                        {u.authProvider !== 'ldap' && (
                          <ActionIconButton
                            label={`Reset password for ${u.username}`}
                            onClick={() => {
                              setResetTarget(u);
                              setNewPassword('');
                            }}
                          >
                            <KeyRound className="w-4 h-4" strokeWidth={1.7} />
                          </ActionIconButton>
                        )}
                        <ActionIconButton
                          label={`Edit ${u.username}`}
                          onClick={() => openEditUser(u)}
                        >
                          <Pencil className="w-4 h-4" strokeWidth={1.7} />
                        </ActionIconButton>
                        <Button size="sm" variant="ghost" onClick={() => void handleToggleStatus(u)}>
                          {u.status === 'disabled' ? 'Enable' : 'Disable'}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableContainer>

      {/* Create User Modal */}
      <Dialog
        open={createOpen}
        title="Create User"
        description="Provision a local account (hashed with scrypt) or pre-register an LDAP / Active Directory username."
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
            {isPlatformAdmin && (
              <Field label="Role" htmlFor="user-platform-role">
                <select
                  id="user-platform-role"
                  className={inputClass}
                  value={createForm.role}
                  onChange={(e) => setCreateForm({ ...createForm, role: e.target.value as UserRole })}
                >
                  {PLATFORM_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r === 'platform_admin' ? 'Administrator' : r.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
          {createForm.role !== 'platform_admin' && (
            <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
              <Field label="Initial Tenant" htmlFor="user-tenant">
                <select
                  id="user-tenant"
                  className={inputClass}
                  value={createForm.tenantId}
                  onChange={(e) => setCreateForm({ ...createForm, tenantId: e.target.value })}
                >
                  <option value="">No tenant yet</option>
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
                  value={createForm.tenantRole}
                  onChange={(e) =>
                    setCreateForm({
                      ...createForm,
                      tenantRole: e.target.value as Exclude<UserRole, 'platform_admin'>,
                    })
                  }
                >
                  {TENANT_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}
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

      {/* Edit User Modal */}
      <Dialog
        open={Boolean(editTarget)}
        title={editTarget ? `Edit User — ${editTarget.username}` : 'Edit User'}
        onClose={() => setEditTarget(null)}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleUpdateUser} className="space-y-4">
          <Field label="Full Name" htmlFor="edit-user-name">
            <input
              id="edit-user-name"
              required
              className={inputClass}
              value={editForm.displayName}
              onChange={(e) => setEditForm({ ...editForm, displayName: e.target.value })}
            />
          </Field>
          <Field label="Email (optional)" htmlFor="edit-user-email">
            <input
              id="edit-user-email"
              type="email"
              className={inputClass}
              value={editForm.email}
              onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
              placeholder="Optional contact address"
            />
          </Field>
          <Field label="Auth Provider" htmlFor="edit-user-provider">
            <select
              id="edit-user-provider"
              className={inputClass}
              value={editForm.authProvider}
              onChange={(e) => setEditForm({ ...editForm, authProvider: e.target.value as AuthProviderType })}
            >
              <option value="local">Local Account</option>
              <option value="ldap">LDAP / Active Directory</option>
            </select>
          </Field>
          {editForm.authProvider === 'ldap' && (
            <Field label="LDAP Distinguished Name (optional)" htmlFor="edit-user-ldap-dn">
              <input
                id="edit-user-ldap-dn"
                className={inputClass}
                value={editForm.ldapDn}
                onChange={(e) => setEditForm({ ...editForm, ldapDn: e.target.value })}
              />
            </Field>
          )}
          {isPlatformAdmin && (
            <Field label="Role" htmlFor="edit-user-role">
              <select
                id="edit-user-role"
                className={inputClass}
                value={editForm.role}
                onChange={(e) => setEditForm({ ...editForm, role: e.target.value as UserRole })}
              >
                {PLATFORM_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r === 'platform_admin' ? 'Administrator' : r.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </Field>
          )}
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
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setEditTarget(null)}>
              {t.common.cancel}
            </Button>
            <Button variant="primary" type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save Changes'}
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
        description="Assign this user to one or more tenants and configure their tenant-scoped role."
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
                        <option key={ten.id} value={ten.id}>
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
                            i === idx
                              ? { ...item, role: e.target.value as Exclude<UserRole, 'platform_admin'> }
                              : item,
                          ),
                        )
                      }
                    >
                      {TENANT_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r.replace(/_/g, ' ')}
                        </option>
                      ))}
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
              <Button
                variant="secondary"
                size="sm"
                onClick={addAssignmentRow}
                disabled={assignments.length >= tenantList.length}
              >
                <Plus className="w-3.5 h-3.5" />
                Add Tenant
              </Button>
              <div className="flex items-center gap-2">
                <Button variant="secondary" onClick={() => setAssignTarget(null)}>
                  {t.common.cancel}
                </Button>
                <Button variant="primary" disabled={submitting} onClick={() => void handleSaveAssignments()}>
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
  const [localSearch, setLocalSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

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

  const filteredEvents = events.filter((evt) => {
    const q = localSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      String(evt.id).includes(q) ||
      evt.actorEmail.toLowerCase().includes(q) ||
      evt.action.toLowerCase().includes(q) ||
      evt.resourceType.toLowerCase().includes(q) ||
      evt.summary.toLowerCase().includes(q)
    );
  });
  const pagedEvents = filteredEvents.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-6 min-w-0 max-w-full">
      <SectionHero
        eyebrow="Governance & Security"
        title={t.nav.security}
        description="Immutable security and governance audit trail stored in PostgreSQL audit_logs."
        countLabel={`${events.length} ${events.length === 1 ? 'event' : 'events'}`}
        icon={ShieldCheck}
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
            searchPlaceholder="Search audit events by ID, actor, action, or summary..."
            actions={
              <Button size="sm" variant="secondary" onClick={loadEvents} disabled={loading}>
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
            }
          />
        }
        footer={
          filteredEvents.length > 0 ? (
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalItems={filteredEvents.length}
              onPageChange={setPage}
              onPageSizeChange={(n) => {
                setPageSize(n);
                setPage(1);
              }}
            />
          ) : undefined
        }
      >
        {loading ? (
          <div className="px-6 py-12 text-center text-sm text-ink-muted">{t.common.loading}</div>
        ) : filteredEvents.length === 0 ? (
          <EmptyState
            title="No audit events recorded"
            description="Security and governance actions will appear here automatically."
            icon={ShieldCheck}
          />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell className="w-[76px]">ID</TableHeaderCell>
                <TableHeaderCell>Timestamp</TableHeaderCell>
                <TableHeaderCell>Actor</TableHeaderCell>
                <TableHeaderCell>Action</TableHeaderCell>
                <TableHeaderCell>Resource</TableHeaderCell>
                <TableHeaderCell>Summary</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {pagedEvents.map((evt) => (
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
    <div className="space-y-6 min-w-0 max-w-full">
      <SectionHero
        eyebrow="Operations"
        title={t.nav.infrastructure}
        description="Transparent architectural plane health and live Python Data Plane worker heartbeat registry."
        countLabel={`${workers.length} ${workers.length === 1 ? 'worker' : 'workers'}`}
        icon={Server}
      />
      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Service & Integration Matrix"
            subtitle="Configured infrastructure planes and runtime dependencies."
          />
        }
      >
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell className="w-[120px]">ID</TableHeaderCell>
              <TableHeaderCell>Component</TableHeaderCell>
              <TableHeaderCell>Plane</TableHeaderCell>
              <TableHeaderCell>Configuration</TableHeaderCell>
              <TableHeaderCell>Detail</TableHeaderCell>
              <TableHeaderCell align="end">Status</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {infrastructure.map((svc) => (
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
      </TableContainer>

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Worker Heartbeat Registry"
            subtitle="Workers register via POST /api/v1/workers/heartbeat using ETL_WORKER_API_TOKEN (online <= 90s, stale <= 5m)."
            actions={
              <Button variant="secondary" size="sm" onClick={loadWorkers} disabled={loadingWorkers}>
                <RefreshCw className={`w-3.5 h-3.5 ${loadingWorkers ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
            }
          />
        }
      >
        {workers.length === 0 ? (
          <EmptyState
            title="No workers registered"
            description="No workers have reported a heartbeat yet. Point Python workers to POST /api/v1/workers/heartbeat with ETL_WORKER_API_TOKEN."
            icon={Server}
          />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell className="w-[140px]">ID</TableHeaderCell>
                <TableHeaderCell>Hostname</TableHeaderCell>
                <TableHeaderCell>Health</TableHeaderCell>
                <TableHeaderCell>Version / Queue</TableHeaderCell>
                <TableHeaderCell>Load</TableHeaderCell>
                <TableHeaderCell>Capabilities</TableHeaderCell>
                <TableHeaderCell align="end">Last Heartbeat</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {workers.map((w) => (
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
    <div className="space-y-6">
      <SectionHero
        eyebrow="Administration"
        title={t.nav.settings}
        description="Default batch sizing, retry policies, retention windows, and localization settings."
        icon={Settings}
      />
      <Panel
        title="ETL Execution Defaults"
        subtitle={editing ? 'Editing defaults — click check to save or X to discard.' : 'Click edit to modify default execution parameters.'}
        action={
          editing ? (
            <InlineEditActions
              onSave={() => void handleSave()}
              onCancel={handleCancelEdit}
              saving={saving}
              saveLabel="Save defaults"
              cancelLabel="Discard changes"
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
                saveLabel="Save changes"
                cancelLabel="Cancel editing"
              />
            </div>
          )}
        </form>
      </Panel>
    </div>
  );
}
