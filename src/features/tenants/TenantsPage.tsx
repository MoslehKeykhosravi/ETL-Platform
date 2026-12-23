import { useEffect, useState } from 'react';
import { Building2, Eye, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime, formatNumber } from '../../shared/lib/format';
import { useEntityTags } from '../../shared/lib/use-entity-tags';
import type { TenantDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import {
  ActionIconButton,
  SegmentedTabs,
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
  type SortDirection,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { SectionHero } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { TagFilterBar, TagList, TagPicker } from '../../shared/ui/TagManager';

interface TenantFormState {
  name: string;
  description: string;
  status: 'active' | 'inactive';
}

const emptyForm: TenantFormState = {
  name: '',
  description: '',
  status: 'active',
};

export function TenantsPage() {
  const { locale, globalSearch, notify, refreshProfile, t } = useApp();
  const [tenants, setTenants] = useState<TenantDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [sortKey, setSortKey] = useState<'name' | 'status' | 'pipelines'>('name');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [formOpen, setFormOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<TenantDTO | null>(null);
  const [viewTarget, setViewTarget] = useState<TenantDTO | null>(null);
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

  const toggleSort = (key: 'name' | 'status' | 'pipelines') => {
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

  const q = (localSearch || globalSearch).trim().toLowerCase();
  const filtered = tenants
    .filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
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
      if (sortKey === 'pipelines') return ((a.pipelineCount ?? 0) - (b.pipelineCount ?? 0)) * dir;
      if (sortKey === 'status') return a.status.localeCompare(b.status) * dir;
      return a.name.localeCompare(b.name) * dir;
    });

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const openCreate = () => {
    setEditTarget(null);
    setForm(emptyForm);
    setFormOpen(true);
  };

  const openEdit = (tenant: TenantDTO) => {
    setEditTarget(tenant);
    setForm({
      name: tenant.name,
      description: tenant.description ?? '',
      status: tenant.status === 'inactive' ? 'inactive' : 'active',
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim(),
        status: form.status,
      };
      if (editTarget) {
        const res = await apiRequest<{ tenant: TenantDTO }>(`/tenants/${editTarget.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify(`Tenant "${res.tenant.name}" updated.`, 'success');
      } else {
        const res = await apiRequest<{ tenant: TenantDTO }>('/tenants', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify(`Tenant "${res.tenant.name}" (${res.tenant.code}) created.`, 'success');
      }
      setFormOpen(false);
      setEditTarget(null);
      await load();
      await refreshProfile();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save tenant.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (tenant: TenantDTO) => {
    const nextStatus = tenant.status === 'active' ? 'inactive' : 'active';
    try {
      await apiRequest(`/tenants/${tenant.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      notify(`Tenant ${tenant.code} set to ${nextStatus}.`, 'success');
      await load();
      await refreshProfile();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update status.', 'error');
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

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow={locale === 'fa' ? 'مدیریت مستاجران' : 'ORGANIZATIONS'}
        title={t.nav.tenants}
        description="Isolated organizations, storage quotas, concurrency limits, and retention policies."
        countLabel={`${formatNumber(tenants.length, locale)} tenants`}
        icon={Building2}
      />

      <TableToolbar
        searchValue={localSearch}
        onSearchChange={(val) => {
          setLocalSearch(val);
          setPage(1);
        }}
        searchPlaceholder="Search tenants by ID, name, or code..."
        filters={
          <div className="flex flex-wrap items-center gap-2.5">
            <SegmentedTabs
              ariaLabel="Filter tenants by status"
              value={statusFilter}
              onChange={(val) => {
                setStatusFilter(val);
                setPage(1);
              }}
              options={[
                { id: 'all', label: 'All', count: tenants.length },
                { id: 'active', label: 'Active', count: tenants.filter((x) => x.status === 'active').length },
                { id: 'inactive', label: 'Inactive', count: tenants.filter((x) => x.status === 'inactive').length },
              ]}
            />
            <TagFilterBar
              tags={tagState.availableTags}
              selectedTagId={tagState.selectedTagId}
              onSelect={(id) => {
                tagState.setSelectedTagId(id);
                setPage(1);
              }}
            />
          </div>
        }
        actions={
          <Button variant="primary" size="sm" onClick={openCreate}>
            <Plus className="w-3.5 h-3.5" strokeWidth={1.9} />
            Create Tenant
          </Button>
        }
      />

      <TableContainer>
        {loading ? (
          <div className="px-6 py-12 text-center text-sm text-ink-muted">{t.common.loading}</div>
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No tenants configured"
            description="Create your first organization tenant to isolate connections, metadata, and ETL pipelines."
            icon={Building2}
            action={
              <Button variant="primary" onClick={openCreate}>
                Create Tenant
              </Button>
            }
          />
        ) : (
          <>
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell className="w-[76px]">ID</TableHeaderCell>
                  <TableHeaderCell sortDir={sortKey === 'name' ? sortDir : null} onSort={() => toggleSort('name')}>
                    Tenant Name
                  </TableHeaderCell>
                  <TableHeaderCell>Code</TableHeaderCell>
                  <TableHeaderCell>Tags</TableHeaderCell>
                  <TableHeaderCell sortDir={sortKey === 'status' ? sortDir : null} onSort={() => toggleSort('status')}>
                    Status
                  </TableHeaderCell>
                  <TableHeaderCell align="end">Users</TableHeaderCell>
                  <TableHeaderCell align="end">Connections</TableHeaderCell>
                  <TableHeaderCell
                    align="end"
                    sortDir={sortKey === 'pipelines' ? sortDir : null}
                    onSort={() => toggleSort('pipelines')}
                  >
                    Pipelines
                  </TableHeaderCell>
                  <TableHeaderCell align="end">Created</TableHeaderCell>
                  <TableHeaderCell align="end">Actions</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {paged.map((item) => {
                  const rowTags = tagState.getTagsFor(item.id);
                  return (
                  <TableRow key={item.id}>
                    <TableIdCell id={item.id} />
                    <TableCell>
                      <p className="font-medium text-ink truncate max-w-[220px]" title={item.name}>{item.name}</p>
                      {item.description ? (
                        <p className="text-xs text-ink-muted truncate max-w-xs" title={item.description}>{item.description}</p>
                      ) : null}
                    </TableCell>
                    <TableCell mono className="whitespace-nowrap">
                      {item.code}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1 min-w-0">
                        <TagList
                          tags={rowTags}
                          maxVisible={2}
                          emptyLabel=""
                          onRemove={(tg) => void tagState.unassignTag(tg.id, 'tenant', item.id)}
                        />
                        <TagPicker
                          entityType="tenant"
                          entityId={item.id}
                          availableTags={tagState.availableTags}
                          assignedTags={rowTags}
                          onAssign={tagState.assignTag}
                          onUnassign={tagState.unassignTag}
                          onCreateTag={tagState.createTag}
                          align="start"
                        />
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusLabel status={item.status} />
                    </TableCell>
                    <TableCell align="end" mono>
                      {formatNumber(item.userCount ?? 0, locale)}
                    </TableCell>
                    <TableCell align="end" mono>
                      {formatNumber(item.connectionCount ?? 0, locale)}
                    </TableCell>
                    <TableCell align="end" mono>
                      {formatNumber(item.pipelineCount ?? 0, locale)}
                    </TableCell>
                    <TableCell align="end" className="text-xs tabular-nums text-ink-muted whitespace-nowrap">
                      {formatDateTime(item.createdAt, locale)}
                    </TableCell>
                    <TableCell align="end">
                      <div className="inline-flex items-center gap-1">
                        <ActionIconButton label={`View ${item.name}`} onClick={() => setViewTarget(item)}>
                          <Eye className="w-4 h-4" strokeWidth={1.7} />
                        </ActionIconButton>
                        <ActionIconButton tone="accent" label={`Edit ${item.name}`} onClick={() => openEdit(item)}>
                          <Pencil className="w-4 h-4" strokeWidth={1.7} />
                        </ActionIconButton>
                        <Button size="sm" variant="ghost" onClick={() => void handleToggleStatus(item)}>
                          {item.status === 'active' ? 'Deactivate' : 'Activate'}
                        </Button>
                        <ActionIconButton
                          tone="danger"
                          label={`Delete ${item.name}`}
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
                  );
                })}
              </TableBody>
            </Table>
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
          </>
        )}
      </TableContainer>

      {/* Create / Edit Modal */}
      <Dialog
        open={formOpen}
        title={editTarget ? `Edit Tenant — ${editTarget.name}` : 'Create Tenant'}
        description={
          editTarget
            ? 'Update the tenant name, description, or operational status.'
            : 'Provide essential tenant details. Identifiers, timezone, and infrastructure defaults are configured automatically.'
        }
        onClose={() => {
          setFormOpen(false);
          setEditTarget(null);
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
              value={form.status}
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
                setEditTarget(null);
              }}
            >
              {t.common.cancel}
            </Button>
            <Button variant="primary" type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editTarget ? 'Save Changes' : 'Create Tenant'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* View Details Modal */}
      <Dialog
        open={Boolean(viewTarget)}
        title={viewTarget ? viewTarget.name : ''}
        description={viewTarget ? `Tenant ID: #${viewTarget.id} · Code: ${viewTarget.code}` : ''}
        onClose={() => setViewTarget(null)}
        maxWidthClass="max-w-lg"
      >
        {viewTarget && (
          <div className="space-y-4">
            {viewTarget.description ? (
              <p className="text-xs text-slate-600 dark:text-slate-300 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3">
                {viewTarget.description}
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Status</p>
                <div className="mt-1"><StatusLabel status={viewTarget.status} /></div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Environment</p>
                <p className="mt-1 font-medium capitalize text-slate-900 dark:text-slate-100">{viewTarget.environment}</p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Users / Connections / Pipelines</p>
                <p className="mt-1 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {viewTarget.userCount ?? 0} / {viewTarget.connectionCount ?? 0} / {viewTarget.pipelineCount ?? 0}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Storage Quota</p>
                <p className="mt-1 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {viewTarget.storageQuotaGb > 0 ? `${formatNumber(viewTarget.storageQuotaGb, locale)} GB` : 'Unlimited'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Concurrency Limit</p>
                <p className="mt-1 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {viewTarget.maxConcurrentPipelines > 0 ? `${viewTarget.maxConcurrentPipelines} pipelines` : 'Unlimited'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Data Retention</p>
                <p className="mt-1 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {viewTarget.retentionDays > 0 ? `${viewTarget.retentionDays} days` : 'Unlimited'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Timezone / Language</p>
                <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                  {viewTarget.timezone} · {viewTarget.language.toUpperCase()}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Created Date</p>
                <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                  {formatDateTime(viewTarget.createdAt, locale)}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setViewTarget(null)}>
                Close
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const target = viewTarget;
                  setViewTarget(null);
                  openEdit(target);
                }}
              >
                Edit Tenant
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Controlled Delete Modal */}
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
