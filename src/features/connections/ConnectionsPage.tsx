import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Database,
  LayoutGrid,
  Loader2,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Table2,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_CONNECTIONS, DEMO_PIPELINES, DEMO_TENANTS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime, maskSecretReference } from '../../shared/lib/format';
import { useEntityTags } from '../../shared/lib/use-entity-tags';
import type { ConnectionDTO, ConnectionType, TenantDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { ConnectorIcon } from '../../shared/ui/ConnectorIcon';
import { SegmentedTabs } from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { EmptyState, Field, inputClass } from '../../shared/ui/FormPrimitives';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero } from '../../shared/ui/SectionHero';
import { Skeleton } from '../../shared/ui/Skeleton';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { TagFilterBar, TagList, TagPicker } from '../../shared/ui/TagManager';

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
};

export function ConnectionsPage() {
  const { isLiveMode, globalSearch, setGlobalSearch, notify, t } = useApp();
  const [connections, setConnections] = useState<ConnectionDTO[]>([]);
  const [tenants, setTenants] = useState<TenantDTO[]>([]);
  const [roleFilter, setRoleFilter] = useState<'all' | 'source' | 'destination' | 'both'>('all');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [loading, setLoading] = useState(false);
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
    setLoading(true);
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
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [isLiveMode]);

  const tagState = useEntityTags(
    'connection',
    connections.map((c) => c.id),
  );

  const filtered = connections.filter((c) => {
    if (roleFilter !== 'all' && c.role !== roleFilter) return false;
    if (!tagState.matchesTagFilter(c.id)) return false;
    const q = globalSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      String(c.id).includes(q) ||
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
            description: '',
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
    <div className="space-y-5">
      <SectionHero
        eyebrow="DATA INTEGRATIONS"
        title="Connections"
        description="Registered database engines, cloud object storage, and API endpoints with encrypted secret references."
        countLabel={`${connections.length} connections`}
        icon={Database}
      />

      <Panel>
        <div className="p-4 sm:p-5 space-y-4 border-b border-line-subtle">
          {/* Segmented Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedTabs
              ariaLabel="Filter connections by role"
              value={roleFilter}
              onChange={(val) => setRoleFilter(val)}
              options={[
                { id: 'all', label: 'All connections', count: connections.length },
                { id: 'source', label: 'Sources', count: connections.filter((c) => c.role === 'source').length },
                { id: 'destination', label: 'Destinations', count: connections.filter((c) => c.role === 'destination').length },
                { id: 'both', label: 'Source & Dest', count: connections.filter((c) => c.role === 'both').length },
              ]}
            />
          </div>

          {/* Search & Actions Row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search
                className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.7}
                aria-hidden="true"
              />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search connections..."
                aria-label="Search connections"
                className="w-full rounded-full border border-slate-200/90 dark:border-[#1D2230] bg-white dark:bg-[#090B11] ps-10 pe-4 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="sm" onClick={openCreate}>
                <Plus className="w-3.5 h-3.5" strokeWidth={1.9} />
                New Connection
              </Button>
              <button
                type="button"
                onClick={() => void load()}
                title="Refresh connections"
                aria-label="Refresh connections"
                className="w-9 h-9 rounded-full border border-slate-200/90 dark:border-[#1D2230] bg-white dark:bg-[#141824] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:border-violet-300 dark:hover:border-violet-500/50 hover:text-violet-700 dark:hover:text-violet-300 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.7} />
              </button>

              {/* Segmented View Toggle with Gradian Violet Active State */}
              <div
                role="group"
                aria-label="Connections layout view"
                className="inline-flex items-center gap-1 p-1 rounded-[var(--gradian-radius-control)] bg-surface-muted border border-line/80"
              >
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  aria-pressed={viewMode === 'table'}
                  title="Table view"
                  aria-label="Table view"
                  className={`w-8 h-8 rounded-[9px] flex items-center justify-center transition-all cursor-pointer ${
                    viewMode === 'table'
                      ? 'bg-violet-600 text-white shadow-[var(--gradian-shadow-primary)]'
                      : 'text-ink-muted hover:text-ink hover:bg-surface/70'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-pressed={viewMode === 'grid'}
                  title="Grid view"
                  aria-label="Grid view"
                  className={`w-8 h-8 rounded-[9px] flex items-center justify-center transition-all cursor-pointer ${
                    viewMode === 'grid'
                      ? 'bg-violet-600 text-white shadow-[var(--gradian-shadow-primary)]'
                      : 'text-ink-muted hover:text-ink hover:bg-surface/70'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>

              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap ps-1">
                {filtered.length} shown
              </span>
            </div>
          </div>

          <TagFilterBar
            tags={tagState.availableTags}
            selectedTagId={tagState.selectedTagId}
            onSelect={tagState.setSelectedTagId}
          />
        </div>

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
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No connections registered"
            description="Register a SQL Server, PostgreSQL, MySQL, ClickHouse, DuckDB, or file-storage endpoint. Credentials are encrypted before storage and never exposed."
            action={
              <Button variant="primary" onClick={openCreate}>
                Register Connection
              </Button>
            }
          />
        ) : viewMode === 'grid' ? (
          <div className="p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered.map((conn) => {
              const isFile = getConnectorMeta(conn.type).isFileOrEmbedded;
              return (
                <div
                  key={conn.id}
                  className="rounded-2xl border border-slate-200/80 dark:border-[#1D2230] bg-white dark:bg-[#090B11]/60 p-4 space-y-3.5 hover:border-violet-300 dark:hover:border-violet-500/45 transition-all hover:shadow-[0_10px_24px_-12px_rgba(124,58,237,0.18)] flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <ConnectorIcon type={conn.type} className="w-8 h-8 mt-0.5 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {conn.name}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {conn.code} · {conn.type.toUpperCase()}
                        </p>
                      </div>
                    </div>
                    <StatusLabel status={conn.status} />
                  </div>

                  <div className="space-y-1 text-xs border-t border-slate-100 dark:border-[#1D2230] pt-3">
                    <p className="font-mono text-slate-600 dark:text-slate-300 truncate" dir="ltr">
                      {isFile ? conn.host || ':memory:' : `${conn.host}:${conn.port}`}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {conn.role} · {conn.tenantName ?? `Tenant #${conn.tenantId}`}
                      {(conn.dependentPipelineCount ?? 0) > 0 && (
                        <span className="ms-1.5 text-violet-600 dark:text-violet-400">
                          · {conn.dependentPipelineCount} linked
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-[#1D2230]">
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 truncate">
                      {conn.lastTestedAt ? formatDateTime(conn.lastTestedAt) : 'Not tested'}
                    </span>
                    <div className="inline-flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit ${conn.name}`}
                        title="Edit connection"
                        onClick={() => openEdit(conn)}
                        className="w-8 h-8 rounded-full flex items-center justify-center bg-slate-100 dark:bg-white/8 text-slate-600 hover:text-violet-700 hover:bg-violet-100 dark:text-slate-300 dark:hover:text-violet-200 dark:hover:bg-violet-500/25 transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Test ${conn.name}`}
                        title="Test connection"
                        disabled={testingId === conn.id}
                        onClick={() => handleTest(conn)}
                        className="w-8 h-8 rounded-full flex items-center justify-center bg-violet-600 hover:bg-violet-700 text-white shadow-[0_2px_8px_-2px_rgba(124,58,237,0.5)] transition-colors cursor-pointer disabled:opacity-60"
                      >
                        {testingId === conn.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <PlugZap className="w-3.5 h-3.5" strokeWidth={1.85} />
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${conn.name}`}
                        title="Delete connection"
                        onClick={() => void requestDelete(conn)}
                        className="w-8 h-8 rounded-full flex items-center justify-center bg-slate-100 dark:bg-white/8 text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:text-slate-400 dark:hover:text-rose-400 dark:hover:bg-rose-950/45 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-4 sm:p-5 min-w-0 max-w-full">
            <div className="w-full min-w-0 max-w-full rounded-2xl border border-line bg-surface overflow-hidden">
              <div className="w-full min-w-0 overflow-x-auto">
                <table className="w-full min-w-[920px] table-fixed text-[length:var(--gradian-fs-table-body)] border-collapse">
                  <colgroup>
                    <col className="w-[72px]" />
                    <col className="w-[23%]" />
                    <col className="w-[14%]" />
                    <col className="w-[15%]" />
                    <col className="w-[13%]" />
                    <col className="w-[13%]" />
                    <col className="w-[12%]" />
                    <col className="w-[116px]" />
                  </colgroup>
                  <thead className="bg-surface-subtle border-b border-line text-[length:var(--gradian-fs-table-head)] font-semibold uppercase tracking-[0.04em] text-ink-muted">
                    <tr>
                      <th className="text-start font-semibold h-[var(--gradian-table-head-h)] px-3 ps-4 border-e border-line-subtle/80 whitespace-nowrap">
                        ID
                      </th>
                      <th className="text-start font-semibold h-[var(--gradian-table-head-h)] px-3.5 border-e border-line-subtle/80 whitespace-nowrap">
                        Connection
                      </th>
                      <th className="text-start font-semibold h-[var(--gradian-table-head-h)] px-3 border-e border-line-subtle/80 whitespace-nowrap">
                        Engine / Role
                      </th>
                      <th className="text-start font-semibold h-[var(--gradian-table-head-h)] px-3 border-e border-line-subtle/80 whitespace-nowrap">
                        Endpoint
                      </th>
                      <th className="text-start font-semibold h-[var(--gradian-table-head-h)] px-3 border-e border-line-subtle/80 whitespace-nowrap">
                        Tags
                      </th>
                      <th className="text-start font-semibold h-[var(--gradian-table-head-h)] px-3 border-e border-line-subtle/80 whitespace-nowrap">
                        Status &amp; Test
                      </th>
                      <th className="text-start font-semibold h-[var(--gradian-table-head-h)] px-3 border-e border-line-subtle/80 whitespace-nowrap">
                        Audit
                      </th>
                      <th className="text-end font-semibold h-[var(--gradian-table-head-h)] px-3.5 pe-4 whitespace-nowrap">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-subtle">
                    {filtered.map((conn) => {
                      const isFile = getConnectorMeta(conn.type).isFileOrEmbedded;
                      const endpointText = isFile ? conn.host || ':memory:' : `${conn.host}:${conn.port}`;
                      const secretText = maskSecretReference(conn.secretRefKey);
                      const tenantText = conn.tenantName ?? `Tenant #${conn.tenantId}`;
                      const connTags = tagState.getTagsFor(conn.id);
                      return (
                        <tr
                          key={conn.id}
                          className="hover:bg-surface-hover transition-colors duration-150"
                        >
                          <td className="px-3 ps-4 py-2.5 border-e border-line-subtle/60 align-middle font-mono text-[length:var(--gradian-fs-meta)] text-ink-muted tabular-nums whitespace-nowrap">
                            #{conn.id}
                          </td>
                          <td className="px-3.5 py-2.5 border-e border-line-subtle/60 align-middle">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <ConnectorIcon type={conn.type} className="w-7 h-7 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <p
                                  className="font-semibold text-ink truncate"
                                  title={conn.name}
                                >
                                  {conn.name}
                                </p>
                                <p
                                  className="text-[length:var(--gradian-fs-badge)] text-ink-muted font-mono truncate mt-0.5"
                                  title={`${conn.code} · ${tenantText}`}
                                >
                                  {conn.code} · {tenantText}
                                  {(conn.dependentPipelineCount ?? 0) > 0 && (
                                    <span className="ms-1.5 text-violet-600 dark:text-violet-400 font-sans">
                                      · {conn.dependentPipelineCount} linked
                                    </span>
                                  )}
                                </p>
                                {conn.description && (
                                  <p
                                    className="text-[length:var(--gradian-fs-badge)] text-ink-subtle mt-0.5 truncate"
                                    title={conn.description}
                                  >
                                    {conn.description}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 border-e border-line-subtle/60 align-middle">
                            <p className="text-[length:var(--gradian-fs-meta)] text-ink-secondary truncate" title={`${conn.type.toUpperCase()} · ${conn.role}`}>
                              <span className="uppercase font-medium">{conn.type}</span> · {conn.role}
                            </p>
                            <p
                              className="text-[length:var(--gradian-fs-badge)] font-mono text-ink-subtle mt-0.5 truncate"
                              title={secretText}
                            >
                              {secretText}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 border-e border-line-subtle/60 align-middle">
                            <p
                              className="font-mono text-[length:var(--gradian-fs-meta)] text-ink-secondary truncate"
                              dir="ltr"
                              title={endpointText}
                            >
                              {endpointText}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 border-e border-line-subtle/60 align-middle">
                            <div className="flex items-center gap-1 min-w-0">
                              <TagList
                                tags={connTags}
                                maxVisible={2}
                                emptyLabel=""
                                onRemove={(tg) => void tagState.unassignTag(tg.id, 'connection', conn.id)}
                              />
                              <TagPicker
                                entityType="connection"
                                entityId={conn.id}
                                availableTags={tagState.availableTags}
                                assignedTags={connTags}
                                onAssign={tagState.assignTag}
                                onUnassign={tagState.unassignTag}
                                onCreateTag={tagState.createTag}
                                align="start"
                              />
                            </div>
                          </td>
                          <td className="px-3 py-2.5 border-e border-line-subtle/60 align-middle">
                            <div className="min-w-0">
                              <StatusLabel status={conn.status} />
                              <p
                                className="text-[length:var(--gradian-fs-badge)] font-mono tabular-nums text-ink-subtle mt-0.5 truncate"
                                title={conn.lastTestedAt ? formatDateTime(conn.lastTestedAt) : 'Not tested'}
                              >
                                {conn.lastTestedAt ? formatDateTime(conn.lastTestedAt) : 'Not tested'}
                                {conn.latencyMs != null ? ` · ${conn.latencyMs}ms` : ''}
                              </p>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 border-e border-line-subtle/60 align-middle text-[length:var(--gradian-fs-badge)] text-ink-muted">
                            <p className="truncate" title={`Created ${formatDateTime(conn.createdAt)}`}>
                              <span className="text-ink-subtle">New:</span>{' '}
                              <span className="font-mono tabular-nums">{formatDateTime(conn.createdAt)}</span>
                            </p>
                            <p className="truncate" title={`Modified ${formatDateTime(conn.updatedAt)}`}>
                              <span className="text-ink-subtle">Mod:</span>{' '}
                              <span className="font-mono tabular-nums">{formatDateTime(conn.updatedAt)}</span>
                            </p>
                            {conn.updatedBy && (
                              <p className="text-ink-subtle truncate" title={`by ${conn.updatedBy}`}>
                                by {conn.updatedBy}
                              </p>
                            )}
                          </td>
                          <td className="px-3 pe-4 py-2.5 text-end align-middle">
                            <div className="inline-flex items-center justify-end gap-1 shrink-0">
                              <button
                                type="button"
                                aria-label={`Edit ${conn.name}`}
                                title="Edit connection"
                                onClick={() => openEdit(conn)}
                                className="w-7 h-7 rounded-full flex items-center justify-center bg-surface-muted text-ink-muted hover:text-accent-ink hover:bg-accent-soft transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
                              >
                                <Pencil className="w-3.5 h-3.5" strokeWidth={1.65} />
                              </button>
                              <button
                                type="button"
                                aria-label={`Test ${conn.name}`}
                                title="Test connection"
                                disabled={testingId === conn.id}
                                onClick={() => handleTest(conn)}
                                className="w-7 h-7 rounded-full flex items-center justify-center bg-violet-600 hover:bg-violet-700 text-white shadow-[0_2px_8px_-2px_rgba(124,58,237,0.45)] transition-colors cursor-pointer disabled:opacity-60 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40"
                              >
                                {testingId === conn.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                                ) : (
                                  <PlugZap className="w-3.5 h-3.5" strokeWidth={1.75} />
                                )}
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete ${conn.name}`}
                                title="Delete connection"
                                onClick={() => void requestDelete(conn)}
                                className="w-7 h-7 rounded-full flex items-center justify-center bg-surface-muted text-ink-muted hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-950/45 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/30"
                              >
                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.65} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between px-4 py-2 border-t border-line-subtle bg-surface-subtle/60 text-[length:var(--gradian-fs-meta)] text-ink-muted">
                <span className="tabular-nums">
                  {filtered.length === 0 ? '0' : `1–${filtered.length}`} of {connections.length} connections
                </span>
                <span className="text-[length:var(--gradian-fs-badge)] text-ink-subtle">
                  Encrypted credentials hidden
                </span>
              </div>
            </div>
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
