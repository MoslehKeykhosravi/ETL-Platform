import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  LockKeyhole,
  Pencil,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { useTableState } from '../../shared/lib/use-table-state';
import type { UserDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import {
  ActionIconButton,
  AddActionButton,
  RefreshIconButton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TablePagination,
  TableRow,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { TenantTag, UserTag } from '../../shared/ui/EntityTags';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { useTableFilters } from '../../shared/ui/TableFilter';

type Permission = {
  id: string;
  module: string;
  label: string;
  description: string;
  platformOnly: boolean;
};

type Role = {
  id: string;
  name: string;
  description: string;
  system: boolean;
  permissions: string[];
  members: Array<{
    userId: number;
    username: string;
    displayName: string;
    tenantId: number | null;
    tenantName: string | null;
  }>;
};

type Catalog = { roles: Role[]; permissions: Permission[] };
type RoleDraft = Pick<Role, 'name' | 'description' | 'permissions'>;
type Modal = { kind: 'create' } | { kind: 'edit' | 'delete' | 'assign'; role: Role };
type DialogActions = { saving: boolean; onClose: () => void };

const adminId = 'platform_admin';
const pipelineNote = 'Pipeline deletion is unavailable to all roles.';

function groupByModule(permissions: Permission[]) {
  const groups = new Map<string, Permission[]>();
  for (const permission of permissions) {
    const group = groups.get(permission.module) ?? [];
    group.push(permission);
    groups.set(permission.module, group);
  }
  return Array.from(groups);
}

function Capabilities({
  role,
  permissions,
  busyIds,
  onToggle,
  onBulkUpdate,
}: {
  role: Role;
  permissions: Permission[];
  busyIds: Set<string>;
  onToggle: (permissionId: string, granted: boolean) => void;
  onBulkUpdate: (nextPermissions: string[], message: string) => void;
}) {
  const admin = role.id === adminId;
  const manageableIds = useMemo(
    () => (admin ? [] : permissions.filter((p) => !p.platformOnly).map((p) => p.id)),
    [admin, permissions],
  );
  const allManageableSelected =
    !admin &&
    manageableIds.length > 0 &&
    manageableIds.every((id) => role.permissions.includes(id));

  const effectiveGranted = (permId: string) =>
    admin ? true : role.permissions.includes(permId);

  const toggleAllRolePermissions = () => {
    if (admin || manageableIds.length === 0) return;
    if (allManageableSelected) {
      onBulkUpdate([], 'Cleared all editable permissions.');
    } else {
      onBulkUpdate(manageableIds, 'Selected all available permissions.');
    }
  };

  const toggleModulePermissions = (items: Permission[]) => {
    if (admin) return;
    const moduleManageable = items.filter((p) => !p.platformOnly).map((p) => p.id);
    if (moduleManageable.length === 0) return;
    const allGranted = moduleManageable.every((id) => role.permissions.includes(id));
    const next = allGranted
      ? role.permissions.filter((id) => !moduleManageable.includes(id))
      : Array.from(new Set([...role.permissions, ...moduleManageable]));
    onBulkUpdate(next, allGranted ? 'Module permissions cleared.' : 'Module permissions selected.');
  };

  return (
    <div>
      <div className="px-4 py-2 border-b border-line-subtle bg-surface-subtle/40 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 text-ink-muted">
          {admin ? (
            <>
              <LockKeyhole className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
              <span>Protected role — Administrator retains all {permissions.length} permissions.</span>
            </>
          ) : (
            <span className="tabular-nums">
              {role.permissions.length} of {manageableIds.length} available permissions assigned
            </span>
          )}
        </div>
        {!admin && manageableIds.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyIds.size > 0}
              onClick={toggleAllRolePermissions}
              className="text-[11px] font-medium text-accent-ink hover:underline disabled:opacity-40 cursor-pointer"
            >
              {allManageableSelected ? 'Clear all' : 'Select all'}
            </button>
          </div>
        )}
      </div>

      <div className="divide-y divide-line-subtle">
        {groupByModule(permissions).map(([module, items]) => {
          const moduleManageable = items.filter((p) => !p.platformOnly);
          const moduleAllSelected =
            !admin &&
            moduleManageable.length > 0 &&
            moduleManageable.every((i) => role.permissions.includes(i.id));
          const grantedCount = items.filter((i) => effectiveGranted(i.id)).length;

          return (
            <div key={module} className="px-4 py-3 space-y-2">
              <div className="flex items-center justify-between gap-2 pb-1 border-b border-line-subtle/60">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-1 h-3.5 rounded-full bg-violet-500/70 shrink-0" aria-hidden="true" />
                  <h4 className="text-[11.5px] font-semibold text-ink tracking-tight truncate">{module}</h4>
                  <span className="text-[10px] font-mono tabular-nums text-ink-subtle">
                    {grantedCount}/{items.length}
                  </span>
                </div>
                {!admin && moduleManageable.length > 0 && (
                  <button
                    type="button"
                    disabled={busyIds.size > 0}
                    onClick={() => toggleModulePermissions(items)}
                    className="text-[10.5px] font-medium text-ink-muted hover:text-accent-ink hover:underline disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    {moduleAllSelected ? 'Clear' : 'Select all'}
                  </button>
                )}
              </div>

              <div className="grid gap-x-2 gap-y-0.5 ps-3 sm:grid-cols-2 xl:grid-cols-3">
                {items.map((item) => {
                  const granted = effectiveGranted(item.id);
                  const locked = admin || item.platformOnly;
                  const busy = busyIds.has(item.id);

                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="checkbox"
                      aria-checked={granted}
                      aria-label={`${item.module} — ${item.label} (${granted ? 'Enabled' : 'Disabled'})`}
                      title={
                        locked
                          ? `${item.description} (${admin ? 'Protected Administrator permission' : 'Platform only'})`
                          : item.description
                      }
                      disabled={locked || busy}
                      onClick={() => onToggle(item.id, !granted)}
                      className={`group flex items-center gap-2 rounded-md px-2 py-1 text-start text-[11.5px] leading-snug transition-colors duration-100 min-w-0 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/35 ${
                        locked
                          ? 'opacity-75'
                          : 'hover:bg-surface-hover'
                      }`}
                    >
                      <span className="inline-flex items-center justify-center shrink-0">
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-ink" />
                        ) : granted ? (
                          <CheckCircle2
                            className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 transition-transform duration-100 group-hover:scale-110"
                            strokeWidth={2.2}
                            aria-hidden="true"
                          />
                        ) : (
                          <XCircle
                            className="w-3.5 h-3.5 text-rose-500/90 dark:text-rose-400/90 transition-transform duration-100 group-hover:scale-110"
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        )}
                      </span>
                      <span
                        className={`truncate min-w-0 flex-1 ${
                          granted ? 'text-ink font-medium' : 'text-ink-secondary'
                        }`}
                      >
                        {item.label}
                      </span>
                      {locked && (
                        <LockKeyhole className="w-3 h-3 text-ink-subtle shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        <p className="px-4 py-2 text-[10.5px] text-ink-subtle">{pipelineNote}</p>
      </div>
    </div>
  );
}

function RoleEditor({
  role,
  permissions,
  saving,
  onClose,
  onSave,
}: DialogActions & { role?: Role; permissions: Permission[]; onSave: (draft: RoleDraft) => void }) {
  const admin = role?.id === adminId;
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [selected, setSelected] = useState(role?.permissions ?? []);
  const manageableIds = useMemo(
    () => permissions.filter((p) => !p.platformOnly).map((p) => p.id),
    [permissions],
  );
  const grants = admin
    ? permissions.map((p) => p.id)
    : permissions.filter((p) => !p.platformOnly && selected.includes(p.id)).map((p) => p.id);
  const allSelected = !admin && manageableIds.length > 0 && manageableIds.every((id) => selected.includes(id));

  return (
    <Dialog
      open
      title={role ? 'Edit Role' : 'Create Role'}
      description={
        admin
          ? 'The built-in Administrator role is protected and cannot be modified.'
          : 'Configure role details and assign permissions. Platform-only permissions remain restricted to Administrator.'
      }
      maxWidthClass="max-w-3xl"
      onClose={onClose}
      footer={
        <>
          <span className="me-auto text-xs text-ink-muted tabular-nums">{grants.length} selected</span>
          <Button disabled={saving} onClick={onClose}>Cancel</Button>
          {!admin && (
            <Button variant="primary" type="submit" form="role-editor" disabled={saving || !name.trim()}>
              {saving ? 'Saving…' : role ? 'Apply' : 'Create Role'}
            </Button>
          )}
        </>
      }
    >
      <form
        id="role-editor"
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!admin && name.trim() && !saving) {
            onSave({ name: name.trim(), description: description.trim(), permissions: grants });
          }
        }}
      >
        <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
          <Field label="Role Name" htmlFor="role-name">
            <input id="role-name" className={inputClass} required disabled={admin} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Description" htmlFor="role-description">
            <input id="role-description" className={inputClass} disabled={admin} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </div>
        <div className="flex items-center justify-between gap-2 text-xs text-ink-muted">
          <span>{pipelineNote}</span>
          {!admin && (
            <button
              type="button"
              onClick={() => setSelected(allSelected ? [] : manageableIds)}
              className="text-accent-ink font-medium hover:underline cursor-pointer"
            >
              {allSelected ? 'Clear all permissions' : 'Select all permissions'}
            </button>
          )}
        </div>
        <div className="divide-y divide-line-subtle border-t border-line-subtle">
          {groupByModule(permissions).map(([module, items]) => {
            const moduleManageable = items.filter((p) => !p.platformOnly).map((p) => p.id);
            const moduleAllSelected =
              !admin && moduleManageable.length > 0 && moduleManageable.every((id) => selected.includes(id));
            const grantedCount = items.filter((item) => grants.includes(item.id)).length;

            return (
              <fieldset key={module} className="py-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-1 h-3 rounded-full bg-violet-500/70 shrink-0" aria-hidden="true" />
                    <legend className="text-[11.5px] font-semibold text-ink tracking-tight">{module}</legend>
                    <span className="text-[10px] font-mono tabular-nums text-ink-subtle">
                      {grantedCount}/{items.length}
                    </span>
                  </div>
                  {!admin && moduleManageable.length > 0 && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        const next = moduleAllSelected
                          ? selected.filter((id) => !moduleManageable.includes(id))
                          : Array.from(new Set([...selected, ...moduleManageable]));
                        setSelected(next);
                      }}
                      className="text-[10.5px] font-medium text-ink-muted hover:text-accent-ink hover:underline cursor-pointer disabled:opacity-40"
                    >
                      {moduleAllSelected ? 'Clear' : 'Select all'}
                    </button>
                  )}
                </div>
                <div className="grid gap-x-2 gap-y-0.5 ps-3 sm:grid-cols-2">
                  {items.map((item) => {
                    const checked = grants.includes(item.id);
                    const locked = admin || item.platformOnly;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        disabled={locked || saving}
                        title={item.description}
                        onClick={() =>
                          setSelected(
                            checked
                              ? selected.filter((id) => id !== item.id)
                              : [...selected, item.id],
                          )
                        }
                        className={`flex items-center gap-2 rounded-md px-2 py-1 text-start text-[11.5px] leading-snug transition-colors min-w-0 cursor-pointer disabled:cursor-not-allowed ${
                          locked ? 'opacity-75' : 'hover:bg-surface-hover'
                        }`}
                      >
                        {checked ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-rose-500/90 dark:text-rose-400/90 shrink-0" strokeWidth={2} aria-hidden="true" />
                        )}
                        <span className={`truncate flex-1 ${checked ? 'text-ink font-medium' : 'text-ink-secondary'}`}>
                          {item.label}
                        </span>
                        {locked && <LockKeyhole className="w-3 h-3 text-ink-subtle shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
        </div>
      </form>
    </Dialog>
  );
}

function AssignmentDialog({
  role,
  roles,
  saving,
  onClose,
  onAssign,
}: DialogActions & { role: Role; roles: Role[]; onAssign: (user: UserDTO, tenantId: number | null) => void }) {
  const { accessibleTenants, user, t } = useApp();
  const [users, setUsers] = useState<UserDTO[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState('');
  const [scope, setScope] = useState('');

  useEffect(() => {
    apiRequest<{ users: UserDTO[] }>('/users')
      .then((result) => setUsers(result.users))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load users.'))
      .finally(() => setLoading(false));
  }, []);

  const target = users.find((u) => String(u.id) === userId);
  const targetIsAdmin = target?.role === adminId;
  const accountOnly = role.id === adminId;
  const tenantId = accountOnly || scope === 'account' ? null : Number(scope);
  const current = tenantId === null ? target?.role : target?.memberships?.find((m) => m.tenantId === tenantId)?.role;
  const currentName = roles.find((r) => r.id === current)?.name ?? current;
  const ready = target && !targetIsAdmin && (accountOnly || scope) && current !== role.id;

  return (
    <Dialog
      open
      title={`Assign ${role.name}`}
      description="Choose whose access to change and where it applies."
      onClose={onClose}
      maxWidthClass="max-w-md"
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" disabled={saving || !ready} onClick={() => target && onAssign(target, tenantId)}>
            {saving ? 'Assigning…' : 'Assign Role'}
          </Button>
        </>
      }
    >
      {loading ? <p className="text-sm text-ink-muted">{t.common.loading}</p> : error ? (
        <p role="alert" className="text-sm text-rose-600">{error}</p>
      ) : (
        <div className="space-y-4">
          <Field label="User" htmlFor="assignment-user">
            <select
              id="assignment-user"
              className={inputClass}
              value={userId}
              onChange={(e) => { setUserId(e.target.value); setScope(''); }}
            >
              <option value="">Choose a user</option>
              {users.map((u) => {
                const locked = u.id === user?.id || u.role === adminId;
                return (
                  <option key={u.id} value={u.id} disabled={locked}>
                    {u.displayName ? `${u.displayName} (${u.username})` : u.username}
                    {u.role === adminId ? ' — Protected Administrator' : ''}
                  </option>
                );
              })}
            </select>
          </Field>
          {targetIsAdmin && (
            <p className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
              <LockKeyhole className="w-3.5 h-3.5 shrink-0" />
              The Administrator account role is protected and cannot be modified.
            </p>
          )}
          {!accountOnly && !targetIsAdmin && (
            <Field label="Scope" htmlFor="assignment-scope">
              <select id="assignment-scope" className={inputClass} value={scope} disabled={!target} onChange={(e) => setScope(e.target.value)}>
                <option value="">Choose account or tenant</option>
                <option value="account">Account role</option>
                <optgroup label="Tenant membership">
                  {accessibleTenants.map((tenant) => (
                    <option key={tenant.id} value={tenant.id}>{tenant.name} ({tenant.code})</option>
                  ))}
                </optgroup>
              </select>
            </Field>
          )}
          <div className="space-y-1 text-xs text-ink-secondary" aria-live="polite">
            {current && !targetIsAdmin && (
              <p className="font-medium">{current === role.id ? 'Already assigned in this scope.' : `Replaces ${currentName}.`}</p>
            )}
            {role.id === adminId ? (
              <p>This account role grants global access across all tenants.</p>
            ) : (
              <p>{tenantId === null
                ? 'The account role applies only without memberships. Existing tenant roles will stay in effect.'
                : 'A tenant role takes precedence in that tenant. Other memberships stay unchanged.'}</p>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

async function assignRole(target: UserDTO, role: string, tenantId: number | null) {
  if (target.role === adminId) {
    throw new Error('The Administrator account role is protected and cannot be modified.');
  }
  if (tenantId === null) {
    return apiRequest(`/users/${target.id}/role`, { method: 'PATCH', body: JSON.stringify({ role }) });
  }
  const { users } = await apiRequest<{ users: UserDTO[] }>('/users');
  const latest = users.find((u) => u.id === target.id);
  if (!latest?.memberships || latest.role === adminId) {
    throw new Error('User access changed or is protected. Reopen the assignment and try again.');
  }
  const assignments = latest.memberships
    .filter((m) => m.tenantId !== tenantId)
    .map(({ tenantId, role }) => ({ tenantId, role }));
  assignments.push({ tenantId, role });
  return apiRequest(`/users/${target.id}/tenants`, { method: 'PATCH', body: JSON.stringify({ assignments }) });
}

export function RolesPage() {
  const { isPlatformAdmin, can, globalSearch, notify, refreshProfile, t } = useApp();
  const allowed = isPlatformAdmin && can('role:manage');
  const [{ roles, permissions }, setCatalog] = useState<Catalog>({ roles: [], permissions: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [showMembers, setShowMembers] = useState(false);
  const [modal, setModal] = useState<Modal | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());

  const load = useCallback(async (selectName?: string) => {
    if (!allowed) return;
    setLoading(true);
    setError('');
    try {
      const data = await apiRequest<Catalog>('/roles');
      setCatalog(data);
      if (selectName) {
        setSearch('');
        setSelectedId(data.roles.find((r) => r.name === selectName)?.id ?? '');
        setShowMembers(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load roles.');
    } finally {
      setLoading(false);
    }
  }, [allowed]);

  useEffect(() => { void load(); }, [load]);

  const query = (search || globalSearch).trim().toLowerCase();
  const filtered = allowed
    ? roles.filter((r) => `${r.name} ${r.id} ${r.description}`.toLowerCase().includes(query))
    : [];
  const selected = filtered.find((r) => r.id === selectedId) ?? filtered[0];
  const assignmentRows = useMemo(
    () => (showMembers && selected ? selected.members : []),
    [showMembers, selected],
  );
  const assignmentScope = useCallback(
    (member: Role['members'][number]) =>
      selected?.id === adminId
        ? 'Global'
        : member.tenantId === null
          ? 'Account'
          : `Tenant: ${member.tenantName || `#${member.tenantId}`}`,
    [selected?.id],
  );
  const assignmentFilterDefs = useMemo(
    () => [
      { id: 'id', label: 'ID', type: 'number' as const, accessor: (m: Role['members'][number]) => m.userId },
      { id: 'username', label: 'User', accessor: (m: Role['members'][number]) => m.username },
      { id: 'displayName', label: 'Full Name', type: 'text' as const, accessor: (m: Role['members'][number]) => m.displayName || m.username },
      { id: 'scope', label: 'Scope', accessor: (m: Role['members'][number]) => assignmentScope(m) },
    ],
    [assignmentScope],
  );
  const assignmentFilters = useTableFilters(assignmentRows, assignmentFilterDefs);
  const assignmentTable = useTableState<Role['members'][number], 'id' | 'username' | 'user' | 'scope'>({
    rows: assignmentFilters.filteredRows,
    searchText: (member) =>
      `${member.userId} ${member.username} ${member.displayName} ${assignmentScope(member)} ${member.tenantName ?? ''}`,
    sortValue: (member, key) => {
      if (key === 'id') return member.userId;
      if (key === 'username') return member.username;
      if (key === 'user') return member.displayName || member.username;
      return assignmentScope(member);
    },
    initialSort: 'username',
  });

  if (!allowed) return <EmptyState title="Access restricted" description="Only platform administrators can manage roles." />;

  const dialogActions = { saving, onClose: () => { if (!saving) setModal(null); } };

  const persistRolePermissions = async (role: Role, nextPermissions: string[], affectedIds: string[], toastMsg: string) => {
    const previousPermissions = role.permissions;
    // Optimistic update for snappy check/uncheck feedback
    setCatalog((prev) => ({
      ...prev,
      roles: prev.roles.map((r) => (r.id === role.id ? { ...r, permissions: nextPermissions } : r)),
    }));
    setBusyIds(new Set(affectedIds));
    try {
      await apiRequest(`/roles/${encodeURIComponent(role.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: role.name,
          description: role.description,
          permissions: nextPermissions,
        }),
      });
      notify(toastMsg, 'success');
      if (role.id === adminId) await refreshProfile();
    } catch (err) {
      // Roll back optimistic state on failure
      setCatalog((prev) => ({
        ...prev,
        roles: prev.roles.map((r) => (r.id === role.id ? { ...r, permissions: previousPermissions } : r)),
      }));
      notify(err instanceof Error ? err.message : 'Could not update permission.', 'error');
    } finally {
      setBusyIds(new Set());
    }
  };

  const togglePermission = (permissionId: string, granted: boolean) => {
    if (!selected || selected.id === adminId || busyIds.size > 0) return;
    const next = granted
      ? Array.from(new Set([...selected.permissions, permissionId]))
      : selected.permissions.filter((id) => id !== permissionId);
    void persistRolePermissions(
      selected,
      next,
      [permissionId],
      granted ? 'Permission granted.' : 'Permission removed.',
    );
  };

  const bulkUpdatePermissions = (nextPermissions: string[], message: string) => {
    if (!selected || selected.id === adminId || busyIds.size > 0) return;
    const diff = permissions
      .filter((p) => !p.platformOnly && nextPermissions.includes(p.id) !== selected.permissions.includes(p.id))
      .map((p) => p.id);
    if (diff.length === 0) return;
    void persistRolePermissions(selected, nextPermissions, diff, message);
  };

  const save = async (request: () => Promise<unknown>, message: string, selectName?: string) => {
    if (saving) return;
    setSaving(true);
    try {
      await request();
      setModal(null);
      notify(message, 'success');
      if (modal?.kind === 'assign') setShowMembers(true);
      await load(selectName);
      if (modal?.kind === 'edit' && modal.role.id === adminId) await refreshProfile();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save changes.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-w-0 space-y-4">
      <SectionHero
        eyebrow="Administration"
        title="Roles"
        countLabel={visibleCountLabel([{ count: filtered.length, singular: 'role' }])}
        icon={ShieldCheck}
        description="Manage role permissions inline with instant check/uncheck controls. The built-in Administrator role is protected and retains every permission."
      />
      <TableToolbar
        searchValue={search}
        searchPlaceholder="Search roles by name or description…"
        onSearchChange={setSearch}
        actions={
          <>
            <AddActionButton icon={ShieldCheck} label="Create Role" disabled={loading || !!error} onClick={() => setModal({ kind: 'create' })} />
            <RefreshIconButton label="Refresh roles" spinning={loading} disabled={loading} onClick={() => void load()} />
          </>
        }
      />
      {loading ? (
        <p className="py-12 text-center text-sm text-ink-muted">{t.common.loading}</p>
      ) : error || !selected ? (
        <EmptyState title={error ? 'Could not load roles' : 'No roles found'} description={error || 'Try another search or create a role.'} icon={ShieldCheck} />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[15.5rem_minmax(0,1fr)]">
          <Panel>
            <div className="max-h-60 overflow-y-auto divide-y divide-line-subtle lg:max-h-[68vh]">
              {filtered.map((role) => (
                <button
                  key={role.id}
                  type="button"
                  aria-pressed={selected.id === role.id}
                  onClick={() => setSelectedId(role.id)}
                  className={`flex w-full items-center gap-2 px-3.5 py-2.5 text-start text-xs cursor-pointer transition-colors ${selected.id === role.id ? 'bg-accent-soft text-accent-ink' : 'text-ink hover:bg-surface-muted'}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 font-semibold break-words">
                      {role.id === adminId && <LockKeyhole className="w-3 h-3 shrink-0 text-violet-600 dark:text-violet-400" />}
                      <span className="truncate">{role.name}</span>
                    </span>
                    <span className="block mt-0.5 text-[11px] text-ink-muted">
                      {role.system ? 'System' : 'Custom'} · {role.id === adminId ? permissions.length : role.permissions.length} perms
                    </span>
                  </span>
                  <span title="Assignments" className="inline-flex items-center gap-1 text-[11px] text-ink-muted tabular-nums">
                    <Users className="size-3" />{role.members.length}
                  </span>
                </button>
              ))}
            </div>
          </Panel>
          <Panel>
            <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-3.5 pb-2.5">
              <div className="min-w-0 flex-1 basis-48">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  {selected.id === adminId && (
                    <LockKeyhole className="size-3.5 text-violet-600 dark:text-violet-400 shrink-0" aria-label="Protected role" />
                  )}
                  <span className="break-words">{selected.name}</span>
                </h3>
                <p className="text-[11.5px] text-ink-muted mt-0.5 break-words">{selected.description}</p>
              </div>
              <div className="flex items-center gap-1.5">
                {can('user:manage') && selected.id !== adminId && (
                  <Button size="sm" variant="outlineAccent" onClick={() => setModal({ kind: 'assign', role: selected })}>
                    <UserPlus className="size-3.5" /> Assign User
                  </Button>
                )}
                {selected.id !== adminId && (
                  <ActionIconButton label="Edit role" onClick={() => setModal({ kind: 'edit', role: selected })}>
                    <Pencil className="size-3.5" />
                  </ActionIconButton>
                )}
                {!selected.system && (
                  <ActionIconButton
                    tone="danger"
                    label={selected.members.length ? 'Reassign users before deleting this role' : 'Delete role'}
                    disabled={!!selected.members.length}
                    onClick={() => setModal({ kind: 'delete', role: selected })}
                  >
                    <Trash2 className="size-3.5" />
                  </ActionIconButton>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-1 border-b border-line-subtle px-4 pb-2">
              <Button size="sm" variant={showMembers ? 'ghost' : 'secondary'} aria-pressed={!showMembers} onClick={() => setShowMembers(false)}>
                Permissions · {selected.id === adminId ? permissions.length : selected.permissions.length}
              </Button>
              <Button size="sm" variant={showMembers ? 'secondary' : 'ghost'} aria-pressed={showMembers} onClick={() => setShowMembers(true)}>
                Assignments · {selected.members.length}
              </Button>
            </div>
            {!showMembers ? (
              <Capabilities
                role={selected}
                permissions={permissions}
                busyIds={busyIds}
                onToggle={togglePermission}
                onBulkUpdate={bulkUpdatePermissions}
              />
            ) : !selected.members.length ? (
              <EmptyState title="No assignments" description="Assign this role to a user to grant access." icon={Users} />
            ) : (
              <TableContainer
                toolbar={
                  <TableToolbar
                    className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                    searchValue={assignmentTable.search}
                    onSearchChange={assignmentTable.onSearchChange}
                    searchPlaceholder="Search assignments by user or scope…"
                    tableFilter={{
                      columns: assignmentFilters.columns,
                      rules: assignmentFilters.rules,
                      onChange: (next) => {
                        assignmentFilters.setRules(next);
                        assignmentTable.setPage(1);
                      },
                    }}
                  />
                }
                footer={
                  <TablePagination
                    page={assignmentTable.page}
                    pageSize={assignmentTable.pageSize}
                    totalItems={assignmentTable.filtered.length}
                    onPageChange={assignmentTable.setPage}
                    onPageSizeChange={assignmentTable.setPageSize}
                    exportLabel="Export displayed role assignments"
                    onExport={() =>
                      downloadTableCsv(
                        `role-assignments-${selected.id}`,
                        ['ID', 'Username', 'Full Name', 'Scope'],
                        assignmentTable.pageRows.map((member) => [
                          member.userId,
                          member.username,
                          member.displayName || member.username,
                          assignmentScope(member),
                        ]),
                      )
                    }
                  />
                }
              >
                <Table>
                  <TableHead>
                    <tr>
                      <TableHeaderCell
                        className="w-[72px]"
                        sortDir={assignmentTable.sortKey === 'id' ? assignmentTable.sortDir : null}
                        onSort={() => assignmentTable.toggleSort('id')}
                      >
                        ID
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={assignmentTable.sortKey === 'username' ? assignmentTable.sortDir : null}
                        onSort={() => assignmentTable.toggleSort('username')}
                      >
                        User
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={assignmentTable.sortKey === 'user' ? assignmentTable.sortDir : null}
                        onSort={() => assignmentTable.toggleSort('user')}
                      >
                        Full Name
                      </TableHeaderCell>
                      <TableHeaderCell
                        align="end"
                        sortDir={assignmentTable.sortKey === 'scope' ? assignmentTable.sortDir : null}
                        onSort={() => assignmentTable.toggleSort('scope')}
                      >
                        Scope
                      </TableHeaderCell>
                    </tr>
                  </TableHead>
                  <TableBody>
                    {assignmentTable.pageRows.length === 0 ? (
                      <TableState colSpan={4}>No assignments match this search.</TableState>
                    ) : (
                      assignmentTable.pageRows.map((member) => (
                        <TableRow key={`${member.userId}-${member.tenantId}`}>
                          <TableIdCell id={member.userId} />
                          <TableCell className="whitespace-nowrap">
                            <UserTag username={member.username} />
                          </TableCell>
                          <TableCell className="text-ink-secondary whitespace-nowrap">
                            {member.displayName || '—'}
                          </TableCell>
                          <TableCell align="end" className="text-ink-secondary whitespace-nowrap">
                            {selected.id === adminId || member.tenantId === null ? (
                              assignmentScope(member)
                            ) : (
                              <TenantTag name={member.tenantName} tenantId={member.tenantId} />
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Panel>
        </div>
      )}

      {(modal?.kind === 'create' || modal?.kind === 'edit') && (
        <RoleEditor
          {...dialogActions}
          role={modal.kind === 'edit' ? modal.role : undefined}
          permissions={permissions}
          onSave={(draft) => void save(
            () => apiRequest(modal.kind === 'edit' ? `/roles/${encodeURIComponent(modal.role.id)}` : '/roles', {
              method: modal.kind === 'edit' ? 'PUT' : 'POST',
              body: JSON.stringify(draft),
            }),
            modal.kind === 'edit' ? 'Role updated.' : 'Role created.',
            draft.name,
          )}
        />
      )}
      {modal?.kind === 'assign' && (
        <AssignmentDialog
          {...dialogActions}
          role={modal.role}
          roles={roles}
          onAssign={(target, tenantId) => void save(
            () => assignRole(target, modal.role.id, tenantId),
            `Assigned ${modal.role.name} to ${target.username}.`,
          )}
        />
      )}
      {modal?.kind === 'delete' && (
        <Dialog
          open
          title="Delete Role"
          onClose={dialogActions.onClose}
          maxWidthClass="max-w-sm"
          footer={
            <>
              <Button disabled={saving} onClick={dialogActions.onClose}>Cancel</Button>
              <Button variant="danger" disabled={saving} onClick={() => void save(
                () => apiRequest(`/roles/${encodeURIComponent(modal.role.id)}`, { method: 'DELETE' }),
                'Role deleted.',
              )}>
                {saving ? 'Deleting…' : 'Delete Role'}
              </Button>
            </>
          }
        >
          <p className="text-sm text-ink-secondary">Delete “{modal.role.name}”? This cannot be undone.</p>
        </Dialog>
      )}
    </div>
  );
}
