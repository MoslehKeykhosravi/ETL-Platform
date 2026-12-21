import { useEffect, useState } from 'react';
import { CalendarRange, ShieldAlert, TerminalSquare } from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { DEMO_EXECUTIONS, DEMO_PIPELINES } from '../../shared/api/demo-seed';
import { DEMO_NODE_EXECUTIONS } from '../../shared/api/demo-seed-enterprise';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime, formatDuration, formatNumber } from '../../shared/lib/format';
import type { NodeExecutionDTO } from '../../shared/types/enterprise';
import type { ExecutionDTO, PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Drawer } from '../../shared/ui/Dialog';
import { Panel } from '../../shared/ui/Panel';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { BackfillModal } from '../pipelines/BackfillModal';
import { CdcStreamsSection } from './CdcStreamsSection';
import { CheckpointsSection } from './CheckpointsSection';

export function ExecutionsPage() {
  const { isLiveMode, locale, globalSearch, navigate, t } = useApp();
  const [nodeExecs, setNodeExecs] = useState<NodeExecutionDTO[]>([]);
  const [activeTab, setActiveTab] = useState<'runs' | 'checkpoints' | 'cdc'>('runs');
  const [executions, setExecutions] = useState<ExecutionDTO[]>([]);
  const [pipelines, setPipelines] = useState<PipelineDTO[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<ExecutionDTO | null>(null);
  const [backfillOpen, setBackfillOpen] = useState(false);

  const load = () => {
    if (!isLiveMode) {
      setExecutions(DEMO_EXECUTIONS);
      setPipelines(DEMO_PIPELINES);
      return;
    }
    Promise.all([
      apiRequest<{ executions: ExecutionDTO[] }>('/executions'),
      apiRequest<{ pipelines: PipelineDTO[] }>('/pipelines'),
    ])
      .then(([eRes, pRes]) => {
        setExecutions(eRes.executions);
        setPipelines(pRes.pipelines);
      })
      .catch(() => {
        setExecutions([]);
        setPipelines([]);
      });
  };

  useEffect(() => {
    load();
  }, [isLiveMode]);

  const filtered = executions.filter((e) => {
    if (statusFilter !== 'all' && e.status !== statusFilter) return false;
    const q = globalSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      e.executionCode.toLowerCase().includes(q) ||
      (e.pipelineCode ?? '').toLowerCase().includes(q) ||
      (e.pipelineName ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t.nav.executions}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Persisted execution instances, checkpoints, row reconciliation, and CDC log readers.
          </p>
        </div>
        <Button variant="primary" onClick={() => setBackfillOpen(true)}>
          <CalendarRange className="w-4 h-4" />
          Historical Backfill
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
          {[
            { id: 'runs', label: 'Execution Runs' },
            { id: 'checkpoints', label: 'Checkpoints & Recovery' },
            { id: 'cdc', label: 'CDC Log Readers' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as 'runs' | 'checkpoints' | 'cdc')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'runs' && (
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-fit">
            {['all', 'queued', 'running', 'succeeded', 'partially_succeeded', 'failed'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer capitalize ${
                  statusFilter === s
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      {activeTab === 'checkpoints' ? (
        <CheckpointsSection />
      ) : activeTab === 'cdc' ? (
        <CdcStreamsSection pipelines={pipelines} />
      ) : (
        <>
          <Panel>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="text-start font-medium px-5 py-3">Execution</th>
                <th className="text-start font-medium px-3 py-3">Pipeline / Stage</th>
                <th className="text-start font-medium px-3 py-3">Trigger</th>
                <th className="text-start font-medium px-3 py-3">Status</th>
                <th className="text-end font-medium px-3 py-3">Extracted</th>
                <th className="text-end font-medium px-3 py-3">Loaded</th>
                <th className="text-end font-medium px-5 py-3">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-xs text-slate-500">
                    {t.common.noResults}
                  </td>
                </tr>
              ) : (
                filtered.map((exe) => (
                  <tr
                    key={exe.id}
                    onClick={() => {
                      setSelected(exe);
                      if (!isLiveMode) {
                        setNodeExecs(DEMO_NODE_EXECUTIONS);
                      } else {
                        apiRequest<{ nodes: NodeExecutionDTO[] }>(`/executions/${exe.id}/nodes`)
                          .then((res) => setNodeExecs(res.nodes))
                          .catch(() => setNodeExecs([]));
                      }
                    }}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                  >
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {exe.executionCode}
                    </td>
                    <td className="px-3 py-3.5">
                      <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        {exe.pipelineName ?? exe.pipelineCode}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono">{exe.currentStage}</p>
                    </td>
                    <td className="px-3 py-3.5 text-xs text-slate-600 dark:text-slate-400">
                      {exe.triggerType} · {exe.workerId ?? 'unassigned'}
                    </td>
                    <td className="px-3 py-3.5">
                      <StatusLabel status={exe.status} />
                    </td>
                    <td className="px-3 py-3.5 text-end font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNumber(exe.rowsExtracted, locale)}
                    </td>
                    <td className="px-3 py-3.5 text-end font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNumber(exe.rowsLoaded, locale)}
                    </td>
                    <td className="px-5 py-3.5 text-end font-mono text-xs tabular-nums text-slate-500">
                      {formatDuration(exe.durationMs)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>
        </>
      )}

      <Drawer
        open={Boolean(selected)}
        title={selected?.executionCode ?? ''}
        subtitle={selected?.pipelineName}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <div className="space-y-5 text-xs">
            <StatusLabel status={selected.status} />
            <dl className="grid grid-cols-2 gap-4">
              <div>
                <dt className="text-slate-500">Started</dt>
                <dd className="font-mono mt-0.5 text-slate-900 dark:text-slate-100">
                  {formatDateTime(selected.startedAt, locale)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Duration</dt>
                <dd className="font-mono mt-0.5 text-slate-900 dark:text-slate-100">
                  {formatDuration(selected.durationMs)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Watermark Before</dt>
                <dd className="font-mono mt-0.5 text-slate-900 dark:text-slate-100">
                  {selected.watermarkBefore ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Watermark After</dt>
                <dd className="font-mono mt-0.5 text-slate-900 dark:text-slate-100">
                  {selected.watermarkAfter ?? 'Uncommitted'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Extracted / Loaded / Rejected</dt>
                <dd className="font-mono tabular-nums mt-0.5 text-slate-900 dark:text-slate-100">
                  {formatNumber(selected.rowsExtracted, locale)} / {formatNumber(selected.rowsLoaded, locale)} /{' '}
                  {formatNumber(selected.rowsRejected, locale)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Retries / Worker</dt>
                <dd className="font-mono mt-0.5 text-slate-900 dark:text-slate-100">
                  {selected.retryNumber} · {selected.workerId ?? 'Awaiting worker'}
                </dd>
              </div>
            </dl>
            {selected.errorMessage && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 text-red-700 dark:text-red-300">
                <p className="font-medium">Failure Detail</p>
                <p className="mt-1 font-mono text-[11px]">{selected.errorMessage}</p>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => navigate('quarantine')}>
                <ShieldAlert className="w-3.5 h-3.5" />
                Inspect Quarantined Rows
              </Button>
              <Button size="sm" variant="secondary" onClick={() => navigate('monitoring')}>
                <TerminalSquare className="w-3.5 h-3.5" />
                Open Filtered Logs
              </Button>
            </div>

            {nodeExecs.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                  Node-Level Execution Timeline
                </h3>
                <div className="space-y-2">
                  {nodeExecs.map((ne) => (
                    <div
                      key={ne.id}
                      onClick={() => navigate('monitoring')}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 hover:border-violet-400 cursor-pointer space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-800 dark:text-slate-200">{ne.nodeLabel}</span>
                        <StatusLabel status={ne.status} />
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                        <span>in: {formatNumber(ne.inputRows, locale)}</span>
                        <span>out: {formatNumber(ne.outputRows, locale)}</span>
                        <span className={ne.rejectedRows > 0 ? 'text-red-600' : ''}>
                          rej: {formatNumber(ne.rejectedRows, locale)}
                        </span>
                        <span>{formatDuration(ne.durationMs)}</span>
                        {ne.throughputRowsPerSec && <span>{formatNumber(ne.throughputRowsPerSec, locale)} r/s</span>}
                      </div>
                      {ne.warningMessage && (
                        <p className="text-[10px] text-amber-700 dark:text-amber-400">{ne.warningMessage}</p>
                      )}
                      {ne.errorMessage && (
                        <p className="text-[10px] text-red-700 dark:text-red-400">{ne.errorMessage}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Drawer>

      <BackfillModal
        open={backfillOpen}
        pipeline={null}
        pipelines={pipelines}
        onClose={() => setBackfillOpen(false)}
        onQueued={() => load()}
      />
    </div>
  );
}
