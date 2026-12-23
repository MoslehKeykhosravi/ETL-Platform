import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Plus, RefreshCw, Rocket, ShieldAlert, XCircle } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_PIPELINES, DEMO_PROMOTIONS } from '../../shared/api/demo-seed';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import {
  ENV_ORDER,
  validatePromotionRequest,
  type PromotionEnvironment,
  type PromotionRequestDTO,
} from '../../shared/lib/phase6-release';
import type { PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TableRow,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

function nextEnvironmentFor(current: string): PromotionEnvironment {
  const idx = ENV_ORDER.indexOf(current as PromotionEnvironment);
  if (idx === -1) return 'test';
  return ENV_ORDER[Math.min(idx + 1, ENV_ORDER.length - 1)];
}

export function PromotionsSection({
  pipelines: parentPipelines,
  onPromoted,
}: {
  pipelines: PipelineDTO[];
  onPromoted?: () => void;
}) {
  const { isLiveMode, locale, notify, user } = useApp();
  const [promotions, setPromotions] = useState<PromotionRequestDTO[]>(() =>
    isLiveMode ? [] : DEMO_PROMOTIONS,
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const pipelines = isLiveMode ? parentPipelines : parentPipelines.length > 0 ? parentPipelines : DEMO_PIPELINES;
  const firstPromotable = pipelines.find((p) => p.environment !== 'production') ?? pipelines[0];

  const [form, setForm] = useState({
    pipelineId: String(firstPromotable?.id ?? 1),
    toEnvironment: nextEnvironmentFor(firstPromotable?.environment ?? 'staging'),
    summary: '',
  });

  const load = useCallback(async () => {
    if (!isLiveMode) {
      setPromotions(DEMO_PROMOTIONS);
      return;
    }
    try {
      const res = await apiRequest<{ promotions: PromotionRequestDTO[] }>('/promotions');
      setPromotions(res.promotions);
    } catch {
      setPromotions([]);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePipelineChange = (pipelineId: string) => {
    const p = pipelines.find((item) => String(item.id) === pipelineId);
    setForm({
      ...form,
      pipelineId,
      toEnvironment: p ? nextEnvironmentFor(p.environment) : 'staging',
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const chosen = pipelines.find((p) => String(p.id) === form.pipelineId);
    if (!chosen) {
      setFormError('Select a pipeline.');
      return;
    }
    const stageCheck = validatePromotionRequest(chosen.environment, form.toEnvironment);
    if (!stageCheck.valid) {
      setFormError(stageCheck.reason);
      return;
    }
    if (form.summary.trim().length < 4) {
      setFormError('Enter a brief change summary for reviewers.');
      return;
    }

    if (!isLiveMode) {
      const previewItem: PromotionRequestDTO = {
        id: `prm_preview_${Date.now()}`,
        pipelineId: String(chosen.id),
        pipelineName: chosen.name,
        versionNumber: chosen.currentVersion,
        fromEnvironment: chosen.environment as PromotionEnvironment,
        toEnvironment: form.toEnvironment,
        status: 'pending_approval',
        summary: form.summary.trim(),
        requestedBy: user?.email ?? 'preview@meridian.example',
        requestedAt: new Date().toISOString(),
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
        promotedAt: null,
      };
      setPromotions((prev) => [previewItem, ...prev]);
      setDialogOpen(false);
      setForm({ ...form, summary: '' });
      notify('Promotion request added in Preview Mode.', 'info');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ promotion: PromotionRequestDTO }>('/promotions', {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: chosen.id,
          toEnvironment: form.toEnvironment,
          versionNumber: chosen.currentVersion,
          summary: form.summary.trim(),
        }),
      });
      setPromotions((prev) => [res.promotion, ...prev]);
      setDialogOpen(false);
      setForm({ ...form, summary: '' });
      notify(`Promotion request submitted for "${chosen.name}".`, 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create promotion request.');
    } finally {
      setSaving(false);
    }
  };

  const handleReview = async (reqItem: PromotionRequestDTO, decision: 'approve' | 'reject') => {
    if (!isLiveMode) {
      notify(
        decision === 'approve' && reqItem.toEnvironment === 'production'
          ? 'Preview mode: Production approvals enforce separation of duties (reviewer != requester).'
          : `Preview mode: Sign in to ${decision} "${reqItem.pipelineName}".`,
        'warning',
      );
      return;
    }
    setBusyId(reqItem.id);
    try {
      const res = await apiRequest<{ promotion: PromotionRequestDTO }>(`/promotions/${reqItem.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      setPromotions((prev) => prev.map((p) => (p.id === reqItem.id ? res.promotion : p)));
      notify(`Promotion request ${decision === 'approve' ? 'approved' : 'rejected'}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to review promotion request.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handlePromote = async (reqItem: PromotionRequestDTO) => {
    if (!isLiveMode) {
      notify('Preview mode: Sign in to promote approved pipelines.', 'warning');
      return;
    }
    setBusyId(reqItem.id);
    try {
      const res = await apiRequest<{ promotion: PromotionRequestDTO }>(`/promotions/${reqItem.id}/promote`, {
        method: 'POST',
      });
      setPromotions((prev) => prev.map((p) => (p.id === reqItem.id ? res.promotion : p)));
      notify(`Promoted "${reqItem.pipelineName}" to ${reqItem.toEnvironment}.`, 'success');
      onPromoted?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to promote pipeline.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const pendingCount = promotions.filter((p) => p.status === 'pending_approval').length;
  const approvedCount = promotions.filter((p) => p.status === 'approved').length;
  const promotedCount = promotions.filter((p) => p.status === 'promoted').length;
  const rejectedCount = promotions.filter((p) => p.status === 'rejected').length;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Panel>
          <div className="p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Pending Approval</p>
            <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {pendingCount}
            </p>
          </div>
        </Panel>
        <Panel>
          <div className="p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Approved (Ready)</p>
            <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {approvedCount}
            </p>
          </div>
        </Panel>
        <Panel>
          <div className="p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Promoted</p>
            <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {promotedCount}
            </p>
          </div>
        </Panel>
        <Panel>
          <div className="p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Rejected</p>
            <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {rejectedCount}
            </p>
          </div>
        </Panel>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-4 py-3 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
        <span>
          Sequential promotion policy: <span className="font-mono">development → test → staging → production</span>.
          Immutable versions only; production secrets are never copied during promotion — target environments bind their own encrypted connection references. Production approvals enforce separation of duties (approver ≠ requester).
        </span>
      </div>

      <TableContainer
        toolbar={
          <TableToolbar
            className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
            title="Environment Promotion Approvals"
            subtitle="Audit-logged release gates between deployment environments."
            actions={
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => void load()}>
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </Button>
                <Button size="sm" variant="primary" onClick={() => setDialogOpen(true)}>
                  <Plus className="w-3.5 h-3.5" />
                  Request Promotion
                </Button>
              </div>
            }
          />
        }
      >
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell className="w-[96px]">ID</TableHeaderCell>
              <TableHeaderCell>Pipeline / Summary</TableHeaderCell>
              <TableHeaderCell>Promotion Path</TableHeaderCell>
              <TableHeaderCell>Requester / Reviewer</TableHeaderCell>
              <TableHeaderCell>Status</TableHeaderCell>
              <TableHeaderCell align="end">Actions</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {promotions.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-xs text-ink-muted">
                  No environment promotion requests recorded yet.
                </td>
              </tr>
            ) : (
              promotions.map((p) => (
                <TableRow key={p.id}>
                  <TableIdCell id={p.id} prefix="" className="max-w-[116px] truncate" />
                  <TableCell className="min-w-[220px] max-w-[340px]">
                    <p className="text-xs font-medium text-ink truncate">
                      {p.pipelineName}{' '}
                      <span className="font-mono text-[11px] text-ink-muted">v{p.versionNumber}</span>
                    </p>
                    <p className="text-[11px] text-ink-muted mt-0.5 line-clamp-2">{p.summary}</p>
                    {p.reviewNote && (
                      <p className="text-[11px] text-ink-secondary italic mt-1 line-clamp-2">
                        Note: {p.reviewNote}
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs text-ink">
                      {p.fromEnvironment}
                      <ArrowRight className="w-3.5 h-3.5 text-ink-subtle" />
                      <span className="font-semibold">{p.toEnvironment}</span>
                    </span>
                  </TableCell>
                  <TableCell className="text-[11px] text-ink-muted">
                    <p className="truncate max-w-[200px]">Req: {p.requestedBy}</p>
                    <p className="truncate max-w-[200px] mt-0.5">
                      {p.reviewedBy ? `Rev: ${p.reviewedBy}` : `Requested ${formatDateTime(p.requestedAt, locale)}`}
                    </p>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <StatusLabel status={p.status} />
                  </TableCell>
                  <TableCell align="end" className="whitespace-nowrap">
                    {p.status === 'pending_approval' && (
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleReview(p, 'approve')}
                          disabled={busyId === p.id}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleReview(p, 'reject')}
                          disabled={busyId === p.id}
                        >
                          <XCircle className="w-3.5 h-3.5 text-red-600" />
                          Reject
                        </Button>
                      </div>
                    )}
                    {p.status === 'approved' && (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => handlePromote(p)}
                        disabled={busyId === p.id}
                      >
                        <Rocket className="w-3.5 h-3.5" />
                        Promote
                      </Button>
                    )}
                    {(p.status === 'promoted' || p.status === 'rejected') && (
                      <span className="text-[11px] text-ink-subtle font-mono">
                        {p.promotedAt
                          ? formatDateTime(p.promotedAt, locale)
                          : p.reviewedAt
                            ? formatDateTime(p.reviewedAt, locale)
                            : '—'}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <Dialog
        open={dialogOpen}
        title="Request Environment Promotion"
        description="Submit a published pipeline version for gated promotion to the next environment."
        onClose={() => setDialogOpen(false)}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          {formError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {formError}
            </div>
          )}
          <Field label="Pipeline">
            <select
              className={inputClass}
              value={form.pipelineId}
              onChange={(e) => handlePipelineChange(e.target.value)}
            >
              {pipelines.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.name} ({p.environment} · v{p.currentVersion})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Target Environment">
            <select
              className={inputClass}
              value={form.toEnvironment}
              onChange={(e) => setForm({ ...form, toEnvironment: e.target.value as PromotionEnvironment })}
            >
              {ENV_ORDER.map((env) => (
                <option key={env} value={env}>
                  {env}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Change Summary / Verification Notes">
            <textarea
              required
              rows={3}
              className={inputClass}
              value={form.summary}
              onChange={(e) => setForm({ ...form, summary: e.target.value })}
              placeholder="Summarize staging validation, reconciliation checks, and schema impact..."
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Submitting...' : 'Submit Request'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
