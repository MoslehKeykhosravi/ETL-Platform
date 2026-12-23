import { useCallback, useEffect, useState } from 'react';
import { Database, RotateCcw } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_CHECKPOINTS } from '../../shared/api/demo-seed-phase11';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import type { ExtractionCheckpointDTO } from '../../shared/types/phase11';
import { Button } from '../../shared/ui/Button';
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
import { EmptyState } from '../../shared/ui/FormPrimitives';
import { StatusLabel } from '../../shared/ui/StatusLabel';

export function CheckpointsSection() {
  const { isLiveMode, locale, notify } = useApp();
  const [checkpoints, setCheckpoints] = useState<ExtractionCheckpointDTO[]>(() =>
    isLiveMode ? [] : DEMO_CHECKPOINTS,
  );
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
    <TableContainer
      toolbar={
        <TableToolbar
          className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
          title="Durable Extraction & Node Checkpoints"
          subtitle="Watermarks advance only after staging validation and destination verification complete. Failed runs resume from the last safe checkpoint without repeating committed batches."
          actions={<Database className="w-4 h-4 text-ink-subtle" />}
        />
      }
    >
      {checkpoints.length === 0 ? (
        <EmptyState
          title="No execution checkpoints recorded"
          description="Durable extraction checkpoints appear here as pipelines execute."
          icon={Database}
        />
      ) : (
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell className="w-[76px]">ID</TableHeaderCell>
              <TableHeaderCell>Node / Batch</TableHeaderCell>
              <TableHeaderCell>Strategy &amp; Watermark</TableHeaderCell>
              <TableHeaderCell align="end">Rows / Dedup</TableHeaderCell>
              <TableHeaderCell>Status</TableHeaderCell>
              <TableHeaderCell align="end">Recovery</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {checkpoints.map((cp) => (
              <TableRow key={cp.id}>
                <TableIdCell id={cp.id} />
                <TableCell className="max-w-[240px]">
                  <p className="font-mono font-medium text-ink truncate">
                    {cp.nodeId} · {cp.batchId}
                  </p>
                  <p className="text-[11px] font-mono text-ink-muted truncate">
                    p{cp.pipelineId} v{cp.pipelineVersion} · {cp.idempotencyKey}
                  </p>
                </TableCell>
                <TableCell className="text-xs max-w-[260px]">
                  <p className="font-medium capitalize text-ink-secondary">
                    {cp.strategy.replace(/_/g, ' ')}
                    {cp.overlapMinutes > 0 && ` (${cp.overlapMinutes}m overlap)`}
                  </p>
                  <p className="font-mono text-[11px] text-ink-muted truncate" dir="ltr">
                    {cp.watermarkBefore ?? '—'} → {cp.watermarkCurrent ?? '—'}
                    {cp.watermarkCommitted ? ' · committed' : ' · pending'}
                  </p>
                </TableCell>
                <TableCell align="end" mono className="whitespace-nowrap">
                  <div className="text-ink">{cp.rowsProcessed.toLocaleString()}</div>
                  <div className="text-[11px] text-ink-muted">{cp.rowsDeduplicated.toLocaleString()} dedup</div>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <StatusLabel status={cp.status} />
                  <p className="font-mono text-[10px] text-ink-subtle mt-0.5">
                    {formatDateTime(cp.checkpointAt, locale)}
                  </p>
                </TableCell>
                <TableCell align="end" className="whitespace-nowrap">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busyId === cp.id}
                    onClick={() => void handleResume(cp)}
                  >
                    <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.65} />
                    Resume
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </TableContainer>
  );
}
