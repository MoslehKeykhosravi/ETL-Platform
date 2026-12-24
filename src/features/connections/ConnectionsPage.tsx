import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Database,
  GitBranch,
  Loader2,
  Pencil,
  PlugZap,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_CONNECTIONS, DEMO_PIPELINES, DEMO_TENANTS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { formatDateTime, maskSecretReference } from '../../shared/lib/format';
import { useEntityTags } from '../../shared/lib/use-entity-tags';
import type { ConnectionDTO, ConnectionType } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { CountBadge } from '../../shared/ui/CountBadge';
import { ConnectionRoleTag, ConnectionTag, TenantTag } from '../../shared/ui/EntityTags';
import { useTableFilters } from '../../shared/ui/TableFilter';
import {
  ActionIconButton,
  AddActionButton,
  EditSessionActions,
  RefreshIconButton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableState,
  TableHeaderCell,
  TableIdCell,
  TableRow,
  TableToolbar,
  type SortDirection,
} from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { SectionHero, visibleCountLabel } from '../../shared/ui/SectionHero';
import { Skeleton } from '../../shared/ui/Skeleton';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { TagFilterBar } from '../../shared/ui/TagManager';

interface ConnectorOption {
  value: ConnectionType;
  label: string;
  port: number;
  isFileOrEmbedded?: boolean;
  supportsSsl?: boolean;
  supportsAuth?: boolean;
  supportsPool?: boolean;
  endpointLabel?: string;
  endpointPlaceholder?: string;
}

const CONNECTOR_TYPES: ConnectorOption[] = [
  { value: 'sqlserver', label: 'SQL Server', port: 1433, supportsSsl: true, supportsAuth: true, supportsPool: true, endpointLabel: 'Host / Server', endpointPlaceholder: 'sql.corp.example.com' },
  { value: 'postgresql', label: 'PostgreSQL', port: 5432, supportsSsl: true, supportsAuth: true, supportsPool: true, endpointLabel: 'Host / Server', endpointPlaceholder: 'pg.corp.example.com' },
  { value: 'mysql', label: 'MySQL', port: 3306, supportsSsl: true, supportsAuth: true, supportsPool: true, endpointLabel: 'Host / Server', endpointPlaceholder: 'mysql.corp.example.com' },
  { value: 'mariadb', label: 'MariaDB', port: 3306, supportsSsl: true, supportsAuth: true, supportsPool: true, endpointLabel: 'Host / Server', endpointPlaceholder: 'maria.corp.example.com' },
  { value: 'clickhouse', label: 'ClickHouse', port: 8123, supportsSsl: true, supportsAuth: true, supportsPool: true, endpointLabel: 'Host / Endpoint', endpointPlaceholder: 'ch.analytics.example.com' },
  { value: 'oracle', label: 'Oracle', port: 1521, supportsSsl: true, supportsAuth: true, supportsPool: true, endpointLabel: 'Host / Listener', endpointPlaceholder: 'ora.corp.example.com' },
  { value: 'sqlite', label: 'SQLite (File)', port: 0, isFileOrEmbedded: true, endpointLabel: 'SQLite Database Path', endpointPlaceholder: '/data/sqlite/app.db' },
  { value: 'duckdb', label: 'DuckDB (Embedded / File)', port: 0, isFileOrEmbedded: true, endpointLabel: 'Database File Path (or :memory:)', endpointPlaceholder: '/data/duckdb/analytics.duckdb' },
  { value: 'sharepoint', label: 'SharePoint Online', port: 443, supportsSsl: true, supportsAuth: true, endpointLabel: 'SharePoint Site Host', endpointPlaceholder: 'tenant.sharepoint.com' },
  { value: 's3', label: 'S3-Compatible Object Storage', port: 443, supportsSsl: true, supportsAuth: true, endpointLabel: 'Endpoint Host', endpointPlaceholder: 's3.amazonaws.com' },
  { value: 'rest_api', label: 'REST API Endpoint', port: 443, supportsSsl: true, supportsAuth: true, endpointLabel: 'API Base Host', endpointPlaceholder: 'api.partner.example.com' },
  { value: 'parquet', label: 'Parquet Storage Path', port: 0, isFileOrEmbedded: true, endpointLabel: 'Directory / Storage Path', endpointPlaceholder: '/data/staging/parquet/' },
  { value: 'csv', label: 'CSV Directory / File', port: 0, isFileOrEmbedded: true, endpointLabel: 'File or Folder Path', endpointPlaceholder: '/data/inbound/csv/' },
  { value: 'json', label: 'JSON / JSONL Directory', port: 0, isFileOrEmbedded: true, endpointLabel: 'File or Folder Path', endpointPlaceholder: '/data/inbound/json/' },
  { value: 'excel', label: 'Excel Workbook Path', port: 0, isFileOrEmbedded: true, endpointLabel: 'Workbook Path', endpointPlaceholder: '/data/inbound/excel/' },
];

function getConnectorMeta(type: string): ConnectorOption {
  return CONNECTOR_TYPES.find((c) => c.value === type) ?? CONNECTOR_TYPES[0];
}

