import { useEffect, useState } from 'react';
import { Pencil, Plus, PlugZap, Trash2, AlertTriangle, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_CONNECTIONS, DEMO_PIPELINES, DEMO_TENANTS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime, maskSecretReference } from '../../shared/lib/format';
import type { ConnectionDTO, ConnectionType, TenantDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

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
  { value: 'clickhouse', label: 'ClickHouse', port: 8443, supportsSsl: true, supportsAuth: true, supportsPool: true, endpointLabel: 'Host / Endpoint', endpointPlaceholder: 'ch.analytics.example.com' },
  { value: 'oracle', label: 'Oracle', port: 1521, supportsSsl: true, supportsAuth: true, supportsPool: true, endpointLabel: 'Host / Listener', endpointPlaceholder: 'ora.corp.example.com' },
  { value: 'duckdb', label: 'DuckDB (Embedded / File)', port: 0, isFileOrEmbedded: true, endpointLabel: 'Database File Path (or :memory:)', endpointPlaceholder: '/data/duckdb/analytics.duckdb' },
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
  code: string;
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
  extraParamsText: string;
}

const emptyForm: ConnectionFormState = {
  tenantId: 1,
  code: '',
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
  extraParamsText: '',
};

function parseExtraParams(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function serializeExtraParams(params?: Record<string, string>): string {
  if (!params) return '';
  return Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}

export function ConnectionsPage() {
  const { isLiveMode, globalSearch, notify, t } = useApp();
  const [connections, setConnections] = useState<ConnectionDTO[]>([]);
  const [tenants, setTenants] = useState<TenantDTO[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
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
      setTenants(DEMO_TENANTS);
      return;
    }
    try {
      const [cRes, tRes] = await Promise.all([
        apiRequest<{ connections: ConnectionDTO[] }>('/connections'),
        apiRequest<{ tenants: TenantDTO[] }>('/tenants'),
      ]);
      setConnections(cRes.connections);
      setTenants(tRes.tenants);
      if (tRes.tenants[0]) {
        setForm((prev) => ({ ...prev, tenantId: prev.tenantId || tRes.tenants[0].id }));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load connections.', 'error');
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode]);

  const filtered = connections.filter((c) => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.code.toLowerCase().includes(q) ||
      c.type.toLowerCase().includes(q) ||
      c.host.toLowerCase().includes(q) ||
      (c.description ?? '').toLowerCase().includes(q)
    );
  });

  const openCreate = () => {
    setEditTarget(null);
    setDraftTestResult(null);
    setForm({ ...emptyForm, tenantId: tenants[0]?.id ?? 1 });
    setCreateOpen(true);
  };

  const openEdit = (conn: ConnectionDTO) => {
    setEditTarget(conn);
    setDraftTestResult(null);
    setForm({
      tenantId: conn.tenantId,
      code: conn.code,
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
      extraParamsText: serializeExtraParams(conn.extraParams),
    });
    setCreateOpen(true);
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
    const meta = getConnectorMeta(form.type);
    const extraParams = parseExtraParams(form.extraParamsText);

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
                  extraParams,
                  updatedBy: 'preview-user',
                  updatedAt: new Date().toISOString(),
                }
              : c,
          ),
        );
        notify(`Updated connection ${editTarget.code} (preview state; pipeline ID preserved).`, 'success');
      } else {
        const nextId = Math.max(0, ...connections.map((c) => c.id)) + 1;
        setConnections((prev) => [
          {
            id: nextId,
            tenantId: form.tenantId,
            tenantName: tenants.find((x) => x.id === form.tenantId)?.name,
            code: form.code.toUpperCase(),
            name: form.name,
            type: form.type,
            role: form.role,
            host: form.host,
            port: meta.isFileOrEmbedded ? 0 : Number(form.port),
            databaseName: '',
            defaultSchema: '',
            description: form.description,
            extraParams,
            authType: form.authType,
            username: form.username,
            hasSecret: Boolean(form.password),
            secretRefKey: form.password ? `vault://preview/${form.code.toLowerCase()}` : null,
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
        notify(`Registered ${form.code.toUpperCase()} (preview mode). Database and schema are selected per pipeline node.`, 'success');
      }
      setCreateOpen(false);
      setEditTarget(null);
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
          extraParams,
          clearPassword: form.clearPassword,
        };
        if (form.password.trim()) payload.password = form.password;
        await apiRequest(`/connections/${editTarget.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify(`Updated connection ${editTarget.code}. Pipeline references preserved.`, 'success');
      } else {
        await apiRequest('/connections', {
          method: 'POST',
          body: JSON.stringify({
            tenantId: Number(form.tenantId),
            code: form.code,
            name: form.name,
            type: form.type,
            role: form.role,
            host: form.host,
            port: meta.isFileOrEmbedded ? 0 : Number(form.port),
            databaseName: '',
            defaultSchema: '',
            description: form.description,
            extraParams,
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
        notify(`Connection ${form.code.toUpperCase()} registered with encrypted secret reference.`, 'success');
      }
      setCreateOpen(false);
      setEditTarget(null);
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t.nav.connections}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Register endpoint &amp; authentication only. Database, schema, and table selection happen inside individual pipeline nodes.
          </p>
        </div>
        <Button variant="primary" onClick={openCreate}>
          <Plus className="w-4 h-4" />
          New Connection
        </Button>
      </div>

      <Panel>
        {filtered.length === 0 ? (
          <EmptyState
            title="No connections registered"
            description="Register a SQL Server, PostgreSQL, MySQL, ClickHouse, DuckDB, or file-storage endpoint. Credentials are encrypted before storage and never exposed."
            action={
              <Button variant="primary" onClick={openCreate}>
                Register Connection
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="text-start font-medium px-5 py-3">Connection</th>
                  <th className="text-start font-medium px-3 py-3">Engine / Role</th>
                  <th className="text-start font-medium px-3 py-3">Endpoint</th>
                  <th className="text-start font-medium px-3 py-3">Status &amp; Last Test</th>
                  <th className="text-start font-medium px-3 py-3">Audit</th>
                  <th className="text-end font-medium px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filtered.map((conn) => {
                  const isFile = getConnectorMeta(conn.type).isFileOrEmbedded;
                  return (
                    <tr key={conn.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-slate-900 dark:text-slate-100">{conn.name}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                          {conn.code} · {conn.tenantName ?? `Tenant #${conn.tenantId}`}
                          {(conn.dependentPipelineCount ?? 0) > 0 && (
                            <span className="ms-2 text-violet-700 dark:text-violet-400 font-sans">
                              {conn.dependentPipelineCount} linked pipeline{conn.dependentPipelineCount === 1 ? '' : 's'}
                            </span>
                          )}
                        </p>
                        {conn.description && (
                          <p className="text-xs text-slate-400 mt-0.5 line-clamp-1">{conn.description}</p>
                        )}
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-700 dark:text-slate-300">
                        <span className="uppercase font-medium">{conn.type}</span> · {conn.role}
                        <p className="text-[11px] font-mono text-slate-400 mt-0.5 truncate max-w-[130px]">
                          {maskSecretReference(conn.secretRefKey)}
                        </p>
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-slate-600 dark:text-slate-400 break-all max-w-[200px]" dir="ltr">
                        {isFile ? conn.host || ':memory:' : `${conn.host}:${conn.port}`}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <StatusLabel status={conn.status} />
                        <p className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                          {conn.lastTestedAt ? formatDateTime(conn.lastTestedAt) : 'Not tested'}
                          {conn.latencyMs != null ? ` · ${conn.latencyMs}ms` : ''}
                        </p>
                      </td>
                      <td className="px-2 py-3 text-[11px] text-slate-500 dark:text-slate-400 max-w-[140px]">
                        <p className="truncate"><span className="text-slate-400">New:</span> <span className="font-mono">{formatDateTime(conn.createdAt)}</span></p>
                        <p className="truncate"><span className="text-slate-400">Mod:</span> <span className="font-mono">{formatDateTime(conn.updatedAt)}</span></p>
                        {conn.updatedBy && <p className="text-slate-400 truncate">by {conn.updatedBy}</p>}
                      </td>
                      <td className="px-5 py-3.5 text-end">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Edit ${conn.name}`}
                            title="Edit connection"
                            onClick={() => openEdit(conn)}
                            className="p-2 rounded-lg text-slate-500 hover:text-violet-700 hover:bg-violet-50 dark:text-slate-400 dark:hover:text-violet-300 dark:hover:bg-violet-950/40 cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={testingId === conn.id}
                            onClick={() => handleTest(conn)}
                          >
                            <PlugZap className="w-3.5 h-3.5" />
                            {testingId === conn.id ? 'Testing...' : 'Test'}
                          </Button>
                          <button
                            type="button"
                            aria-label={`Delete ${conn.name}`}
                            title="Delete connection"
                            onClick={() => void requestDelete(conn)}
                            className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Dialog
        open={createOpen}
        title={editTarget ? `Edit Connection — ${editTarget.code}` : 'Register Database Connection'}
        description={
          editTarget
            ? 'Updates keep the same connection ID so all linked pipelines stay intact. Stored passwords are never displayed.'
            : 'Configure the connection endpoint and credentials only. Select databases, schemas, and tables inside pipeline nodes.'
        }
        onClose={() => {
          setCreateOpen(false);
          setEditTarget(null);
        }}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {!editTarget && (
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
            {!editTarget && (
              <Field label="Connection Code" htmlFor="conn-code">
                <input
                  id="conn-code"
                  required
                  className={inputClass}
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                  placeholder="SQL_ERP_READONLY"
                />
              </Field>
            )}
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
                  type="number"
                  required
                  className={inputClass}
                  value={form.port}
                  onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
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
                  label={editTarget ? 'Replace Password / Token' : 'Password / Token'}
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

            <Field label="Description" htmlFor="conn-desc">
              <input
                id="conn-desc"
                className={inputClass}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Primary read-only ERP replica for daily batch loads"
              />
            </Field>

            <Field label="Additional Parameters (key=value per line)" htmlFor="conn-extra">
              <textarea
                id="conn-extra"
                rows={2}
                dir="ltr"
                className={`${inputClass} font-mono text-xs`}
                value={form.extraParamsText}
                onChange={(e) => setForm({ ...form, extraParamsText: e.target.value })}
                placeholder={'TrustServerCertificate=no\nApplicationIntent=ReadOnly'}
              />
            </Field>
          </div>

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

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <Button type="button" variant="secondary" disabled={draftTesting} onClick={() => void handleTestDraft()}>
              <PlugZap className="w-3.5 h-3.5" />
              {draftTesting ? 'Testing...' : 'Test Connection'}
            </Button>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setCreateOpen(false);
                  setEditTarget(null);
                }}
              >
                {t.common.cancel}
              </Button>
              <Button variant="primary" type="submit">
                {editTarget ? 'Save Changes' : 'Save Connection'}
              </Button>
            </div>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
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
