'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import type { ConnectionDto, TenantDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, Dialog, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { INPUT_CLASS, LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/formStyles';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function ConnectionsView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [connections, setConnections] = useState<ConnectionDto[]>([]);
  const [tenants, setTenants] = useState<TenantDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [tenantId, setTenantId] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState('sqlserver');
  const [role, setRole] = useState('source');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('1433');
  const [databaseName, setDatabaseName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const [cRes, tRes] = await Promise.all([
        apiRequest<{ connections: ConnectionDto[] }>('/connections'),
        apiRequest<{ tenants: TenantDto[] }>('/tenants'),
      ]);
      setConnections(cRes.connections);
      setTenants(tRes.tenants);
      if (!tenantId && tRes.tenants[0]) {
        setTenantId(String(tRes.tenants[0].id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load connections.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiRequest('/connections', {
        method: 'POST',
        body: JSON.stringify({
          tenantId: Number.parseInt(tenantId, 10),
          code,
          name,
          type,
          role,
          host,
          port: Number.parseInt(port, 10),
          databaseName,
          username,
          password: password || undefined,
        }),
      });
      setCode('');
      setName('');
      setHost('');
      setDatabaseName('');
      setUsername('');
      setPassword('');
      setOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register connection.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (conn: ConnectionDto) => {
    setError(null);
    try {
      await apiRequest(`/connections/${conn.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete connection.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Integration"
        title="Data Connections"
        description="Source and destination connectors with server-side AES-256-GCM secret reference storage (requires SECRET_ENCRYPTION_KEY when supplying passwords)."
        actions={
          firebaseUser ? (
            <>
              <Button onClick={() => void load()} disabled={loading}>
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
              <Button variant="primary" onClick={() => setOpen(true)} disabled={tenants.length === 0}>
                <Plus className="h-3.5 w-3.5" />
                Add Connection
              </Button>
            </>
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
          <Panel title={`Registered Connections (${connections.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Code</th>
                    <th className="px-5 py-3 text-start">Name</th>
                    <th className="px-5 py-3 text-start">Type / Role</th>
                    <th className="px-5 py-3 text-start">Endpoint</th>
                    <th className="px-5 py-3 text-start">Database</th>
                    <th className="px-5 py-3 text-start">Status</th>
                    <th className="px-5 py-3 text-end">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {connections.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading connections…' : 'No connections registered yet.'}
                      </td>
                    </tr>
                  ) : (
                    connections.map((c) => (
                      <tr key={c.id}>
                        <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {c.code}
                        </td>
                        <td className="px-5 py-3 text-slate-800 dark:text-slate-200">{c.name}</td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {c.type} · {c.role}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {c.host}:{c.port}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {c.databaseName}
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={c.status} />
                        </td>
                        <td className="px-5 py-3 text-end">
                          <Button size="sm" onClick={() => void handleDelete(c)}>
                            <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                            Delete
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>

          <Dialog
            open={open}
            title="Register Connection"
            description="Credentials are never returned to the browser. Supplying a password requires SECRET_ENCRYPTION_KEY on the server."
            onClose={() => setOpen(false)}
          >
            <form className="space-y-4" onSubmit={(e) => void handleCreate(e)}>
              <div>
                <label className={LABEL_CLASS}>Tenant</label>
                <select
                  required
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  className={SELECT_CLASS}
                >
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} — {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Code</label>
                  <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="ERP_SQL" className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Name</label>
                  <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="ERP SQL Server" className={INPUT_CLASS} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Connector Type</label>
                  <select value={type} onChange={(e) => setType(e.target.value)} className={SELECT_CLASS}>
                    <option value="sqlserver">SQL Server</option>
                    <option value="postgresql">PostgreSQL</option>
                    <option value="clickhouse">ClickHouse</option>
                    <option value="mysql">MySQL</option>
                    <option value="oracle">Oracle</option>
                    <option value="parquet">Parquet</option>
                    <option value="s3">S3 Object Storage</option>
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Role</label>
                  <select value={role} onChange={(e) => setRole(e.target.value)} className={SELECT_CLASS}>
                    <option value="source">source</option>
                    <option value="destination">destination</option>
                    <option value="both">both</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className={LABEL_CLASS}>Host</label>
                  <input required value={host} onChange={(e) => setHost(e.target.value)} placeholder="db.internal.example" className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Port</label>
                  <input required type="number" value={port} onChange={(e) => setPort(e.target.value)} className={INPUT_CLASS} />
                </div>
              </div>
              <div>
                <label className={LABEL_CLASS}>Database Name</label>
                <input required value={databaseName} onChange={(e) => setDatabaseName(e.target.value)} className={INPUT_CLASS} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Username</label>
                  <input value={username} onChange={(e) => setUsername(e.target.value)} className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Password (Optional)</label>
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" className={INPUT_CLASS} />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setOpen(false)}>Cancel</Button>
                <Button variant="primary" type="submit" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Connection'}
                </Button>
              </div>
            </form>
          </Dialog>
        </>
      )}
    </div>
  );
}