interface ConnectionFormState {
  tenantId: number;
  name: string;
  type: ConnectionType;
  role: 'source' | 'destination' | 'both';
  host: string;
  port: number;
  authType: 'sql_auth' | 'read_only' | 'oauth2' | 'api_key' | 'iam' | 'none';
  username: string;
  password: string;
  clearPassword: boolean;
  sslEnabled: boolean;
  timeoutSeconds: number;
  poolSize: number;
  environment: 'development' | 'test' | 'staging' | 'production';
  owner: string;
  description: string;
}

const emptyForm: ConnectionFormState = {
  tenantId: 1,
  name: '',
  type: 'sqlserver',
  role: 'source',
  host: '',
  port: 1433,
  authType: 'read_only',
  username: '',
  password: '',
  clearPassword: false,
  sslEnabled: true,
  timeoutSeconds: 30,
  poolSize: 5,
  environment: 'production',
  owner: 'Data Engineering',
  description: '',
};

export function ConnectionsPage() {
  const { isLiveMode, globalSearch, notify, t, can, activeTenantId, accessibleTenants } = useApp();
  const canWrite = can('connection:write');
  const canDelete = can('connection:delete');
  const canTest = can('connection:test');
  const tenants = isLiveMode
    ? accessibleTenants.filter((tenant) => activeTenantId === 'all' || tenant.id === activeTenantId)
    : DEMO_TENANTS;
  const [connections, setConnections] = useState<ConnectionDTO[]>([]);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [localSearch, setLocalSearch] = useState('');
  const [sortKey, setSortKey] = useState<'id' | 'code' | 'tenant' | 'name' | 'role' | 'status' | 'endpoint' | 'created'>('id');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [viewTarget, setViewTarget] = useState<ConnectionDTO | null>(null);
  const [editTarget, setEditTarget] = useState<ConnectionDTO | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ConnectionDTO | null>(null);
  const [deleteDeps, setDeleteDeps] = useState<Array<{ id: number; code: string; name: string; role: string }>>([]);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [draftTesting, setDraftTesting] = useState(false);
  const [draftTestResult, setDraftTestResult] = useState<{ status: string; message: string } | null>(null);
  const [form, setForm] = useState<ConnectionFormState>(emptyForm);

  const load = async () => {
    if (!isLiveMode) {
      const demoWithCounts = DEMO_CONNECTIONS.map((c) => ({
        ...c,
        dependentPipelineCount: DEMO_PIPELINES.filter(
          (p) => p.sourceConnectionId === c.id || p.destinationConnectionId === c.id,
        ).length,
      }));
      setConnections(demoWithCounts);
      return;
    }
    setLoading(true);
    try {
      const tenantQuery = typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
      const cRes = await apiRequest<{ connections: ConnectionDTO[] }>(`/connections${tenantQuery}`);
      setConnections(cRes.connections);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load connections.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode, activeTenantId]);

  const tagState = useEntityTags(
    'connection',
    connections.map((c) => c.id),
  );

  const toggleSort = (key: typeof sortKey) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    }
    setPage(1);
  };

  const filterDefs = useMemo(
    () => [
      { id: 'id', label: 'ID', type: 'number' as const, accessor: (c: ConnectionDTO) => c.id },
      { id: 'code', label: 'Code', type: 'text' as const, accessor: (c: ConnectionDTO) => c.code },
      { id: 'tenant', label: 'Tenant', accessor: (c: ConnectionDTO) => c.tenantName ?? `Tenant #${c.tenantId}` },
      { id: 'name', label: 'Connection', type: 'text' as const, accessor: (c: ConnectionDTO) => c.name },
      { id: 'role', label: 'Role', accessor: (c: ConnectionDTO) => c.role },
      {
        id: 'endpoint',
        label: 'Endpoint',
        type: 'text' as const,
        accessor: (c: ConnectionDTO) =>
          getConnectorMeta(c.type).isFileOrEmbedded ? c.host || ':memory:' : `${c.host}:${c.port}`,
      },
      { id: 'status', label: 'Status', accessor: (c: ConnectionDTO) => c.status },
      { id: 'created', label: 'Created', type: 'date' as const, accessor: (c: ConnectionDTO) => c.createdAt },
    ],
    [],
  );

  const tableFilters = useTableFilters(connections, filterDefs);

  const filtered = tableFilters.filteredRows
    .filter((c) => {
      if (!tagState.matchesTagFilter(c.id)) return false;
      const q = (localSearch || globalSearch).trim().toLowerCase();
      if (!q) return true;
      return (
        String(c.id).includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        (c.tenantName ?? '').toLowerCase().includes(q) ||
        c.type.toLowerCase().includes(q) ||
        c.role.toLowerCase().includes(q) ||
        c.host.toLowerCase().includes(q) ||
        (c.description ?? '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const dir = sortDir === 'desc' ? -1 : 1;
      if (sortKey === 'id') return (a.id - b.id) * dir;
      if (sortKey === 'code') return a.code.localeCompare(b.code) * dir;
      if (sortKey === 'tenant') return (a.tenantName ?? `Tenant #${a.tenantId}`).localeCompare(b.tenantName ?? `Tenant #${b.tenantId}`) * dir;
      if (sortKey === 'status') return a.status.localeCompare(b.status) * dir;
      if (sortKey === 'role') return a.role.localeCompare(b.role) * dir;
      if (sortKey === 'endpoint') return `${a.host}:${a.port}`.localeCompare(`${b.host}:${b.port}`) * dir;
      if (sortKey === 'created') return (a.createdAt ?? '').localeCompare(b.createdAt ?? '') * dir;
      return a.name.localeCompare(b.name) * dir;
    });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  useEffect(() => {
    setPage(1);
  }, [tagState.selectedTagId, localSearch, globalSearch, tableFilters.rules]);

  const openCreate = () => {
    setEditTarget(null);
    setViewTarget(null);
    setDraftTestResult(null);
    setForm({ ...emptyForm, tenantId: tenants[0]?.id ?? 1 });
    setCreateOpen(true);
  };

  const openView = (conn: ConnectionDTO) => {
    setCreateOpen(false);
    setEditTarget(null);
    setViewTarget(conn);
    setDraftTestResult(null);
  };

  const openEdit = (conn: ConnectionDTO) => {
    setViewTarget(conn);
    setEditTarget(conn);
    setDraftTestResult(null);
    setForm({
      tenantId: conn.tenantId,
      name: conn.name,
      type: conn.type,
      role: conn.role,
      host: conn.host,
      port: conn.port,
      authType: (conn.authType as ConnectionFormState['authType']) || 'read_only',
      username: conn.username,
      password: '', // Never pre-populate stored passwords
      clearPassword: false,
      sslEnabled: conn.sslEnabled,
      timeoutSeconds: conn.timeoutSeconds,
      poolSize: conn.poolSize,
      environment: (conn.environment as ConnectionFormState['environment']) || 'production',
      owner: conn.owner,
      description: conn.description ?? '',
    });
    setCreateOpen(false);
  };

  const cancelEdit = () => {
    setEditTarget(null);
    setViewTarget(null);
    setDraftTestResult(null);
    setForm(emptyForm);
  };

  const requestDelete = async (conn: ConnectionDTO) => {
    setDeleteTarget(conn);
    if (!isLiveMode) {
      const deps = DEMO_PIPELINES.filter(
        (p) => p.sourceConnectionId === conn.id || p.destinationConnectionId === conn.id,
      ).map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        role: p.sourceConnectionId === conn.id ? 'source' : 'destination',
      }));
      setDeleteDeps(deps);
      return;
    }
    try {
      const res = await apiRequest<{
        dependencies: Array<{ id: number; code: string; name: string; role: string }>;
      }>(`/connections/${conn.id}/dependencies`);
      setDeleteDeps(res.dependencies);
    } catch {
      setDeleteDeps([]);
    }
  };

  const handleTestDraft = async () => {
    setDraftTesting(true);
    setDraftTestResult(null);
    if (!isLiveMode) {
      const meta = getConnectorMeta(form.type);
      setTimeout(() => {
        setDraftTestResult({
          status: meta.isFileOrEmbedded ? 'healthy' : form.host.trim() ? 'healthy' : 'error',
          message: meta.isFileOrEmbedded
            ? `Embedded/file endpoint (${form.type}) syntax validated (preview mode).`
            : form.host.trim()
              ? `Endpoint format valid for ${form.host}:${form.port}. Sign in for live TCP probe.`
              : 'Enter a host or endpoint before testing.',
        });
        setDraftTesting(false);
      }, 250);
      return;
    }
    try {
      const res = await apiRequest<{ result: { status: string; message: string } }>(
        '/connections/test-draft',
        {
          method: 'POST',
          body: JSON.stringify({
            type: form.type,
            host: form.host,
            port: Number(form.port),
            timeoutSeconds: Number(form.timeoutSeconds),
          }),
        },
      );
      setDraftTestResult(res.result);
    } catch (err) {
      setDraftTestResult({
        status: 'error',
        message: err instanceof Error ? err.message : 'Test failed.',
      });
    } finally {
      setDraftTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      notify('Connection name is required.', 'warning');
      return;
    }
    const meta = getConnectorMeta(form.type);

    if (!isLiveMode) {
      if (editTarget) {
        setConnections((prev) =>
          prev.map((c) =>
            c.id === editTarget.id
              ? {
                  ...c,
                  name: form.name,
                  type: form.type,
                  role: form.role,
                  host: form.host,
                  port: meta.isFileOrEmbedded ? 0 : Number(form.port),
                  authType: form.authType,
                  username: form.username,
                  hasSecret: form.clearPassword ? false : c.hasSecret || Boolean(form.password),
                  sslEnabled: form.sslEnabled,
                  timeoutSeconds: Number(form.timeoutSeconds),
                  poolSize: Number(form.poolSize),
                  environment: form.environment,
                  owner: form.owner,
                  description: form.description,
                  updatedBy: 'preview-user',
                  updatedAt: new Date().toISOString(),
                }
              : c,
          ),
        );
        notify(`Updated connection ${editTarget.code} (preview state; pipeline ID preserved).`, 'success');
      } else {
        const nextId = Math.max(0, ...connections.map((c) => c.id)) + 1;
        const previewCode = `CONN-${Math.random().toString(16).slice(2, 10).toUpperCase()}`;
        setConnections((prev) => [
          {
            id: nextId,
            tenantId: form.tenantId,
            tenantName: tenants.find((x) => x.id === form.tenantId)?.name,
            code: previewCode,
            name: form.name,
            type: form.type,
            role: form.role,
            host: form.host,
            port: meta.isFileOrEmbedded ? 0 : Number(form.port),
            databaseName: '',
            defaultSchema: '',
            description: form.description,
            extraParams: {},
            authType: form.authType,
            username: form.username,
            hasSecret: Boolean(form.password),
            secretRefKey: form.password ? `vault://preview/${previewCode.toLowerCase()}` : null,
            sslEnabled: form.sslEnabled,
            timeoutSeconds: Number(form.timeoutSeconds),
            poolSize: Number(form.poolSize),
            environment: form.environment,
            owner: form.owner,
            updatedBy: 'preview-user',
            dependentPipelineCount: 0,
            status: 'untested',
            lastTestedAt: null,
            lastTestMessage: null,
            latencyMs: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          ...prev,
        ]);
        notify(`Registered ${previewCode} (preview mode). Database and schema are selected per pipeline node.`, 'success');
      }
      setCreateOpen(false);
      setEditTarget(null);
      setViewTarget(null);
      return;
    }

    try {
      if (editTarget) {
        const payload: Record<string, unknown> = {
          name: form.name,
          type: form.type,
          role: form.role,
          host: form.host,
          port: meta.isFileOrEmbedded ? 0 : Number(form.port),
          authType: form.authType,
          username: form.username,
          sslEnabled: form.sslEnabled,
          timeoutSeconds: Number(form.timeoutSeconds),
          poolSize: Number(form.poolSize),
          environment: form.environment,
          owner: form.owner,
          description: form.description,
          clearPassword: form.clearPassword,
        };
        if (form.password.trim()) payload.password = form.password;
        await apiRequest(`/connections/${editTarget.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify(`Updated connection ${editTarget.code}. Pipeline references preserved.`, 'success');
      } else {
        const res = await apiRequest<{ connection: ConnectionDTO }>('/connections', {
          method: 'POST',
          body: JSON.stringify({
            tenantId: Number(form.tenantId),
            name: form.name,
            type: form.type,
            role: form.role,
            host: form.host,
            port: meta.isFileOrEmbedded ? 0 : Number(form.port),
            databaseName: '',
            defaultSchema: '',
            authType: form.authType,
            username: form.username,
            password: form.password || undefined,
            sslEnabled: form.sslEnabled,
            timeoutSeconds: Number(form.timeoutSeconds),
            poolSize: Number(form.poolSize),
            environment: form.environment,
            owner: form.owner,
          }),
        });
        notify(
          res.connection.hasSecret
            ? `Connection ${res.connection.code} registered with encrypted secret reference.`
            : `Connection ${res.connection.code} registered (no password stored).`,
          'success',
        );
      }
      setCreateOpen(false);
      setEditTarget(null);
      setViewTarget(null);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save connection.', 'error');
    }
  };

  const handleTest = async (conn: ConnectionDTO) => {
    if (!isLiveMode) {
      notify('Sign in with Google to run a live server-side connectivity probe.', 'warning');
      return;
    }
    setTestingId(conn.id);
    try {
      const res = await apiRequest<{ result: { status: string; message: string } }>(
        `/connections/${conn.id}/test`,
        { method: 'POST' },
      );
      notify(`${conn.code}: ${res.result.message}`, res.result.status === 'healthy' ? 'success' : 'warning');
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Probe failed.', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    if (!isLiveMode) {
      setConnections((prev) => prev.filter((c) => c.id !== deleteTarget.id));
      notify(`Deleted connection ${deleteTarget.code} (preview state).`, 'info');
      setDeleteTarget(null);
      setDeleteDeps([]);
      return;
    }
    try {
      await apiRequest(`/connections/${deleteTarget.id}?force=true`, { method: 'DELETE' });
      notify(`Deleted connection ${deleteTarget.code}.`, 'info');
      setDeleteTarget(null);
      setDeleteDeps([]);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete connection.', 'error');
    }
  };

  const meta = getConnectorMeta(form.type);

  const renderConnectionFields = (editing: boolean) => (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {!editing && (
        <Field label="Tenant" htmlFor="conn-tenant">
          <select
            id="conn-tenant"
            className={inputClass}
            value={form.tenantId}
            onChange={(e) => setForm({ ...form, tenantId: Number(e.target.value) })}
          >
            {tenants.map((ten) => (
              <option key={ten.id} value={ten.id}>
                {ten.name} ({ten.code})
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Connection Type" htmlFor="conn-type">
        <select
          id="conn-type"
          className={inputClass}
          value={form.type}
          onChange={(e) => {
            const nextType = e.target.value as ConnectionType;
            const found = getConnectorMeta(nextType);
            setForm({
              ...form,
              type: nextType,
              port: found.port,
              sslEnabled: nextType === 'clickhouse' ? found.port === 8443 : form.sslEnabled,
              authType: found.isFileOrEmbedded ? 'none' : form.authType === 'none' ? 'read_only' : form.authType,
            });
          }}
        >
          {CONNECTOR_TYPES.map((ct) => (
            <option key={ct.value} value={ct.value}>
              {ct.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Connection Name" htmlFor="conn-name">
        <input
          id="conn-name"
          required
          className={inputClass}
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="ERP SQL Server Primary"
        />
      </Field>
      <Field label="Role" htmlFor="conn-role">
        <select
          id="conn-role"
          className={inputClass}
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value as ConnectionFormState['role'] })}
        >
          <option value="source">Source</option>
          <option value="destination">Destination</option>
          <option value="both">Source &amp; Destination</option>
        </select>
      </Field>
      <Field label="Environment" htmlFor="conn-env">
        <select
          id="conn-env"
          className={inputClass}
          value={form.environment}
          onChange={(e) =>
            setForm({ ...form, environment: e.target.value as ConnectionFormState['environment'] })
          }
        >
          <option value="production">Production</option>
          <option value="staging">Staging</option>
          <option value="test">Test</option>
          <option value="development">Development</option>
        </select>
      </Field>

      <Field label={meta.endpointLabel ?? 'Host'} htmlFor="conn-host">
        <input
          id="conn-host"
          required={!meta.isFileOrEmbedded}
          className={inputClass}
          dir="ltr"
          value={form.host}
          onChange={(e) => setForm({ ...form, host: e.target.value })}
          placeholder={meta.endpointPlaceholder}
        />
      </Field>

      {!meta.isFileOrEmbedded && (
        <Field label="Port" htmlFor="conn-port">
          <input
            id="conn-port"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            required
            className={inputClass}
            value={form.port || ''}
            onChange={(e) => {
              const digits = e.target.value.replace(/[^\d]/g, '');
              setForm({ ...form, port: digits === '' ? 0 : Number(digits) });
            }}
          />
        </Field>
      )}

      {meta.supportsAuth && (
        <>
          <Field label="Authentication Mode" htmlFor="conn-auth">
            <select
              id="conn-auth"
              className={inputClass}
              value={form.authType}
              onChange={(e) =>
                setForm({ ...form, authType: e.target.value as ConnectionFormState['authType'] })
              }
            >
              <option value="read_only">Read-Only Credentials</option>
              <option value="sql_auth">SQL / Basic Auth</option>
              <option value="api_key">API Key / Token</option>
              <option value="oauth2">OAuth 2.0</option>
              <option value="iam">IAM Role / Service Account</option>
            </select>
          </Field>
          <Field label="Username" htmlFor="conn-user">
            <input
              id="conn-user"
              className={inputClass}
              dir="ltr"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              placeholder="etl_reader"
            />
          </Field>
          <Field
            label={editing ? 'Replace Password / Token' : 'Password / Token'}
            htmlFor="conn-pass"
            hint={
              editTarget?.hasSecret
                ? 'Leave blank to keep the existing encrypted secret unchanged.'
                : 'Encrypted server-side with AES-256-GCM; never exposed.'
            }
          >
            <input
              id="conn-pass"
              type="password"
              autoComplete="new-password"
              className={inputClass}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value, clearPassword: false })}
              placeholder={editTarget?.hasSecret ? '•••••••• (unchanged)' : ''}
            />
          </Field>
        </>
      )}

      {meta.supportsSsl && (
        <div className="flex items-center gap-2 pt-6">
          <input
            id="conn-ssl"
            type="checkbox"
            checked={form.sslEnabled}
            onChange={(e) => setForm({ ...form, sslEnabled: e.target.checked })}
            className="rounded border-slate-300 text-violet-700 focus:ring-violet-600"
          />
          <label htmlFor="conn-ssl" className="text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            Require TLS / SSL Encryption
          </label>
        </div>
      )}
    </div>
  );

  const renderActions = (conn: ConnectionDTO) => (
    <>
      {canWrite && (
        <ActionIconButton label={`Edit ${conn.name}`} onClick={() => openEdit(conn)}>
          <Pencil className="w-3.5 h-3.5" strokeWidth={1.65} />
        </ActionIconButton>
      )}
      {canDelete && (
        <ActionIconButton tone="danger" label={`Remove ${conn.name}`} onClick={() => void requestDelete(conn)}>
          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.65} />
        </ActionIconButton>
      )}
    </>
  );

  const draftTestButton = canTest && (
    <Button type="button" variant="secondary" disabled={draftTesting} onClick={() => void handleTestDraft()}>
      <PlugZap className="w-3.5 h-3.5" />
      {draftTesting ? 'Testing...' : 'Test Connection'}
    </Button>
  );

  const renderConnectionFormFooter = (editing: boolean) => (
    <>
      {draftTestResult && (
        <div
          className={`rounded-lg border px-3 py-2 text-xs ${
            draftTestResult.status === 'healthy'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
              : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
          }`}
        >
          {draftTestResult.message}
        </div>
      )}

      {!editing && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line-subtle">
          {draftTestButton}
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setCreateOpen(false);
              }}
            >
              {t.common.cancel}
            </Button>
            <Button variant="primary" type="submit">
              Save Connection
            </Button>
          </div>
        </div>
      )}
    </>
  );

  return (
    <div className="space-y-5">
      <SectionHero
        eyebrow="DATA INTEGRATIONS"
        title="Connections"
        description="Registered database engines, cloud object storage, and API endpoints with encrypted secret references."
        countLabel={visibleCountLabel([{ count: connections.length, singular: 'connection' }])}
        icon={Database}
      />

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            searchValue={localSearch}
            onSearchChange={(value) => {
              setLocalSearch(value);
              setPage(1);
            }}
            searchPlaceholder="Search connections by ID, name, tenant, or code..."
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
                  onSelect={tagState.setSelectedTagId}
                />
              ) : undefined
            }
            actions={
              <>
                {canWrite && <AddActionButton icon={Database} label="New Connection" onClick={openCreate} />}
                <RefreshIconButton
                  label="Refresh connections"
                  onClick={() => void load()}
                  spinning={loading}
                  disabled={loading}
                />
              </>
            }
          />
        }
        footer={
          !loading && connections.length > 0 ? (
            <TablePagination
              page={safePage}
              pageSize={pageSize}
              totalItems={filtered.length}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
              exportLabel="Export displayed connections"
              onExport={() =>
                downloadTableCsv(
                  'connections',
                  ['ID', 'Code', 'Tenant', 'Connection', 'Role', 'Endpoint', 'Status', 'Created'],
                  pageRows.map((conn) => [
                    conn.id,
                    conn.code,
                    conn.tenantName ?? `Tenant #${conn.tenantId}`,
                    conn.name,
                    conn.role,
                    getConnectorMeta(conn.type).isFileOrEmbedded ? conn.host || ':memory:' : `${conn.host}:${conn.port}`,
                    conn.status,
                    conn.createdAt,
                  ]),
                )
              }
            />
          ) : undefined
        }
      >
        {loading && connections.length === 0 ? (
          <div className="p-5 space-y-3" aria-label="Loading connections">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-4 p-3 rounded-2xl border border-slate-100 dark:border-[#1D2230]"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Skeleton className="w-8 h-8 rounded-xl shrink-0" />
                  <div className="space-y-2 flex-1 max-w-xs">
                    <Skeleton className="h-3.5 w-40" />
                    <Skeleton className="h-3 w-28" />
                  </div>
                </div>
                <Skeleton className="h-6 w-20 rounded-full" />
                <div className="flex items-center gap-1.5">
                  <Skeleton className="w-8 h-8 rounded-full" />
                  <Skeleton className="w-8 h-8 rounded-full" />
                  <Skeleton className="w-8 h-8 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        ) : connections.length === 0 ? (
          <EmptyState
            title="No connections yet"
            description="Register a SQL Server, PostgreSQL, MySQL, ClickHouse, DuckDB, or file-storage endpoint. Credentials are encrypted before storage and never exposed."
            icon={Database}
            action={canWrite &&
              <AddActionButton icon={Database} label="New Connection" onClick={openCreate} />
            }
          />
        ) : filtered.length === 0 ? (
          viewMode === 'grid' ? (
            <p className="px-5 py-10 text-center text-xs text-ink-muted">
              No connections match the current search or filters.
            </p>
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell className="w-[76px]" sortDir={sortKey === 'id' ? sortDir : null} onSort={() => toggleSort('id')}>ID</TableHeaderCell>
                  <TableHeaderCell sortDir={sortKey === 'code' ? sortDir : null} onSort={() => toggleSort('code')}>Code</TableHeaderCell>
                  <TableHeaderCell sortDir={sortKey === 'tenant' ? sortDir : null} onSort={() => toggleSort('tenant')}>Tenant</TableHeaderCell>
                  <TableHeaderCell sortDir={sortKey === 'name' ? sortDir : null} onSort={() => toggleSort('name')}>Connection</TableHeaderCell>
                  <TableHeaderCell sortDir={sortKey === 'role' ? sortDir : null} onSort={() => toggleSort('role')}>Role</TableHeaderCell>
                  <TableHeaderCell sortDir={sortKey === 'endpoint' ? sortDir : null} onSort={() => toggleSort('endpoint')}>Endpoint</TableHeaderCell>
                  <TableHeaderCell sortDir={sortKey === 'status' ? sortDir : null} onSort={() => toggleSort('status')}>Status</TableHeaderCell>
                  <TableHeaderCell sortDir={sortKey === 'created' ? sortDir : null} onSort={() => toggleSort('created')}>Created</TableHeaderCell>
                  {(canWrite || canDelete) && <TableHeaderCell align="end">Actions</TableHeaderCell>}
                </tr>
              </TableHead>
              <TableBody>
                <TableState colSpan={canWrite || canDelete ? 9 : 8}>
                  No connections match the current search or filters.
                </TableState>
              </TableBody>
            </Table>
          )
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 p-4">
            {pageRows.map((conn) => {
              const isFile = getConnectorMeta(conn.type).isFileOrEmbedded;
              const isTesting = testingId === conn.id;
              return (
                <div
                  key={conn.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => openView(conn)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openView(conn);
                    }
                  }}
                  className="rounded-2xl border border-slate-200/80 dark:border-[#1D2230] bg-white dark:bg-[#090B11]/60 p-4 space-y-3 hover:border-violet-300 dark:hover:border-violet-500/45 transition-all hover:shadow-[0_10px_24px_-12px_rgba(124,58,237,0.18)] flex flex-col justify-between cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1.5">
                      <ConnectionTag type={conn.type} name={conn.name} maxWidthClass="max-w-full" />
                      <p className="text-[11px] font-mono text-ink-muted truncate">{conn.code}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <StatusLabel status={conn.status} />
                      {canTest && (
                        <button
                          type="button"
                          disabled={isTesting}
                          title={isTesting ? 'Testing connection…' : 'Test connection'}
                          aria-label={isTesting ? `Testing ${conn.name}` : `Test connection ${conn.name}`}
                          onClick={() => void handleTest(conn)}
                          className="w-7 h-7 rounded-full inline-flex items-center justify-center border border-line bg-surface-subtle text-ink-secondary hover:text-accent-ink hover:border-[var(--gradian-primary-border)] hover:bg-accent-soft transition-colors disabled:opacity-60 cursor-pointer"
                        >
                          {isTesting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-ink" />
                          ) : (
                            <PlugZap className="w-3.5 h-3.5" strokeWidth={1.75} />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <TenantTag name={conn.tenantName} tenantId={conn.tenantId} />
                    <ConnectionRoleTag role={conn.role} />
                  </div>

                  <p className="font-mono text-xs text-ink-secondary truncate border-t border-slate-100 dark:border-[#1D2230] pt-2.5" dir="ltr">
                    {isFile ? conn.host || ':memory:' : `${conn.host}:${conn.port}`}
                  </p>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-[#1D2230]">
                    <span className="text-[11px] font-mono tabular-nums text-ink-muted truncate">
                      {formatDateTime(conn.createdAt)}
                    </span>
                    <div className="inline-flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {renderActions(conn)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell
                  className="w-[72px]"
                  sortDir={sortKey === 'id' ? sortDir : null}
                  onSort={() => toggleSort('id')}
                >
                  ID
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'code' ? sortDir : null} onSort={() => toggleSort('code')}>
                  Code
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'tenant' ? sortDir : null} onSort={() => toggleSort('tenant')}>
                  Tenant
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'name' ? sortDir : null} onSort={() => toggleSort('name')}>
                  Connection
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'role' ? sortDir : null} onSort={() => toggleSort('role')}>
                  Role
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'endpoint' ? sortDir : null} onSort={() => toggleSort('endpoint')}>
                  Endpoint
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'status' ? sortDir : null} onSort={() => toggleSort('status')}>
                  Status
                </TableHeaderCell>
                <TableHeaderCell sortDir={sortKey === 'created' ? sortDir : null} onSort={() => toggleSort('created')}>
                  Created
                </TableHeaderCell>
                {(canWrite || canDelete) && <TableHeaderCell align="end">Actions</TableHeaderCell>}
              </tr>
            </TableHead>
            <TableBody>
              {pageRows.map((conn) => {
                const isFile = getConnectorMeta(conn.type).isFileOrEmbedded;
                const endpointText = isFile ? conn.host || ':memory:' : `${conn.host}:${conn.port}`;
                const isTesting = testingId === conn.id;
                return (
                  <TableRow
                    key={conn.id}
                    interactive
                    selected={viewTarget?.id === conn.id}
                    onClick={() => openView(conn)}
                  >
                    <TableIdCell id={conn.id} />
                    <TableCell mono className="whitespace-nowrap">
                      {conn.code}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <TenantTag name={conn.tenantName} tenantId={conn.tenantId} />
                    </TableCell>
                    <TableCell>
                      <div className="min-w-0 space-y-0.5">
                        <ConnectionTag type={conn.type} name={conn.name} />
                        {conn.description && (
                          <p
                            className="text-[length:var(--gradian-fs-badge)] text-ink-subtle truncate max-w-[240px]"
                            title={conn.description}
                          >
                            {conn.description}
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <ConnectionRoleTag role={conn.role} />
                    </TableCell>
                    <TableCell>
                      <p
                        className="font-mono text-[length:var(--gradian-fs-meta)] text-ink-secondary truncate max-w-[200px]"
                        dir="ltr"
                        title={endpointText}
                      >
                        {endpointText}
                      </p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <StatusLabel status={isTesting ? 'running' : conn.status} />
                        {canTest && (
                          <button
                            type="button"
                            disabled={isTesting}
                            title={
                              isTesting
                                ? 'Testing connection…'
                                : conn.lastTestMessage
                                  ? `Test connection · Last: ${conn.lastTestMessage}`
                                  : 'Test connection'
                            }
                            aria-label={isTesting ? `Testing ${conn.name}` : `Test connection ${conn.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleTest(conn);
                            }}
                            className={`w-6 h-6 rounded-full inline-flex items-center justify-center border transition-colors shrink-0 cursor-pointer disabled:cursor-wait ${
                              conn.status === 'healthy'
                                ? 'border-emerald-200 dark:border-emerald-800/70 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                                : conn.status === 'error'
                                  ? 'border-rose-200 dark:border-rose-800/70 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                                  : 'border-line text-ink-secondary hover:text-accent-ink hover:border-[var(--gradian-primary-border)] hover:bg-accent-soft'
                            }`}
                          >
                            {isTesting ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <PlugZap className="w-3 h-3" strokeWidth={1.85} />
                            )}
                          </button>
                        )}
                      </div>
                      {conn.latencyMs != null && (
                        <p className="text-[10.5px] font-mono tabular-nums text-ink-subtle mt-0.5">
                          {conn.latencyMs}ms
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span
                        className="font-mono tabular-nums text-[length:var(--gradian-fs-badge)] text-ink-muted"
                        title={formatDateTime(conn.createdAt)}
                      >
                        {formatDateTime(conn.createdAt)}
                      </span>
                    </TableCell>
                    {(canWrite || canDelete) && (
                      <TableCell align="end">
                        <div className="inline-flex items-center justify-end gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          {renderActions(conn)}
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </TableContainer>

      <Dialog
        open={Boolean(viewTarget)}
        title={viewTarget ? viewTarget.name : ''}
        description={viewTarget ? `Connection ID: #${viewTarget.id} · Code: ${viewTarget.code}` : ''}
        onClose={cancelEdit}
        maxWidthClass="max-w-2xl"
        footer={
          viewTarget && editTarget && canWrite ? (
            <div className="flex w-full items-center justify-between gap-2">
              {draftTestButton}
              <EditSessionActions saving={false} onCancel={cancelEdit} form="connection-edit-form" />
            </div>
          ) : viewTarget ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={cancelEdit}>
                Close
              </Button>
              {canTest && (
                <Button
                  variant="secondary"
                  disabled={testingId === viewTarget.id}
                  onClick={() => void handleTest(viewTarget)}
                >
                  {testingId === viewTarget.id ? 'Testing...' : 'Test Connection'}
                </Button>
              )}
              {canWrite && (
                <Button variant="secondary" onClick={() => openEdit(viewTarget)}>
                  Edit Connection
                </Button>
              )}
            </div>
          ) : null
        }
      >
        {viewTarget && editTarget && canWrite ? (
          <form id="connection-edit-form" onSubmit={handleSave} className="space-y-4">
            {renderConnectionFields(true)}
            {draftTestResult && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs ${
                  draftTestResult.status === 'healthy'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                }`}
              >
                {draftTestResult.message}
              </div>
            )}
          </form>
        ) : viewTarget ? (
          <div className="space-y-4">
            {viewTarget.description ? (
              <p className="text-xs text-slate-600 dark:text-slate-300 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3">
                {viewTarget.description}
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500 mb-1.5">Tenant</p>
                <TenantTag name={viewTarget.tenantName} tenantId={viewTarget.tenantId} />
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500 mb-1.5">Connection</p>
                <ConnectionTag type={viewTarget.type} name={viewTarget.name} />
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500 mb-1.5">Role</p>
                <ConnectionRoleTag role={viewTarget.role} />
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500 mb-1.5">Status</p>
                <StatusLabel status={viewTarget.status} />
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Endpoint</p>
                <p className="mt-1 font-mono text-slate-900 dark:text-slate-100" dir="ltr">
                  {getConnectorMeta(viewTarget.type).isFileOrEmbedded
                    ? viewTarget.host || ':memory:'
                    : `${viewTarget.host}:${viewTarget.port}`}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Environment / Owner</p>
                <p className="mt-1 font-medium capitalize text-slate-900 dark:text-slate-100">
                  {viewTarget.environment} · {viewTarget.owner}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Authentication</p>
                <p className="mt-1 font-medium text-slate-900 dark:text-slate-100">
                  {viewTarget.authType} · {viewTarget.username || '—'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">TLS / Timeout / Pool</p>
                <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                  {viewTarget.sslEnabled ? 'TLS on' : 'TLS off'} · {viewTarget.timeoutSeconds}s · {viewTarget.poolSize}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Secret Reference</p>
                <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                  {maskSecretReference(viewTarget.secretRefKey)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <p className="text-slate-500">Linked Pipelines</p>
                <div className="mt-1">
                  <CountBadge
                    icon={GitBranch}
                    count={viewTarget.dependentPipelineCount ?? 0}
                    tone="violet"
                    label="Pipelines"
                  />
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 col-span-2">
                <p className="text-slate-500">Last Test</p>
                <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                  {viewTarget.lastTestedAt ? formatDateTime(viewTarget.lastTestedAt) : 'Not tested'}
                  {viewTarget.lastTestMessage ? ` · ${viewTarget.lastTestMessage}` : ''}
                </p>
              </div>
            </div>
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={canWrite && createOpen}
        title="Register Database Connection"
        description="Configure the connection endpoint and credentials only. Select databases, schemas, and tables inside pipeline nodes."
        onClose={() => {
          setCreateOpen(false);
        }}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {renderConnectionFields(false)}
          {renderConnectionFormFooter(false)}
        </form>
      </Dialog>

      <Dialog
        open={canDelete && Boolean(deleteTarget)}
        title="Delete Connection"
        description={`Remove "${deleteTarget?.name}" (${deleteTarget?.code})?`}
        onClose={() => {
          setDeleteTarget(null);
          setDeleteDeps([]);
        }}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          {deleteDeps.length > 0 && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
              <p className="font-semibold inline-flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {deleteDeps.length} dependent pipeline{deleteDeps.length === 1 ? '' : 's'} reference this connection
              </p>
              <ul className="list-disc ps-5 space-y-0.5">
                {deleteDeps.map((dep) => (
                  <li key={dep.id}>
                    {dep.name} <span className="font-mono text-[11px]">({dep.code} · {dep.role})</span>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] opacity-90">
                Deleting this connection will unset its link on those pipelines without deleting the pipelines.
              </p>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setDeleteTarget(null);
                setDeleteDeps([]);
              }}
            >
              {t.common.cancel}
            </Button>
            <Button variant="danger" onClick={() => void handleDelete()}>
              {deleteDeps.length > 0 ? 'Confirm Delete & Detach' : t.common.delete}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
