import { useEffect, useMemo, useState } from 'react';
import { Building2, Database, GitBranch, Pencil, Trash2, Users } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime, formatNumber } from '../../shared/lib/format';
import { useEntityTags } from '../../shared/lib/use-entity-tags';
import type { TenantDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { CountBadge } from '../../shared/ui/CountBadge';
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
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TablePagination,
  TableRow,
  TableToolbar,
  type SortDirection,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { TenantTag } from '../../shared/ui/EntityTags';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { useTableFilters } from '../../shared/ui/TableFilter';
import { TagFilterBar } from '../../shared/ui/TagManager';

interface TenantFormState {
  code: string;
  name: string;
  description: string;
  industry: string;
  status: 'active' | 'inactive' | 'suspended';
  environment: string;
  storageQuotaGb: number;
  maxConcurrentPipelines: number;
  retentionDays: number;
}

const emptyForm: TenantFormState = {
  code: '',
  name: '',
  description: '',
  industry: '',
  status: 'active',
  environment: 'production',
  storageQuotaGb: 0,
  maxConcurrentPipelines: 0,
  retentionDays: 0,
};

type TenantSortKey =
  | 'id'
  | 'code'
  | 'name'
  | 'status'
  | 'users'
  | 'connections'
  | 'pipelines'
  | 'created';

function tenantToForm(tenant: TenantDTO): TenantFormState {
  return {
    code: tenant.code,
    name: tenant.name,
    description: tenant.description ?? '',
    industry: tenant.industry ?? '',
    status: tenant.status === 'inactive' || tenant.status === 'suspended' ? tenant.status : 'active',
    environment: tenant.environment || 'production',
    storageQuotaGb: tenant.storageQuotaGb ?? 0,
    maxConcurrentPipelines: tenant.maxConcurrentPipelines ?? 0,
    retentionDays: tenant.retentionDays ?? 0,
  };
}

export function TenantsPage() {
  const { locale, globalSearch, notify, refreshProfile, t } = useApp();
  const [tenants, setTenants] = useState<TenantDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [localSearch, setLocalSearch] = useState('');
  const [sortKey, setSortKey] = useState<TenantSortKey>('id');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [formOpen, setFormOpen] = useState(false);
  const [detailTarget, setDetailTarget] = useState<TenantDTO | null>(null);
  const [detailMode, setDetailMode] = useState<'view' | 'edit'>('view');
  const [editError, setEditError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<TenantDTO | null>(null);
  const [deleteMode, setDeleteMode] = useState<'deactivate' | 'permanent'>('deactivate');
  const [confirmCode, setConfirmCode] = useState('');
  const [form, setForm] = useState<TenantFormState>(emptyForm);
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{ tenants: TenantDTO[] }>('/tenants');
      setTenants(data.tenants);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load tenants.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const toggleSort = (key: TenantSortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    }
  };

  const tagState = useEntityTags(
    'tenant',
    tenants.map((item) => item.id),
  );

  const filterDefs = useMemo(
    () => [
      { id: 'id', label: 'ID', type: 'number' as const, accessor: (item: TenantDTO) => item.id },
      { id: 'code', label: 'Code', type: 'text' as const, accessor: (item: TenantDTO) => item.code },
      { id: 'name', label: 'Tenant Name', type: 'text' as const, accessor: (item: TenantDTO) => item.name },
      { id: 'status', label: 'Status', accessor: (item: TenantDTO) => item.status },
      { id: 'environment', label: 'Environment', accessor: (item: TenantDTO) => item.environment },
      { id: 'createdAt', label: 'Created', type: 'date' as const, accessor: (item: TenantDTO) => item.createdAt },
    ],
    [],
  );

  const tableFilters = useTableFilters(tenants, filterDefs);

  const q = (localSearch || globalSearch).trim().toLowerCase();
  const filtered = tableFilters.filteredRows
    .filter((item) => {
      if (!tagState.matchesTagFilter(item.id)) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        (item.description ?? '').toLowerCase().includes(q) ||
        String(item.id).includes(q)
      );
    })
    .sort((a, b) => {
      const dir = sortDir === 'desc' ? -1 : 1;
      if (sortKey === 'id') return (a.id - b.id) * dir;
      if (sortKey === 'code') return a.code.localeCompare(b.code) * dir;
      if (sortKey === 'status') return a.status.localeCompare(b.status) * dir;
      if (sortKey === 'users') return ((a.userCount ?? 0) - (b.userCount ?? 0)) * dir;
      if (sortKey === 'connections') return ((a.connectionCount ?? 0) - (b.connectionCount ?? 0)) * dir;
      if (sortKey === 'pipelines') return ((a.pipelineCount ?? 0) - (b.pipelineCount ?? 0)) * dir;
      if (sortKey === 'created') return a.createdAt.localeCompare(b.createdAt) * dir;
      return a.name.localeCompare(b.name) * dir;
    });

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);
  const editing = detailMode === 'edit' && Boolean(detailTarget);

  const openCreate = () => {
    setDetailTarget(null);
    setEditError('');
    setForm(emptyForm);
    setFormOpen(true);
  };

  const openView = (tenant: TenantDTO) => {
    setFormOpen(false);
    setDetailTarget(tenant);
    setDetailMode('view');
    setEditError('');
  };

  const openEdit = (tenant: TenantDTO) => {
    setFormOpen(false);
    setDetailTarget(tenant);
    setDetailMode('edit');
    setEditError('');
    setForm(tenantToForm(tenant));
  };

  const closeDetail = () => {
    setDetailTarget(null);
    setDetailMode('view');
    setEditError('');
    setForm(emptyForm);
  };

  const validateTenantForm = () => {
    const name = form.name.trim();
    if (name.length < 2) return 'Tenant name must be at least 2 characters.';
    if (name.length > 120) return 'Tenant name must be 120 characters or fewer.';
    if (form.description.trim().length > 500) return 'Description must be 500 characters or fewer.';
    if (detailMode === 'edit' && form.code.trim().length < 2) return 'Tenant code must be at least 2 characters.';
    return '';
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const validationError = validateTenantForm();
    if (validationError) {
      if (detailTarget && detailMode === 'edit') setEditError(validationError);
      notify(validationError, 'warning');
      return;
    }
    setSubmitting(true);
    setEditError('');
    try {
      if (detailTarget && detailMode === 'edit') {
        const res = await apiRequest<{ tenant: TenantDTO }>(`/tenants/${detailTarget.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            code: form.code.trim(),
            name: form.name.trim(),
            description: form.description.trim(),
            ...(form.industry.trim().length >= 2 ? { industry: form.industry.trim() } : {}),
            status: form.status,
            environment: form.environment,
            storageQuotaGb: Number(form.storageQuotaGb),
            maxConcurrentPipelines: Number(form.maxConcurrentPipelines),
            retentionDays: Number(form.retentionDays),
          }),
        });
        notify(`Tenant "${res.tenant.name}" updated.`, 'success');
        closeDetail();
      } else {
        const res = await apiRequest<{ tenant: TenantDTO }>('/tenants', {
          method: 'POST',
          body: JSON.stringify({
            name: form.name.trim(),
            description: form.description.trim(),
            status: form.status === 'suspended' ? 'inactive' : form.status,
          }),
        });
        notify(`Tenant "${res.tenant.name}" (${res.tenant.code}) created.`, 'success');
        setFormOpen(false);
        setForm(emptyForm);
      }
      await load();
      await refreshProfile();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save tenant.';
      if (detailTarget && detailMode === 'edit') setEditError(message);
      notify(message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleControlledDelete = async () => {
    if (!deleteTarget) return;
    if (deleteMode === 'permanent' && confirmCode.trim().toUpperCase() !== deleteTarget.code.toUpperCase()) {
      notify(`Type "${deleteTarget.code}" to confirm permanent deletion.`, 'warning');
      return;
    }
    setSubmitting(true);
    try {
      if (deleteMode === 'permanent') {
        await apiRequest(
          `/tenants/${deleteTarget.id}?permanent=true&confirm=${encodeURIComponent(confirmCode.trim().toUpperCase())}`,
          { method: 'DELETE' },
        );
        notify(`Tenant ${deleteTarget.code} permanently deleted.`, 'info');
      } else {
        await apiRequest(`/tenants/${deleteTarget.id}`, { method: 'DELETE' });
        notify(`Tenant ${deleteTarget.code} deactivated.`, 'success');
      }
      setDeleteTarget(null);
      setConfirmCode('');
      setDeleteMode('deactivate');
      await load();
      await refreshProfile();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete operation failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const exportTenants = () => {
    downloadTableCsv(
      'tenants',
      ['ID', 'Code', 'Name', 'Status', 'Users', 'Connections', 'Pipelines', 'Created'],
      filtered.map((item) => [
        item.id,
        item.code,
        item.name,
        item.status,
        item.userCount ?? 0,
        item.connectionCount ?? 0,
        item.pipelineCount ?? 0,
        item.createdAt,
      ]),
    );
  };

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow={locale === 'fa' ? 'مدیریت مستاجران' : 'ORGANIZATIONS'}
        title={t.nav.tenants}
        description="Isolated organizations, storage quotas, concurrency limits, and retention policies."
        countLabel={visibleCountLabel([{ count: tenants.length, singular: 'tenant' }])}
        icon={Building2}
      />

      <TableToolbar
        searchValue={localSearch}
        onSearchChange={(val) => {
          setLocalSearch(val);
          setPage(1);
        }}
        searchPlaceholder="Search tenants by ID, name, or code..."
        tableFilter={{
          columns: tableFilters.columns,
          rules: tableFilters.rules,
          onChange: (next) => {
            tableFilters.setRules(next);
            setPage(1);
          },
        }}
        viewMode={viewMode === 'grid' ? 'grid' : 'list'}
        onViewModeChange={(mode) => setViewMode(mode === 'grid' ? 'grid' : 'table')}
        filters={
          tagState.availableTags.length > 0 ? (
            <TagFilterBar
              tags={tagState.availableTags}
              selectedTagId={tagState.selectedTagId}
              onSelect={(id) => {
                tagState.setSelectedTagId(id);
                setPage(1);
              }}
            />
          ) : undefined
        }
        actions={
          <>
            <AddActionButton icon={Building2} label="Create Tenant" onClick={openCreate} />
            <RefreshIconButton label="Refresh tenants" onClick={() => void load()} spinning={loading} disabled={loading} />
          </>
        }
      />

      <TableContainer
        footer={
          !loading && filtered.length > 0 ? (
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalItems={filtered.length}
              onPageChange={setPage}
              onPageSizeChange={(n) => {
                setPageSize(n);
                setPage(1);
              }}
              onExport={exportTenants}
              exportLabel="Export displayed tenants"
            />
          ) : undefined
        }
      >
        {loading ? (
          <div className="px-6 py-12 text-center text-sm text-ink-muted">{t.common.loading}</div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No tenants configured"
            description="Create your first organization tenant to isolate connections, metadata, and ETL pipelines."
            icon={Building2}
            action={<AddActionButton icon={Building2} label="Create Tenant" onClick={openCreate} />}
          />
        ) : viewMode === 'grid' ? (
          <TableEntityGrid>
            {paged.map((item) => (
              <TableEntityGridCard
                key={item.id}
                selected={detailTarget?.id === item.id}
                onClick={() => openView(item)}
                title={item.name}
                subtitle={`#${item.id} · ${item.code}`}
                status={<StatusLabel status={item.status} />}
                meta={
                  <div className="space-y-2">
                    <TenantTag name={item.name} tenantId={item.id} maxWidthClass="max-w-full" />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <CountBadge icon={Users} count={item.userCount ?? 0} tone="blue" label="Users" />
                      <CountBadge icon={Database} count={item.connectionCount ?? 0} tone="cyan" label="Connections" />
                      <CountBadge icon={GitBranch} count={item.pipelineCount ?? 0} tone="violet" label="Pipelines" />
                    </div>
                  </div>
                }
                actions={
                  <>
                    <ActionIconButton tone="accent" label={`Edit ${item.name}`} onClick={() => openEdit(item)}>
                      <Pencil className="w-4 h-4" strokeWidth={1.7} />
                    </ActionIconButton>
                    <ActionIconButton
                      tone="danger"
                      label={`Remove ${item.name}`}
                      onClick={() => {
                        setDeleteTarget(item);
                        setDeleteMode('deactivate');
                        setConfirmCode('');
                      }}
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.7} />
                    </ActionIconButton>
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
                  sortDir={sortKey === 'id' ? sortDir : null}
                  onSort={() => toggleSort('id')}
                >
                  ID
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'code' ? sortDir : null} onSort={() => toggleSort('code')}>
                  Code
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'name' ? sortDir : null} onSort={() => toggleSort('name')}>
                  Tenant Name
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'status' ? sortDir : null} onSort={() => toggleSort('status')}>
                  Status
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={sortKey === 'users' ? sortDir : null}
                  onSort={() => toggleSort('users')}
                >
                  Users
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={sortKey === 'connections' ? sortDir : null}
                  onSort={() => toggleSort('connections')}
                >
                  Connections
                </TableHeaderCell>
                <TableHeaderCell
                  sortDir={sortKey === 'pipelines' ? sortDir : null}
                  onSort={() => toggleSort('pipelines')}
                >
                  Pipelines
                </TableHeaderCell>
                <TableHeaderCell
                  align="end"
                  sortDir={sortKey === 'created' ? sortDir : null}
                  onSort={() => toggleSort('created')}
                >
                  Created
                </TableHeaderCell>
                <TableHeaderCell align="end">Actions</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {paged.map((item) => (
                <TableRow
                  key={item.id}
                  interactive
                  selected={detailTarget?.id === item.id}
                  onClick={() => openView(item)}
                >
                  <TableIdCell id={item.id} />
                  <TableCell mono className="whitespace-nowrap">
                    {item.code}
                  </TableCell>
                  <TableCell>
                    <div className="min-w-0 space-y-0.5">
                      <TenantTag name={item.name} tenantId={item.id} maxWidthClass="max-w-[240px]" />
                      {item.description ? (
                        <p className="text-xs text-ink-muted truncate max-w-xs" title={item.description}>
                          {item.description}
                        </p>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusLabel status={item.status} />
                  </TableCell>
                  <TableCell>
                    <CountBadge icon={Users} count={item.userCount ?? 0} tone="blue" label="Users" />
                  </TableCell>
                  <TableCell>
                    <CountBadge icon={Database} count={item.connectionCount ?? 0} tone="cyan" label="Connections" />
                  </TableCell>
                  <TableCell>
                    <CountBadge icon={GitBranch} count={item.pipelineCount ?? 0} tone="violet" label="Pipelines" />
                  </TableCell>
                  <TableCell align="end" className="text-xs tabular-nums text-ink-muted whitespace-nowrap">
                    {formatDateTime(item.createdAt, locale)}
                  </TableCell>
                  <TableCell align="end">
                    <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <ActionIconButton tone="accent" label={`Edit ${item.name}`} onClick={() => openEdit(item)}>
                        <Pencil className="w-4 h-4" strokeWidth={1.7} />
                      </ActionIconButton>
                      <ActionIconButton
                        tone="danger"
                        label={`Remove ${item.name}`}
                        onClick={() => {
                          setDeleteTarget(item);
                          setDeleteMode('deactivate');
                          setConfirmCode('');
                        }}
                      >
                        <Trash2 className="w-4 h-4" strokeWidth={1.7} />
                      </ActionIconButton>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableContainer>

      <Dialog
        open={formOpen}
        title="Create Tenant"
        description="Provide essential tenant details. Identifiers, timezone, and infrastructure defaults are configured automatically."
        onClose={() => {
          setFormOpen(false);
        }}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <Field label="Tenant Name" htmlFor="tenant-name">
            <input
              id="tenant-name"
              required
              minLength={2}
              maxLength={120}
              className={inputClass}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Nordic Pharma Group"
            />
          </Field>
          <Field label="Description (optional)" htmlFor="tenant-description">
            <textarea
              id="tenant-description"
              rows={3}
              maxLength={500}
              className={inputClass}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Business unit or data domain summary..."
            />
          </Field>
          <Field label="Status" htmlFor="tenant-status">
            <select
              id="tenant-status"
              className={inputClass}
              value={form.status === 'suspended' ? 'inactive' : form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as 'active' | 'inactive' })}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </Field>
          <p className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
            Tenant ID, internal code, timezone (<span className="font-mono text-slate-700 dark:text-slate-300">Asia/Tehran</span>), and default language are assigned automatically with no preset storage, concurrency, or retention limits.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => {
                setFormOpen(false);
              }}
            >
              {t.common.cancel}
            </Button>
            <Button variant="primary" type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Create Tenant'}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(detailTarget)}
        title={detailTarget ? detailTarget.name : ''}
        description={detailTarget ? `Tenant ID: #${detailTarget.id} · Code: ${detailTarget.code}` : ''}
        onClose={closeDetail}
        maxWidthClass="max-w-lg"
        footer={
          detailTarget ? (
            editing ? (
              <EditSessionActions saving={submitting} onCancel={closeDetail} form="tenant-detail-form" />
            ) : (
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={closeDetail}>
                  Close
                </Button>
                <Button variant="secondary" onClick={() => openEdit(detailTarget)}>
                  Edit Tenant
                </Button>
              </div>
            )
          ) : null
        }
      >
        {detailTarget && (
          <form
            id="tenant-detail-form"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (editing) void handleSave();
            }}
          >
            {editing ? (
              <>
                <Field label="Tenant Name" htmlFor="edit-tenant-name">
                  <input
                    id="edit-tenant-name"
                    required
                    minLength={2}
                    maxLength={120}
                    className={inputClass}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </Field>
                <Field label="Code" htmlFor="edit-tenant-code">
                  <input
                    id="edit-tenant-code"
                    required
                    minLength={2}
                    maxLength={32}
                    className={`${inputClass} font-mono`}
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                  />
                </Field>
                <Field label="Description" htmlFor="edit-tenant-description">
                  <textarea
                    id="edit-tenant-description"
                    rows={3}
                    maxLength={500}
                    className={inputClass}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Status" htmlFor="edit-tenant-status">
                    <select
                      id="edit-tenant-status"
                      className={inputClass}
                      value={form.status}
                      onChange={(e) =>
                        setForm({ ...form, status: e.target.value as TenantFormState['status'] })
                      }
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                      <option value="suspended">Suspended</option>
                    </select>
                  </Field>
                  <Field label="Environment" htmlFor="edit-tenant-environment">
                    <select
                      id="edit-tenant-environment"
                      className={inputClass}
                      value={form.environment}
                      onChange={(e) => setForm({ ...form, environment: e.target.value })}
                    >
                      <option value="development">Development</option>
                      <option value="test">Test</option>
                      <option value="staging">Staging</option>
                      <option value="production">Production</option>
                    </select>
                  </Field>
                  <Field label="Industry" htmlFor="edit-tenant-industry">
                    <input
                      id="edit-tenant-industry"
                      className={inputClass}
                      value={form.industry}
                      onChange={(e) => setForm({ ...form, industry: e.target.value })}
                    />
                  </Field>
                  <Field label="Storage Quota (GB)" htmlFor="edit-tenant-storage">
                    <input
                      id="edit-tenant-storage"
                      type="number"
                      min={0}
                      className={inputClass}
                      value={form.storageQuotaGb}
                      onChange={(e) => setForm({ ...form, storageQuotaGb: Number(e.target.value) })}
                    />
                  </Field>
                  <Field label="Concurrency Limit" htmlFor="edit-tenant-concurrency">
                    <input
                      id="edit-tenant-concurrency"
                      type="number"
                      min={0}
                      className={inputClass}
                      value={form.maxConcurrentPipelines}
                      onChange={(e) => setForm({ ...form, maxConcurrentPipelines: Number(e.target.value) })}
                    />
                  </Field>
                  <Field label="Data Retention (days)" htmlFor="edit-tenant-retention">
                    <input
                      id="edit-tenant-retention"
                      type="number"
                      min={0}
                      className={inputClass}
                      value={form.retentionDays}
                      onChange={(e) => setForm({ ...form, retentionDays: Number(e.target.value) })}
                    />
                  </Field>
                </div>
              </>
            ) : (
              <>
                {detailTarget.description ? (
                  <p className="text-xs text-slate-600 dark:text-slate-300 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3">
                    {detailTarget.description}
                  </p>
                ) : null}
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">Status</p>
                    <div className="mt-1">
                      <StatusLabel status={detailTarget.status} />
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">Environment</p>
                    <p className="mt-1 font-medium capitalize text-slate-900 dark:text-slate-100">{detailTarget.environment}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">Industry</p>
                    <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">{detailTarget.industry || '—'}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">Users / Connections / Pipelines</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <CountBadge icon={Users} count={detailTarget.userCount ?? 0} tone="blue" label="Users" />
                      <CountBadge icon={Database} count={detailTarget.connectionCount ?? 0} tone="cyan" label="Connections" />
                      <CountBadge icon={GitBranch} count={detailTarget.pipelineCount ?? 0} tone="violet" label="Pipelines" />
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">Storage Quota</p>
                    <p className="mt-1 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {detailTarget.storageQuotaGb > 0 ? `${formatNumber(detailTarget.storageQuotaGb, locale)} GB` : 'Unlimited'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">Concurrency Limit</p>
                    <p className="mt-1 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {detailTarget.maxConcurrentPipelines > 0 ? `${detailTarget.maxConcurrentPipelines} pipelines` : 'Unlimited'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">Data Retention</p>
                    <p className="mt-1 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {detailTarget.retentionDays > 0 ? `${detailTarget.retentionDays} days` : 'Unlimited'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">Timezone / Language</p>
                    <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                      {detailTarget.timezone} · {detailTarget.language.toUpperCase()}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-slate-500">Created Date</p>
                    <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                      {formatDateTime(detailTarget.createdAt, locale)}
                    </p>
                  </div>
                </div>
              </>
            )}
            {editError ? <p className="text-xs text-rose-600 dark:text-rose-400">{editError}</p> : null}
          </form>
        )}
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        title={deleteTarget ? `Remove Tenant — ${deleteTarget.code}` : 'Remove Tenant'}
        description="Deactivation is recommended to preserve audit trails and dependent resources."
        onClose={() => {
          setDeleteTarget(null);
          setConfirmCode('');
        }}
        maxWidthClass="max-w-md"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <div className="space-y-2 text-xs">
              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 p-3 cursor-pointer">
                <input
                  type="radio"
                  name="deleteMode"
                  checked={deleteMode === 'deactivate'}
                  onChange={() => setDeleteMode('deactivate')}
                  className="mt-0.5 text-violet-700"
                />
                <span>
                  <span className="block font-medium text-slate-900 dark:text-slate-100">
                    Deactivate tenant (recommended)
                  </span>
                  <span className="block text-slate-500 mt-0.5">
                    Marks tenant inactive while keeping pipelines, connections, and audit history intact.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2.5 rounded-lg border border-rose-200 dark:border-rose-900/60 p-3 cursor-pointer">
                <input
                  type="radio"
                  name="deleteMode"
                  checked={deleteMode === 'permanent'}
                  onChange={() => setDeleteMode('permanent')}
                  className="mt-0.5 text-rose-600"
                />
                <span>
                  <span className="block font-medium text-rose-700 dark:text-rose-300">
                    Permanently delete tenant
                  </span>
                  <span className="block text-slate-500 mt-0.5">
                    Blocked by the backend if dependent connections or pipelines exist.
                  </span>
                </span>
              </label>
            </div>

            {deleteMode === 'permanent' && (
              <Field label={`Type ${deleteTarget.code} to confirm`} htmlFor="confirm-tenant-code">
                <input
                  id="confirm-tenant-code"
                  className={`${inputClass} font-mono`}
                  value={confirmCode}
                  onChange={(e) => setConfirmCode(e.target.value.toUpperCase())}
                  placeholder={deleteTarget.code}
                />
              </Field>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                variant="secondary"
                onClick={() => {
                  setDeleteTarget(null);
                  setConfirmCode('');
                }}
              >
                {t.common.cancel}
              </Button>
              <Button
                variant={deleteMode === 'permanent' ? 'danger' : 'primary'}
                disabled={submitting}
                onClick={() => void handleControlledDelete()}
              >
                {submitting
                  ? 'Processing...'
                  : deleteMode === 'permanent'
                    ? 'Permanently Delete'
                    : 'Deactivate Tenant'}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
