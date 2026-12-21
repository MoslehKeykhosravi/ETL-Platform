import { useCallback, useEffect, useState } from 'react';
import { Database, RotateCcw } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_CHECKPOINTS } from '../../shared/api/demo-seed-phase11';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type { ExtractionCheckpointDTO } from '../../shared/types/phase11';
import { Button } from '../../shared/ui/Button';
import { Panel, PanelHeader } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';

export function CheckpointsSection() {
  const { isLiveMode, locale, notify } = useApp();
  const [checkpoints, setCheckpoints] = useState<ExtractionCheckpointDTO[]>(DEMO_CHECKPOINTS);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!isLiveMode) {
      setCheckpoints(DEMO_CHECKPOINTS);
      return;
    }
    try {
      const res = await apiRequest<{ checkpoints: ExtractionCheckpointDTO[] }>('/phase11/checkpoints');
      setCheckpoints(res.checkpoints);
    } catch {
      setCheckpoints([]);
    }
  }, [isLiveMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleResume = async (cp: ExtractionCheckpointDTO) => {
    if (!isLiveMode) {
      notify(
        `Preview: would resume execution #${cp.executionId ?? '—'} from batch ${cp.batchId} without repeating committed rows.`,
        'info',
      );
      return;
    }
    if (!cp.executionId) return;
    setBusyId(cp.id);
    try {
      const res = await apiRequest<{ message: string }>(`/phase11/executions/${cp.executionId}/resume`, {
        method: 'POST',
      });
      notify(res.message, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to request resume.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Panel>
      <PanelHeader
        title="Durable Extraction & Node Checkpoints"
        subtitle="Watermarks advance only after staging validation and destination verification complete. Failed runs resume from the last safe checkpoint without repeating committed batches."
        action={<Database className="w-4 h-4 text-slate-400" />}
      />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
              <th className="text-start font-medium px-5 py-3">Node / Batch</th>
              <th className="text-start font-medium px-3 py-3">Strategy &amp; Watermark</th>
              <th className="text-end font-medium px-3 py-3">Rows / Dedup</th>
              <th className="text-start font-medium px-3 py-3">Status</th>
              <th className="text-end font-medium px-5 py-3">Recovery</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {checkpoints.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-5 py-10 text-center text-xs text-slate-500">
                  No execution checkpoints recorded yet.
                </td>
              </tr>
            ) : (
              checkpoints.map((cp) => (
                <tr key={cp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-5 py-3">
                    <p className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                      {cp.nodeId} · {cp.batchId}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500">
                      p{cp.pipelineId} v{cp.pipelineVersion} · {cp.idempotencyKey}
                    </p>
                  </td>
                  <td className="px-3 py-3 text-[11px]">
                    <p className="font-medium capitalize text-slate-700 dark:text-slate-300">
                      {cp.strategy.replace(/_/g, ' ')}
                      {cp.overlapMinutes > 0 && ` (${cp.overlapMinutes}m overlap)`}
                    </p>
                    <p className="font-mono text-slate-500" dir="ltr">
                      {cp.watermarkBefore ?? '—'} → {cp.watermarkCurrent ?? '—'}
                      {cp.watermarkCommitted ? ' · committed' : ' · pending'}
                    </p>
                  </td>
                  <td className="px-3 py-3 text-end font-mono text-xs tabular-nums whitespace-nowrap">
                    <div className="text-slate-900 dark:text-slate-100">{cp.rowsProcessed.toLocaleString()}</div>
                    <div className="text-[11px] text-slate-500">{cp.rowsDeduplicated.toLocaleString()} dedup</div>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    <StatusLabel status={cp.status} />
                    <p className="font-mono text-[10px] text-slate-400 mt-0.5">
                      {formatDateTime(cp.checkpointAt, locale)}
                    </p>
                  </td>
                  <td className="px-5 py-3 text-end whitespace-nowrap">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyId === cp.id}
                      onClick={() => void handleResume(cp)}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Resume
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
