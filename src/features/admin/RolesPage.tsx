import { useCallback, useEffect, useMemo, useState } from 'react';
import { LockKeyhole, Pencil, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react';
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
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';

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
const requiredGrants = ['role:manage', 'user:manage'];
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

function PermissionSwitch({
  granted,
  disabled,
  label,
  busy,
  onToggle,
}: {
  granted: boolean;
  disabled: boolean;
  label: string;
  busy: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={granted}
      aria-label={`${label}: ${granted ? 'Access granted' : 'Access denied'}`}
      disabled={disabled || busy}
      onClick={onToggle}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${
        granted ? 'bg-emerald-500' : 'bg-rose-500'
      }`}
    >
      <span
        className={`absolute top-0.5 size-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
          granted ? 'translate-x-5' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

function Capabilities({
  role,
  permissions,
  busyId,
  onToggle,
}: {
  role: Role;
  permissions: Permission[];
  busyId: string | null;
  onToggle: (permissionId: string, granted: boolean) => void;
}) {
  const admin = role.id === adminId;
  return (
    <div className="divide-y divide-line-subtle">
      {groupByModule(permissions).map(([module, items]) => (
        <div key={module} className="px-5 py-3 space-y-2">
          <h4 className="text-xs font-semibold text-ink">{module}</h4>
          <div className="grid gap-2 sm:grid-cols-2">
            {items.map((item) => {
              const granted = role.permissions.includes(item.id);
              const required = admin && requiredGrants.includes(item.id);
              const locked = required || (!admin && item.platformOnly);
              return (
                <div
                  key={item.id}
                  className={`flex items-start justify-between gap-3 rounded-2xl border px-3 py-2 ${
                    granted
                      ? 'border-emerald-200 bg-emerald-50/80 dark:border-emerald-500/30 dark:bg-emerald-500/10'
                      : 'border-rose-200 bg-rose-50/80 dark:border-rose-500/30 dark:bg-rose-500/10'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-ink">{item.label}</p>
                    <p className={`text-[11px] font-semibold ${granted ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                      {granted ? 'Access granted' : 'Access denied'}
                      {locked ? ` · ${required ? 'Required' : 'Platform only'}` : ''}
                    </p>
                    <p className="text-[11px] text-ink-muted mt-0.5">{item.description}</p>
                  </div>
                  <PermissionSwitch
                    granted={granted}
                    disabled={locked}
                    busy={busyId === item.id}
                    label={item.label}
                    onToggle={() => onToggle(item.id, !granted)}
                  />
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <p className="px-5 py-3 text-xs text-ink-muted">{pipelineNote}</p>
    </div>
  );
}

function RoleEditor({
  role, permissions, saving, onClose, onSave,
}: DialogActions & { role?: Role; permissions: Permission[]; onSave: (draft: RoleDraft) => void }) {
  const admin = role?.id === adminId;
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [selected, setSelected] = useState(role?.permissions ?? []);
  const grants = permissions
    .filter((p) => (admin && requiredGrants.includes(p.id)) || ((admin || !p.platformOnly) && selected.includes(p.id)))
    .map((p) => p.id);

  return (
    <Dialog
      open
      title={role ? 'Edit Role' : 'Create Role'}
      description={admin ? 'The administrator name and management permissions are protected.' : 'Only platform administrators can hold platform-only permissions.'}
      maxWidthClass="max-w-3xl"
      onClose={onClose}
      footer={
        <>
          <span className="me-auto text-xs text-ink-muted tabular-nums">{grants.length} selected</span>
          <Button disabled={saving} onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="role-editor" disabled={saving || !name.trim()}>
            {saving ? 'Saving…' : role ? 'Save Changes' : 'Create Role'}
          </Button>
        </>
      }
    >
      <form
        id="role-editor"
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && !saving) onSave({ name: name.trim(), description: description.trim(), permissions: grants });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
          <Field label="Role Name" htmlFor="role-name">
            <input id="role-name" className={inputClass} required disabled={admin} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Description" htmlFor="role-description">
            <input id="role-description" className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </div>
        <p className="text-xs text-ink-muted">{pipelineNote}</p>
        {groupByModule(permissions).map(([module, items]) => (
          <fieldset key={module} className="border-t border-line-subtle">
            <legend className="pe-2 text-xs font-semibold text-ink">{module}</legend>
            <div className="grid gap-x-4 gap-y-2 pt-2 sm:grid-cols-2">
              {items.map((item) => {
                const required = admin && requiredGrants.includes(item.id);
                const locked = required || (!admin && item.platformOnly);
                return (
                  <label key={item.id} className={`flex items-start gap-2 text-xs ${locked ? 'text-ink-muted' : 'text-ink cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      className="mt-0.5 accent-violet-600"
                      checked={grants.includes(item.id)}
                      disabled={locked || saving}
                      onChange={(e) => setSelected(e.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))}
                    />
                    <span>
                      <span className="font-medium">{item.label}</span>
                      {locked && <span className="ms-1.5 text-ink-muted">· {required ? 'Required' : 'Platform only'}</span>}
                      <span className="block text-ink-muted mt-0.5">{item.description}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
      </form>
    </Dialog>
  );
}

function AssignmentDialog({
  role, roles, saving, onClose, onAssign,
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
  const accountOnly = role.id === adminId || target?.role === adminId;
  const tenantId = accountOnly || scope === 'account' ? null : Number(scope);
  const current = tenantId === null ? target?.role : target?.memberships?.find((m) => m.tenantId === tenantId)?.role;
  const currentName = roles.find((r) => r.id === current)?.name ?? current;
  const ready = target && (accountOnly || scope) && current !== role.id;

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
              {users.map((u) => (
                <option key={u.id} value={u.id} disabled={u.id === user?.id}>
                  {u.displayName ? `${u.displayName} (${u.username})` : u.username}
                </option>
              ))}
            </select>
          </Field>
          {!accountOnly && (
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
            {current && <p className="font-medium">{current === role.id ? 'Already assigned in this scope.' : `Replaces ${currentName}.`}</p>}
            {role.id === adminId ? (
              <p>This account role grants global access across all tenants.</p>
            ) : (
              <>
                {target?.role === adminId && <p className="font-medium text-rose-600">Replacing this account role removes global administrator access.</p>}
                <p>{tenantId === null
                  ? 'The account role applies only without memberships. Existing tenant roles will stay in effect.'
                  : 'A tenant role takes precedence in that tenant. Other memberships stay unchanged.'}</p>
              </>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

async function assignRole(target: UserDTO, role: string, tenantId: number | null) {
  if (tenantId === null) {
    return apiRequest(`/users/${target.id}/role`, { method: 'PATCH', body: JSON.stringify({ role }) });
  }
  // The tenant endpoint replaces the entire list. Keep changes made while the dialog was open.
  const { users } = await apiRequest<{ users: UserDTO[] }>('/users');
  const latest = users.find((u) => u.id === target.id);
  if (!latest?.memberships || latest.role === adminId) throw new Error('User access changed. Reopen the assignment and try again.');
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
  const [permissionBusy, setPermissionBusy] = useState<string | null>(null);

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
  const assignmentTable = useTableState<Role['members'][number], 'id' | 'user' | 'username' | 'scope'>({
    rows: assignmentRows,
    searchText: (member) =>
      `${member.userId} ${member.username} ${member.displayName} ${assignmentScope(member)} ${member.tenantName ?? ''}`,
    sortValue: (member, key) => {
      if (key === 'id') return member.userId;
      if (key === 'user') return member.displayName || member.username;
      if (key === 'username') return member.username;
      return assignmentScope(member);
    },
    initialSort: 'user',
  });

  if (!allowed) return <EmptyState title="Access restricted" description="Only platform administrators can manage roles." />;

  const dialogActions = { saving, onClose: () => { if (!saving) setModal(null); } };

  const togglePermission = async (permissionId: string, granted: boolean) => {
    if (!selected || permissionBusy) return;
    const next = granted
      ? [...selected.permissions, permissionId]
      : selected.permissions.filter((id) => id !== permissionId);
    setPermissionBusy(permissionId);
    try {
      await apiRequest(`/roles/${encodeURIComponent(selected.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: selected.name,
          description: selected.description,
          permissions: next,
        }),
      });
      notify(granted ? 'Permission granted.' : 'Permission removed.', 'success');
      await load();
      if (selected.id === adminId) await refreshProfile();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update permission.', 'error');
    } finally {
      setPermissionBusy(null);
    }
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
        description="Tenant users do not share one fixed role. Analyst, engineer, operator, steward, auditor, tenant admin, and custom roles each grant different pages and actions. Membership roles apply inside that tenant. Pipeline deletion is unavailable. Permission changes take effect on the next request."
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
        <div className="grid items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <Panel>
            <div className="max-h-60 overflow-y-auto divide-y divide-line-subtle lg:max-h-[65vh]">
              {filtered.map((role) => (
                <button
                  key={role.id}
                  type="button"
                  aria-pressed={selected.id === role.id}
                  onClick={() => setSelectedId(role.id)}
                  className={`flex w-full items-center gap-2 px-4 py-3 text-start text-xs cursor-pointer ${selected.id === role.id ? 'bg-accent-soft text-accent-ink' : 'text-ink hover:bg-surface-muted'}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold break-words">{role.name}</span>
                    <span className="block mt-1 text-ink-muted">{role.system ? 'System' : 'Custom'} · {role.permissions.length} permissions</span>
                  </span>
                  <span title="Assignments" className="inline-flex items-center gap-1 text-ink-muted tabular-nums">
                    <Users className="size-3.5" />{role.members.length}
                  </span>
                </button>
              ))}
            </div>
          </Panel>
          <Panel>
            <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3">
              <div className="min-w-0 flex-1 basis-48">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
                  {selected.id === adminId && <LockKeyhole className="size-4 shrink-0" aria-label="Protected role" />}
                  <span className="break-words">{selected.name}</span>
                </h3>
                <p className="text-xs text-ink-muted mt-1 break-words">{selected.description}</p>
              </div>
              <div className="flex items-center gap-1.5">
                {can('user:manage') && (
                  <Button size="sm" variant="outlineAccent" onClick={() => setModal({ kind: 'assign', role: selected })}>
                    <UserPlus className="size-3.5" /> Assign User
                  </Button>
                )}
                <ActionIconButton label="Edit role" onClick={() => setModal({ kind: 'edit', role: selected })}>
                  <Pencil className="size-4" />
                </ActionIconButton>
                {!selected.system && (
                  <ActionIconButton
                    tone="danger"
                    label={selected.members.length ? 'Reassign users before deleting this role' : 'Delete role'}
                    disabled={!!selected.members.length}
                    onClick={() => setModal({ kind: 'delete', role: selected })}
                  >
                    <Trash2 className="size-4" />
                  </ActionIconButton>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-1 border-b border-line-subtle px-4 pb-2.5">
              <Button size="sm" variant={showMembers ? 'ghost' : 'secondary'} aria-pressed={!showMembers} onClick={() => setShowMembers(false)}>
                Effective permissions · {selected.permissions.length}
              </Button>
              <Button size="sm" variant={showMembers ? 'secondary' : 'ghost'} aria-pressed={showMembers} onClick={() => setShowMembers(true)}>
                Assignments · {selected.members.length}
              </Button>
            </div>
            {!showMembers ? (
              <Capabilities
                role={selected}
                permissions={permissions}
                busyId={permissionBusy}
                onToggle={(permissionId, granted) => void togglePermission(permissionId, granted)}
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
                        ['ID', 'User', 'Username', 'Scope'],
                        assignmentTable.pageRows.map((member) => [
                          member.userId,
                          member.displayName || member.username,
                          member.username,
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
                        className="w-[76px]"
                        sortDir={assignmentTable.sortKey === 'id' ? assignmentTable.sortDir : null}
                        onSort={() => assignmentTable.toggleSort('id')}
                      >
                        ID
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={assignmentTable.sortKey === 'user' ? assignmentTable.sortDir : null}
                        onSort={() => assignmentTable.toggleSort('user')}
                      >
                        User
                      </TableHeaderCell>
                      <TableHeaderCell
                        sortDir={assignmentTable.sortKey === 'username' ? assignmentTable.sortDir : null}
                        onSort={() => assignmentTable.toggleSort('username')}
                      >
                        Username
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
                          <TableCell className="font-medium text-ink whitespace-nowrap">
                            {member.displayName || member.username}
                          </TableCell>
                          <TableCell className="text-ink-muted whitespace-nowrap">@{member.username}</TableCell>
                          <TableCell align="end" className="text-ink-secondary whitespace-nowrap">
                            {assignmentScope(member)}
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
