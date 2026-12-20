'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, GitBranch, Play, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import type { DataContractDTO } from '@legacy/shared/lib/phase5-governance';
import type {
  CdcEngine,
  CdcStreamDTO,
  GitConfigDTO,
  PromotionEnvironment,
  PromotionRequestDTO,
} from '@legacy/shared/lib/phase6-release';
import { apiRequest } from '@/shared/api/client';
import type { PipelineDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { INPUT_CLASS, LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/formStyles';
import { useAuth } from '@/widgets/shell/AuthProvider';

type TabId = 'contracts' | 'drift' | 'cdc' | 'git' | 'promotions';

interface DriftStatusResponse {
  pollState: { lastPolledAt: string; status: string; message: string; tablesScanned: number } | null;
  summary: { total: number; open: number; blocked: number; breaking: number };
}

export function ContractsView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [tab, setTab] = useState<TabId>('contracts');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [contracts, setContracts] = useState<DataContractDTO[]>([]);
  const [drift, setDrift] = useState<DriftStatusResponse | null>(null);
  const [cdcStreams, setCdcStreams] = useState<CdcStreamDTO[]>([]);
  const [gitConfig, setGitConfig] = useState<GitConfigDTO | null>(null);
  const [promotions, setPromotions] = useState<PromotionRequestDTO[]>([]);
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);

  // Minimal create forms
  const [cName, setCName] = useState('');
  const [cTable, setCTable] = useState('');
  const [cMode, setCMode] = useState<'block_pipeline' | 'quarantine' | 'warn_only'>('warn_only');

  const [cdcName, setCdcName] = useState('');
  const [cdcEngine, setCdcEngine] = useState<CdcEngine>('postgresql_logical');
  const [cdcConn, setCdcConn] = useState('');
  const [cdcSlot, setCdcSlot] = useState('');
  const [cdcTables, setCdcTables] = useState('');

  const [gitUrl, setGitUrl] = useState('');
  const [gitBranch, setGitBranch] = useState('main');
  const [gitRoot, setGitRoot] = useState('pipelines');
  const [gitToken, setGitToken] = useState('');
  const [exportedManifest, setExportedManifest] = useState<string | null>(null);

  const [promoPipelineId, setPromoPipelineId] = useState('');
  const [promoEnv, setPromoEnv] = useState<PromotionEnvironment>('staging');
  const [promoSummary, setPromoSummary] = useState('');

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const [cRes, dRes, sRes, gRes, pRes, pipRes] = await Promise.all([
        apiRequest<{ contracts: DataContractDTO[] }>('/contracts'),
        apiRequest<DriftStatusResponse>('/schema-drift/status'),
        apiRequest<{ streams: CdcStreamDTO[] }>('/cdc/streams'),
        apiRequest<{ config: GitConfigDTO }>('/git/config'),
        apiRequest<{ promotions: PromotionRequestDTO[] }>('/promotions'),
        apiRequest<{ pipelines: PipelineDto[] }>('/pipelines'),
      ]);
      setContracts(cRes.contracts);
      setDrift(dRes);
      setCdcStreams(sRes.streams);
      setGitConfig(gRes.config);
      setGitUrl(gRes.config.repoUrl);
      setGitBranch(gRes.config.branch);
      setGitRoot(gRes.config.rootPath);
      setPromotions(pRes.promotions);
      setPipelines(pipRes.pipelines);
      const firstId = pipRes.pipelines[0]?.id;
      if (firstId) setPromoPipelineId((prev) => prev || String(firstId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load governance & release state.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  const createContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/contracts', {
        method: 'POST',
        body: JSON.stringify({
          name: cName,
          owner: 'Data Governance',
          producerTeam: 'Data Engineering',
          consumerTeam: 'Analytics',
          targetTable: cTable,
          enforcementMode: cMode,
          maxFreshnessMinutes: 120,
          minRowCount: 0,
          blockOnBreakingDrift: true,
          requiredColumns: [],
        }),
      });
      setCName('');
      setCTable('');
      setNotice('Data contract created and evaluated.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create contract.');
    }
  };

  const pollDrift = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ pollState: { message: string } }>('/schema-drift/poll', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice(res.pollState.message);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Schema drift poll failed.');
    }
  };

  const createCdc = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const selectedPipeline = pipelines.find((p) => String(p.id) === promoPipelineId) ?? pipelines[0];
      await apiRequest('/cdc/streams', {
        method: 'POST',
        body: JSON.stringify({
          name: cdcName,
          pipelineId: selectedPipeline ? String(selectedPipeline.id) : '1',
          pipelineName: selectedPipeline?.name ?? cdcConn,
          connectionId: cdcConn,
          sourceEngine: cdcEngine,
          sourceTable: cdcTables.split(',')[0]?.trim() || 'dbo.orders',
          slotOrInstance: cdcSlot,
          primaryKeyColumn: 'id',
        }),
      });
      setCdcName('');
      setCdcConn('');
      setCdcSlot('');
      setCdcTables('');
      setNotice('CDC stream registered.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register CDC stream.');
    }
  };

  const saveGit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/git/config', {
        method: 'PUT',
        body: JSON.stringify({
          provider: 'github',
          repoUrl: gitUrl,
          branch: gitBranch,
          rootPath: gitRoot,
          token: gitToken.trim() || undefined,
          autoSyncOnPublish: false,
        }),
      });
      setGitToken('');
      setNotice('GitOps repository configuration saved.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Git configuration.');
    }
  };

  const exportManifest = async () => {
    if (!promoPipelineId) return;
    setError(null);
    try {
      const res = await apiRequest<{ filePath: string; content: string }>(
        `/git/export/${encodeURIComponent(promoPipelineId)}`,
      );
      setExportedManifest(`// ${res.filePath}\n${res.content}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manifest export failed.');
    }
  };

  const requestPromotion = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/promotions', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: Number(promoPipelineId),
          toEnvironment: promoEnv,
          summary: promoSummary,
        }),
      });
      setPromoSummary('');
      setNotice('Promotion request submitted.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit promotion request.');
    }
  };

  const tabs: Array<{ id: TabId; label: string }> = [
    { id: 'contracts', label: `Contracts (${contracts.length})` },
    { id: 'drift', label: `Drift (${drift?.summary.open ?? 0})` },
    { id: 'cdc', label: `CDC Streams (${cdcStreams.length})` },
    { id: 'git', label: 'GitOps' },
    { id: 'promotions', label: `Promotions (${promotions.length})` },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Governance & Release"
        title="Data Contracts, CDC, Git & Promotions"
        description="Unified Phase 5–6 governance and release controls wired directly to Next.js /api/v1/* Route Handlers with tenant scoping and production separation of duties."
        actions={
          firebaseUser ? (
            <Button onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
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
          {notice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
              {notice}
            </div>
          )}

          <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
            {tabs.map((t) => (
              <Button
                key={t.id}
                size="sm"
                variant={tab === t.id ? 'primary' : 'secondary'}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </Button>
            ))}
          </div>

          {tab === 'contracts' && (
            <div className="space-y-5">
              <Panel title="Create Data Contract">
                <form onSubmit={(e) => void createContract(e)} className="grid gap-3 p-5 md:grid-cols-4">
                  <input className={INPUT_CLASS} value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Contract name" required />
                  <input className={INPUT_CLASS} dir="ltr" value={cTable} onChange={(e) => setCTable(e.target.value)} placeholder="sales.orders" required />
                  <select className={SELECT_CLASS} value={cMode} onChange={(e) => setCMode(e.target.value as typeof cMode)}>
                    <option value="warn_only">Warn Only</option>
                    <option value="quarantine">Quarantine</option>
                    <option value="block_pipeline">Block Pipeline</option>
                  </select>
                  <Button type="submit" variant="primary">Create Contract</Button>
                </form>
              </Panel>
              <Panel title="Active Contracts">
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {contracts.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">No data contracts registered.</div>
                  ) : (
                    contracts.map((c) => (
                      <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                        <div>
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{c.name}</div>
                          <div className="font-mono text-xs text-slate-500" dir="ltr">
                            {c.targetTable} · {c.enforcementMode}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusLabel status={c.lastEvaluation?.status ?? 'pending'} />
                          <Button size="sm" onClick={() => void apiRequest(`/contracts/${encodeURIComponent(c.id)}/evaluate`, { method: 'POST' }).then(load).catch((e) => setError(e instanceof Error ? e.message : 'Evaluate failed'))}>
                            Evaluate
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => void apiRequest(`/contracts/${encodeURIComponent(c.id)}`, { method: 'DELETE' }).then(load).catch((e) => setError(e instanceof Error ? e.message : 'Delete failed'))}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </Panel>
            </div>
          )}

          {tab === 'drift' && (
            <Panel
              title="Schema Drift Polling"
              description="Compares catalog baselines via POST /api/v1/schema-drift/poll."
              actions={
                <Button variant="primary" onClick={() => void pollDrift()}>
                  <Play className="h-3.5 w-3.5" />
                  Run Drift Check
                </Button>
              }
            >
              <div className="space-y-2 p-5 text-xs text-slate-600 dark:text-slate-400">
                <div>Open events: <strong className="font-mono">{drift?.summary.open ?? 0}</strong> · Breaking: <strong className="font-mono">{drift?.summary.breaking ?? 0}</strong> · Blocked: <strong className="font-mono">{drift?.summary.blocked ?? 0}</strong></div>
                <div>{drift?.pollState?.message ?? 'No schema drift poll recorded yet.'}</div>
              </div>
            </Panel>
          )}

          {tab === 'cdc' && (
            <div className="space-y-5">
              <Panel title="Register CDC Stream">
                <form onSubmit={(e) => void createCdc(e)} className="grid gap-3 p-5 md:grid-cols-3">
                  <input className={INPUT_CLASS} value={cdcName} onChange={(e) => setCdcName(e.target.value)} placeholder="Stream name" required />
                  <select className={SELECT_CLASS} value={cdcEngine} onChange={(e) => setCdcEngine(e.target.value as CdcEngine)}>
                    <option value="postgresql_logical">PostgreSQL Logical</option>
                    <option value="sql_server_cdc">SQL Server CDC</option>
                    <option value="mysql_binlog">MySQL Binlog</option>
                  </select>
                  <input className={INPUT_CLASS} value={cdcConn} onChange={(e) => setCdcConn(e.target.value)} placeholder="Connection name" required />
                  <input className={INPUT_CLASS} dir="ltr" value={cdcSlot} onChange={(e) => setCdcSlot(e.target.value)} placeholder="Slot / capture instance" required />
                  <input className={INPUT_CLASS} dir="ltr" value={cdcTables} onChange={(e) => setCdcTables(e.target.value)} placeholder="dbo.orders, dbo.items" required />
                  <Button type="submit" variant="primary">Register Stream</Button>
                </form>
              </Panel>
              <Panel title="Registered CDC Streams">
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {cdcStreams.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">No CDC streams registered.</div>
                  ) : (
                    cdcStreams.map((s) => (
                      <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                        <div>
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{s.name}</div>
                          <div className="font-mono text-xs text-slate-500" dir="ltr">
                            {s.sourceEngine} · {s.slotOrInstance}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusLabel status={s.status} />
                          <Button size="sm" onClick={() => void apiRequest<{ message: string }>(`/cdc/streams/${encodeURIComponent(s.id)}/poll`, { method: 'POST' }).then((r) => { setNotice(r.message); return load(); }).catch((e) => setError(e instanceof Error ? e.message : 'Poll failed'))}>
                            Poll
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => void apiRequest(`/cdc/streams/${encodeURIComponent(s.id)}`, { method: 'DELETE' }).then(load).catch((e) => setError(e instanceof Error ? e.message : 'Delete failed'))}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </Panel>
            </div>
          )}

          {tab === 'git' && (
            <div className="space-y-5">
              <Panel title="GitOps Repository Configuration" description="HTTPS-only URLs with fail-closed encrypted personal access token storage.">
                <form onSubmit={(e) => void saveGit(e)} className="grid gap-3 p-5 md:grid-cols-2">
                  <div>
                    <label className={LABEL_CLASS}>HTTPS Repository URL</label>
                    <input className={INPUT_CLASS} dir="ltr" value={gitUrl} onChange={(e) => setGitUrl(e.target.value)} placeholder="https://github.com/org/etl-manifests.git" required />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Branch</label>
                    <input className={INPUT_CLASS} dir="ltr" value={gitBranch} onChange={(e) => setGitBranch(e.target.value)} required />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Manifest Root Path</label>
                    <input className={INPUT_CLASS} dir="ltr" value={gitRoot} onChange={(e) => setGitRoot(e.target.value)} required />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Access Token (optional, encrypted)</label>
                    <input type="password" className={INPUT_CLASS} value={gitToken} onChange={(e) => setGitToken(e.target.value)} placeholder={gitConfig?.hasToken ? 'Stored (enter to rotate)' : 'ghp_...'} />
                  </div>
                  <div className="flex flex-wrap gap-2 md:col-span-2">
                    <Button type="submit" variant="primary">
                      <GitBranch className="h-3.5 w-3.5" />
                      Save Config
                    </Button>
                    <Button onClick={() => void apiRequest<{ message: string }>('/git/sync', { method: 'POST' }).then((r) => { setNotice(r.message); return load(); }).catch((e) => setError(e instanceof Error ? e.message : 'Git sync failed'))}>
                      Check Sync
                    </Button>
                    <Button onClick={() => void exportManifest()} disabled={!promoPipelineId}>
                      Export Redacted Manifest
                    </Button>
                  </div>
                </form>
                {exportedManifest && (
                  <pre className="mx-5 mb-5 max-h-64 overflow-auto rounded-md bg-slate-950 p-4 font-mono text-[11px] text-slate-200" dir="ltr">
                    {exportedManifest}
                  </pre>
                )}
              </Panel>
            </div>
          )}

          {tab === 'promotions' && (
            <div className="space-y-5">
              <Panel title="Request Environment Promotion" description="Sequential stage promotion with production separation of duties.">
                <form onSubmit={(e) => void requestPromotion(e)} className="grid gap-3 p-5 md:grid-cols-4">
                  <select className={SELECT_CLASS} value={promoPipelineId} onChange={(e) => setPromoPipelineId(e.target.value)} required>
                    <option value="">Pipeline…</option>
                    {pipelines.map((p) => (
                      <option key={p.id} value={p.id}>{p.code} ({p.environment})</option>
                    ))}
                  </select>
                  <select className={SELECT_CLASS} value={promoEnv} onChange={(e) => setPromoEnv(e.target.value as PromotionEnvironment)}>
                    <option value="test">test</option>
                    <option value="staging">staging</option>
                    <option value="production">production</option>
                  </select>
                  <input className={INPUT_CLASS} value={promoSummary} onChange={(e) => setPromoSummary(e.target.value)} placeholder="Release summary" required />
                  <Button type="submit" variant="primary">Request</Button>
                </form>
              </Panel>
              <Panel title="Promotion Queue">
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {promotions.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">No promotion requests yet.</div>
                  ) : (
                    promotions.map((pr) => (
                      <div key={pr.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                        <div>
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                            {pr.pipelineName} v{pr.versionNumber}
                          </div>
                          <div className="font-mono text-xs text-slate-500" dir="ltr">
                            {pr.fromEnvironment} → {pr.toEnvironment} · by {pr.requestedBy}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusLabel status={pr.status} />
                          {pr.status === 'pending_approval' && (
                            <Button size="sm" onClick={() => void apiRequest(`/promotions/${encodeURIComponent(pr.id)}/approve`, { method: 'POST', body: JSON.stringify({ decision: 'approve' }) }).then(load).catch((e) => setError(e instanceof Error ? e.message : 'Approval rejected'))}>
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Approve
                            </Button>
                          )}
                          {pr.status === 'approved' && (
                            <Button size="sm" variant="primary" onClick={() => void apiRequest(`/promotions/${encodeURIComponent(pr.id)}/promote`, { method: 'POST' }).then(load).catch((e) => setError(e instanceof Error ? e.message : 'Promote failed'))}>
                              <ShieldCheck className="h-3.5 w-3.5" />
                              Promote
                            </Button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </Panel>
            </div>
          )}
        </>
      )}
    </div>
  );
}
