import { useEffect, useState } from 'react';
import { Plus, PlugZap, Trash2 } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_CONNECTIONS, DEMO_TENANTS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { maskSecretReference } from '../../shared/lib/format';
import type { ConnectionDTO, TenantDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

const CONNECTOR_TYPES = [
  { value: 'sqlserver', label: 'SQL Server (Primary Source)', port: 1433, schema: 'dbo' },
  { value: 'clickhouse', label: 'ClickHouse (Primary DW)', port: 8443, schema: 'default' },
  { value: 'postgresql', label: 'PostgreSQL', port: 5432, schema: 'public' },
  { value: 'mysql', label: 'MySQL', port: 3306, schema: 'public' },
  { value: 'oracle', label: 'Oracle', port: 1521, schema: 'SYSTEM' },
  { value: 'mariadb', label: 'MariaDB', port: 3306, schema: 'public' },
  { value: 'rest_api', label: 'REST API', port: 443, schema: 'v1' },
  { value: 's3', label: 'S3-Compatible Storage', port: 443, schema: 'parquet' },
  { value: 'parquet', label: 'Parquet Dataset', port: 443, schema: 'landing' },
  { value: 'csv', label: 'CSV File Source', port: 443, schema: 'files' },
  { value: 'json', label: 'JSON File Source', port: 443, schema: 'files' },
  { value: 'excel', label: 'Excel Workbook', port: 443, schema: 'files' },
];

export function ConnectionsPage() {
  const { isLiveMode, globalSearch, notify, t } = useApp();
  const [connections, setConnections] = useState<ConnectionDTO[]>([]);
  const [tenants, setTenants] = useState<TenantDTO[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ConnectionDTO | null>(null);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [form, setForm] = useState({
    tenantId: 1,
    code: '',
    name: '',
    type: 'sqlserver',
    role: 'source',
    host: '',
    port: 1433,
    databaseName: '',
    defaultSchema: 'dbo',
    authType: 'read_only',
    username: '',
    password: '',
    sslEnabled: true,
    timeoutSeconds: 30,
    poolSize: 5,
    environment: 'production',
    owner: 'Data Engineering',
  });

  const load = async () => {
    if (!isLiveMode) {
      setConnections(DEMO_CONNECTIONS);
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
      c.host.toLowerCase().includes(q)
    );
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLiveMode) {
      notify('Sign in with Google to register encrypted connections in PostgreSQL.', 'warning');
      return;
    }
    try {
      await apiRequest('/connections', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          tenantId: Number(form.tenantId),
          port: Number(form.port),
          timeoutSeconds: Number(form.timeoutSeconds),
          poolSize: Number(form.poolSize),
        }),
      });
      notify(`Connection ${form.code.toUpperCase()} saved with encrypted secret reference.`, 'success');
      setCreateOpen(false);
      setForm({ ...form, code: '', name: '', host: '', databaseName: '', username: '', password: '' });
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save connection.', 'error');
    }
  };

  const handleTest = async (conn: ConnectionDTO) => {
    if (!isLiveMode) {
      notify('Sign in with Google to run an actual server-side TCP reachability probe.', 'warning');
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
    if (!deleteTarget || !isLiveMode) {
      setDeleteTarget(null);
      return;
    }
    try {
      await apiRequest(`/connections/${deleteTarget.id}`, { method: 'DELETE' });
      notify(`Deleted connection ${deleteTarget.code}.`, 'info');
      setDeleteTarget(null);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete connection.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t.nav.connections}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            SQL Server sources, ClickHouse destinations, and encrypted credential references (AES-256-GCM).
          </p>
        </div>
        <Button variant="primary" onClick={() => setCreateOpen(true)}>
          <Plus className="w-4 h-4" />
          New Connection
        </Button>
      </div>

      <Panel>
        {filtered.length === 0 ? (
          <EmptyState
            title="No connections registered"
            description="Register your first SQL Server source or ClickHouse destination. Credentials are encrypted before storage and never returned to the browser."
            action={
              <Button variant="primary" onClick={() => setCreateOpen(true)}>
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
                  <th className="text-start font-medium px-3 py-3">Secret Vault Ref</th>
                  <th className="text-start font-medium px-3 py-3">Status</th>
                  <th className="text-end font-medium px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filtered.map((conn) => (
                  <tr key={conn.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{conn.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                        {conn.code} · {conn.tenantName ?? `Tenant #${conn.tenantId}`}
                      </p>
                    </td>
                    <td className="px-3 py-3.5 text-xs text-slate-700 dark:text-slate-300">
                      <span className="uppercase font-medium">{conn.type}</span> · {conn.role}
                    </td>
                    <td className="px-3 py-3.5 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {conn.host}:{conn.port}/{conn.databaseName}
                    </td>
                    <td className="px-3 py-3.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                      {maskSecretReference(conn.secretRefKey)}
                    </td>
                    <td className="px-3 py-3.5">
                      <StatusLabel status={conn.status} />
                      {conn.latencyMs != null && (
                        <p className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                          {conn.latencyMs}ms
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-end">
                      <div className="inline-flex items-center gap-1">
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
                          onClick={() => setDeleteTarget(conn)}
                          className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Dialog
        open={createOpen}
        title="Register Database Connection"
        description="Passwords are encrypted server-side with AES-256-GCM and stored as secret references."
        onClose={() => setCreateOpen(false)}
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
            <Field label="Connector Type" htmlFor="conn-type">
              <select
                id="conn-type"
                className={inputClass}
                value={form.type}
                onChange={(e) => {
                  const found = CONNECTOR_TYPES.find((x) => x.value === e.target.value);
                  setForm({
                    ...form,
                    type: e.target.value,
                    port: found?.port ?? form.port,
                    defaultSchema: found?.schema ?? form.defaultSchema,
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
            <Field label="Display Name" htmlFor="conn-name">
              <input
                id="conn-name"
                required
                className={inputClass}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="ERP SQL Server Primary"
              />
            </Field>
            <Field label="Host" htmlFor="conn-host">
              <input
                id="conn-host"
                required
                className={inputClass}
                value={form.host}
                onChange={(e) => setForm({ ...form, host: e.target.value })}
                placeholder="db.example.com"
              />
            </Field>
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
            <Field label="Database / Bucket" htmlFor="conn-db">
              <input
                id="conn-db"
                required
                className={inputClass}
                value={form.databaseName}
                onChange={(e) => setForm({ ...form, databaseName: e.target.value })}
                placeholder="ERP_PROD"
              />
            </Field>
            <Field label="Default Schema" htmlFor="conn-schema">
              <input
                id="conn-schema"
                className={inputClass}
                value={form.defaultSchema}
                onChange={(e) => setForm({ ...form, defaultSchema: e.target.value })}
              />
            </Field>
            <Field label="Username" htmlFor="conn-user">
              <input
                id="conn-user"
                className={inputClass}
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                placeholder="etl_reader"
              />
            </Field>
            <Field
              label="Password / Token"
              htmlFor="conn-pass"
              hint="Encrypted before persisting; never exposed via API."
            >
              <input
                id="conn-pass"
                type="password"
                autoComplete="new-password"
                className={inputClass}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="primary" type="submit">
              Save Connection
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        title="Delete Connection"
        description={`Remove "${deleteTarget?.name}" (${deleteTarget?.code})? Linked pipelines will keep their reference metadata unset.`}
        onClose={() => setDeleteTarget(null)}
        maxWidthClass="max-w-md"
      >
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
            {t.common.cancel}
          </Button>
          <Button variant="danger" onClick={handleDelete}>
            {t.common.delete}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
