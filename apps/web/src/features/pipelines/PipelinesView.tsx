'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Play, Plus, RefreshCw, Upload, Workflow } from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import type { PipelineDto, TenantDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, Dialog, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { INPUT_CLASS, LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/formStyles';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function PipelinesView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);
  const [tenants, setTenants] = useState<TenantDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [tenantId, setTenantId] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [sourceTable, setSourceTable] = useState('');
  const [destinationTable, setDestinationTable] = useState('');
  const [extractionStrategy, setExtractionStrategy] = useState('watermark');
  const [watermarkColumn, setWatermarkColumn] = useState('updated_at');
  const [primaryKeyColumn, setPrimaryKeyColumn] = useState('id');
  const [loadStrategy, setLoadStrategy] = useState('upsert');

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const [pRes, tRes] = await Promise.all([
        apiRequest<{ pipelines: PipelineDto[] }>('/pipelines'),
        apiRequest<{ tenants: TenantDto[] }>('/tenants'),
      ]);
      setPipelines(pRes.pipelines);
      setTenants(tRes.tenants);
      if (!tenantId && tRes.tenants[0]) {
        setTenantId(String(tRes.tenants[0].id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load pipelines.');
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
      await apiRequest('/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          tenantId: Number.parseInt(tenantId, 10),
          code,
          name,
          sourceTable,
          destinationTable,
          extractionStrategy,
          watermarkColumn: watermarkColumn || null,
          primaryKeyColumn: primaryKeyColumn || null,
          loadStrategy,
        }),
      });
      setCode('');
      setName('');
      setSourceTable('');
      setDestinationTable('');
      setOpen(false);
      setNotice('Pipeline draft created (v1).');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create pipeline.');
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async (pipeline: PipelineDto) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ pipeline: PipelineDto }>(
        `/pipelines/${pipeline.id}/publish`,
        {
          method: 'POST',
          body: JSON.stringify({ changeSummary: `Published v${pipeline.currentVersion + 1}` }),
        },
      );
      setNotice(`Published ${res.pipeline.code} v${res.pipeline.currentVersion}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish pipeline.');
    }
  };

  const handleExecute = async (pipeline: PipelineDto) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ execution: { executionCode: string }; workerDispatch: string }>(
        `/pipelines/${pipeline.id}/execute`,
        { method: 'POST' },
      );
      setNotice(
        `Queued ${res.execution.executionCode} (${res.workerDispatch.replaceAll('_', ' ')}).`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue execution.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Integration"
        title="Pipelines"
        description="Metadata-driven ETL definitions, immutable publishing, and queued worker dispatch via /api/v1/pipelines."
        actions={
          <>
            <Link
              href="/pipelines/designer"
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Workflow className="h-3.5 w-3.5" />
              Visual Designer
            </Link>
            {firebaseUser ? (
              <>
                <Button onClick={() => void load()} disabled={loading}>
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Refresh
                </Button>
                <Button variant="primary" onClick={() => setOpen(true)} disabled={tenants.length === 0}>
                  <Plus className="h-3.5 w-3.5" />
                  New Pipeline
                </Button>
              </>
            ) : null}
          </>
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

          <Panel title={`Defined Pipelines (${pipelines.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Code</th>
                    <th className="px-5 py-3 text-start">Source → Target</th>
                    <th className="px-5 py-3 text-start">Strategy</th>
                    <th className="px-5 py-3 text-start">Version</th>
                    <th className="px-5 py-3 text-start">Status</th>
                    <th className="px-5 py-3 text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {pipelines.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading pipelines…' : 'No pipelines defined yet.'}
                      </td>
                    </tr>
                  ) : (
                    pipelines.map((p) => (
                      <tr key={p.id}>
                        <td className="px-5 py-3">
                          <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {p.code}
                          </div>
                          <div className="text-xs text-slate-500">{p.name}</div>
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {p.sourceTable} → {p.destinationTable}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                          {p.extractionStrategy} / {p.loadStrategy}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-700 dark:text-slate-300">
                          v{p.currentVersion}
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={p.status} />
                        </td>
                        <td className="px-5 py-3 text-end">
                          <div className="inline-flex gap-1.5">
                            <Link
                              href="/pipelines/designer"
                              title="Open in Pipeline Designer"
                              aria-label={`Open ${p.name} in Pipeline Designer`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              <Workflow className="h-3.5 w-3.5" />
                            </Link>
                            <Button size="sm" onClick={() => void handlePublish(p)}>
                              <Upload className="h-3.5 w-3.5" />
                              Publish
                            </Button>
                            <Button variant="primary" size="sm" onClick={() => void handleExecute(p)}>
                              <Play className="h-3.5 w-3.5" />
                              Run
                            </Button>
                          </div>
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
            title="Create Pipeline Draft"
            description="Validates extraction/load strategy requirements before saving v1 draft."
            onClose={() => setOpen(false)}
          >
            <form className="space-y-4" onSubmit={(e) => void handleCreate(e)}>
              <div>
                <label className={LABEL_CLASS}>Tenant</label>
                <select required value={tenantId} onChange={(e) => setTenantId(e.target.value)} className={SELECT_CLASS}>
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
                  <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="SALES_INC" className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Name</label>
                  <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Sales Incremental" className={INPUT_CLASS} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Source Table</label>
                  <input required value={sourceTable} onChange={(e) => setSourceTable(e.target.value)} placeholder="dbo.SalesOrders" className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Destination Table</label>
                  <input required value={destinationTable} onChange={(e) => setDestinationTable(e.target.value)} placeholder="analytics.sales_orders" className={INPUT_CLASS} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Extraction Strategy</label>
                  <select value={extractionStrategy} onChange={(e) => setExtractionStrategy(e.target.value)} className={SELECT_CLASS}>
                    <option value="watermark">watermark</option>
                    <option value="composite_watermark">composite_watermark</option>
                    <option value="full">full</option>
                    <option value="time_window">time_window</option>
                    <option value="key_range">key_range</option>
                    <option value="cdc">cdc</option>
                    <option value="snapshot">snapshot</option>
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Load Strategy</label>
                  <select value={loadStrategy} onChange={(e) => setLoadStrategy(e.target.value)} className={SELECT_CLASS}>
                    <option value="upsert">upsert</option>
                    <option value="merge">merge</option>
                    <option value="append">append</option>
                    <option value="replace">replace</option>
                    <option value="partition_replace">partition_replace</option>
                    <option value="scd2">scd2</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Watermark Column</label>
                  <input value={watermarkColumn} onChange={(e) => setWatermarkColumn(e.target.value)} className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Primary Key Column</label>
                  <input value={primaryKeyColumn} onChange={(e) => setPrimaryKeyColumn(e.target.value)} className={INPUT_CLASS} />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setOpen(false)}>Cancel</Button>
                <Button variant="primary" type="submit" disabled={saving}>
                  {saving ? 'Creating…' : 'Create Pipeline'}
                </Button>
              </div>
            </form>
          </Dialog>
        </>
      )}
    </div>
  );
}
