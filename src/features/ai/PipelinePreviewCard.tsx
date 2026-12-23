import { useMemo, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  GitBranch,
  GitCompareArrows,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { getComponentById, type ComponentCategory } from '../../server/domain/component-registry';
import { PIPELINE_ROLE_TONES, SEMANTIC_TONES } from '../../shared/ui/semantic-colors';
import { Button } from '../../shared/ui/Button';
import type {
  GraphDiffSummary,
  GraphValidationResult,
  PipelineGraphDef,
} from './types';

interface PreviewNodeData extends Record<string, unknown> {
  label: string;
  componentName: string;
  componentId: string;
  category: ComponentCategory;
  subtitle: string;
  status?: string;
}

type PreviewFlowNode = Node<PreviewNodeData, 'previewNode'>;

function PreviewDagNode({ data }: NodeProps<PreviewFlowNode>) {
  const toneKey = PIPELINE_ROLE_TONES[data.category] ?? 'slate';
  const tone = SEMANTIC_TONES[toneKey];
  const isSource = data.category === 'sources';
  const isDest = data.category === 'destinations';
  const needsSetup = data.status === 'not_configured';

  return (
    <div
      className={`min-w-[168px] max-w-[220px] rounded-[var(--gradian-radius-sm)] border ${
        needsSetup ? 'border-amber-400/80 dark:border-amber-500/60' : 'border-line'
      } bg-surface px-3 py-2 shadow-[0_2px_8px_rgba(16,17,22,0.06)]`}
    >
      {!isSource && (
        <Handle
          type="target"
          position={Position.Left}
          className="!w-2 !h-2 !bg-slate-400 dark:!bg-slate-500 !border-surface"
        />
      )}
      <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-ink-subtle">
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tone.dot}`} aria-hidden="true" />
        <span className="truncate">{data.componentName}</span>
      </div>
      <div className="mt-0.5 text-[12px] font-semibold text-ink truncate" title={data.label}>
        {data.label}
      </div>
      {data.subtitle && (
        <div className="mt-0.5 text-[10px] text-ink-muted font-mono truncate" title={data.subtitle}>
          {data.subtitle}
        </div>
      )}
      {!isDest && (
        <Handle
          type="source"
          position={Position.Right}
          className="!w-2 !h-2 !bg-violet-500 !border-surface"
        />
      )}
    </div>
  );
}

const PREVIEW_NODE_TYPES = {
  previewNode: PreviewDagNode,
};

interface PipelinePreviewCardProps {
  title: string;
  description?: string;
  graph: PipelineGraphDef;
  validation: GraphValidationResult;
  warnings?: string[];
  diff?: GraphDiffSummary;
  mode?: 'create' | 'diff' | 'readonly';
  locale?: 'en' | 'fa';
  equivalenceClaim?: 'full' | 'partial' | 'not_equivalent';
  creating?: boolean;
  createdPipeline?: { id: number; code: string; name: string } | null;
  appliedDiff?: boolean;
  canRevert?: boolean;
  onCreatePipeline?: () => void;
  onModifyWithAi?: () => void;
  onOpenInDesigner?: (pipelineId: number) => void;
  onApplyDiff?: () => void;
  onRevertDiff?: () => void;
  onCancel?: () => void;
}

export function PipelinePreviewCard({
  title,
  description,
  graph,
  validation,
  warnings = [],
  diff,
  mode = 'create',
  locale = 'en',
  equivalenceClaim,
  creating = false,
  createdPipeline = null,
  appliedDiff = false,
  canRevert = false,
  onCreatePipeline,
  onModifyWithAi,
  onOpenInDesigner,
  onApplyDiff,
  onRevertDiff,
  onCancel,
}: PipelinePreviewCardProps) {
  const isFa = locale === 'fa';
  const [showNodeList, setShowNodeList] = useState(false);

  const flowNodes = useMemo<PreviewFlowNode[]>(() => {
    return graph.nodes.map((node, index) => {
      const def = getComponentById(node.componentId);
      const cfg = node.config ?? {};
      const subtitle = String(
        cfg.table
          ? `${cfg.schema ? `${cfg.schema}.` : ''}${cfg.table}`
          : cfg.outputDirectory || cfg.condition || cfg.joinType || cfg.groupKeys || node.componentId,
      );
      return {
        id: node.id,
        type: 'previewNode',
        position: node.position ?? { x: (index % 4) * 240, y: Math.floor(index / 4) * 120 },
        data: {
          label: node.label,
          componentName: def?.name ?? node.componentId,
          componentId: node.componentId,
          category: node.category,
          subtitle,
          status: node.status,
        },
        draggable: false,
        selectable: false,
      };
    });
  }, [graph.nodes]);

  const flowEdges = useMemo<Edge[]>(() => {
    return graph.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.label,
      animated: false,
      style: { stroke: 'var(--gradian-ink-subtle)', strokeWidth: 1.5 },
      labelStyle: { fontSize: 10, fill: 'var(--gradian-ink-muted)' },
    }));
  }, [graph.edges]);

  const errorIssues = validation.issues.filter((i) => i.severity === 'error');
  const warningIssues = validation.issues.filter((i) => i.severity === 'warning');
  const hasBlockingErrors = validation.issues.some(
    (i) =>
      i.code === 'CYCLE_DETECTED' ||
      i.code === 'UNKNOWN_COMPONENT' ||
      i.code === 'DANGLING_EDGE' ||
      i.code === 'SELF_LOOP',
  );

  return (
    <div className="rounded-[var(--gradian-radius-card)] border border-line bg-surface soft-surface-card overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-line-subtle flex flex-wrap items-center justify-between gap-2 bg-surface-subtle">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {mode === 'diff' ? (
              <GitCompareArrows className="w-4 h-4 text-accent-ink shrink-0" strokeWidth={1.75} />
            ) : (
              <Layers className="w-4 h-4 text-accent-ink shrink-0" strokeWidth={1.75} />
            )}
            <h3 className="text-[13px] font-semibold text-ink truncate">{title}</h3>
          </div>
          <p className="mt-0.5 text-[11px] text-ink-muted">
            {graph.nodes.length} {isFa ? 'نود' : 'nodes'} · {graph.edges.length}{' '}
            {isFa ? 'اتصال' : 'edges'}
            {equivalenceClaim && (
              <>
                {' · '}
                <span
                  className={
                    equivalenceClaim === 'full'
                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                      : equivalenceClaim === 'partial'
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : 'text-rose-600 dark:text-rose-400 font-medium'
                  }
                >
                  {equivalenceClaim === 'full'
                    ? isFa
                      ? 'معادل کامل SQL'
                      : 'Full SQL equivalence'
                    : equivalenceClaim === 'partial'
                      ? isFa
                        ? 'معادل جزئی (نیازمند بررسی)'
                        : 'Partial equivalence — review required'
                      : isFa
                        ? 'غیرمعادل — دارای ساختار پشتیبانی‌نشده'
                        : 'Not equivalent — unsupported constructs'}
                </span>
              </>
            )}
            {' · '}
            {validation.valid
              ? isFa
                ? 'DAG معتبر'
                : 'Valid DAG'
              : `${errorIssues.length} ${isFa ? 'خطا' : 'issue(s)'}`}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowNodeList((v) => !v)}
          className="text-[11px] font-medium text-accent-ink hover:underline whitespace-nowrap shrink-0 cursor-pointer"
        >
          {showNodeList
            ? isFa
              ? 'نمایش گراف'
              : 'Show graph'
            : isFa
              ? 'فهرست کامپوننت‌ها'
              : 'Inspect components'}
        </button>
      </div>

      {description && (
        <div className="px-4 py-2 text-[12px] text-ink-secondary border-b border-line-subtle">
          {description}
        </div>
      )}

      {/* Diff summary */}
      {mode === 'diff' && diff && (
        <div className="px-4 py-2.5 border-b border-line-subtle bg-surface-subtle/60 text-[12px] space-y-1.5">
          <div className="font-medium text-ink">{diff.summaryText}</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-muted">
            {diff.addedNodes.map((n) => (
              <span key={`add-${n.id}`} className="text-emerald-600 dark:text-emerald-400 font-mono">
                + {n.label} ({n.componentId})
              </span>
            ))}
            {diff.removedNodes.map((n) => (
              <span key={`rem-${n.id}`} className="text-rose-600 dark:text-rose-400 font-mono">
                − {n.label} ({n.componentId})
              </span>
            ))}
            {diff.modifiedNodes.map((n) => (
              <span key={`mod-${n.id}`} className="text-amber-600 dark:text-amber-400 font-mono">
                ~ {n.label} [{n.changedKeys.join(', ')}]
              </span>
            ))}
          </div>
        </div>
      )}

      {/* DAG Canvas or Component List */}
      {!showNodeList ? (
        <div className="h-[290px] w-full bg-canvas/70" dir="ltr">
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={PREVIEW_NODE_TYPES}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            panOnDrag
            zoomOnScroll
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={18} size={1} color="var(--gradian-line)" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      ) : (
        <div className="max-h-[290px] overflow-auto divide-y divide-line-subtle">
          {graph.nodes.map((node) => {
            const def = getComponentById(node.componentId);
            const tone = SEMANTIC_TONES[PIPELINE_ROLE_TONES[node.category] ?? 'slate'];
            return (
              <div key={node.id} className="px-4 py-2.5 flex items-start justify-between gap-3 text-[12px]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tone.dot}`} />
                    <span className="font-semibold text-ink truncate">{node.label}</span>
                    <span className="font-mono text-[11px] text-ink-subtle">{node.componentId}</span>
                  </div>
                  {node.description && (
                    <p className="text-[11px] text-ink-muted mt-0.5">{node.description}</p>
                  )}
                </div>
                <span className="text-[11px] text-ink-subtle shrink-0 whitespace-nowrap">
                  {def?.name ?? node.componentId}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Warnings / Validation Notes */}
      {(warnings.length > 0 || errorIssues.length > 0 || warningIssues.length > 0) && (
        <div className="px-4 py-2.5 border-t border-line-subtle bg-surface-subtle/50 space-y-1 text-[11px]">
          {errorIssues.slice(0, 4).map((iss, i) => (
            <div key={`err-${i}`} className="flex items-start gap-1.5 text-rose-600 dark:text-rose-400">
              <ShieldAlert className="w-3.5 h-3.5 mt-0.5 shrink-0" strokeWidth={1.75} />
              <span>{iss.message}</span>
            </div>
          ))}
          {warningIssues.slice(0, 3).map((iss, i) => (
            <div key={`warn-${i}`} className="flex items-start gap-1.5 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" strokeWidth={1.75} />
              <span>{iss.message}</span>
            </div>
          ))}
          {warnings.slice(0, 4).map((w, i) => (
            <div key={`aiw-${i}`} className="flex items-start gap-1.5 text-ink-muted">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-500" strokeWidth={1.75} />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Action Footer */}
      {mode !== 'readonly' && (
        <div className="px-4 py-2.5 border-t border-line-subtle flex flex-wrap items-center justify-between gap-2 bg-surface">
          <span className="text-[11px] text-ink-subtle">
            {isFa
              ? 'ذخیره به عنوان پیش‌نویس؛ بدون اجرای خودکار.'
              : 'Saved as draft — never executes automatically.'}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {onCancel && !createdPipeline && !appliedDiff && (
              <Button size="sm" variant="ghost" onClick={onCancel}>
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                {isFa ? 'انصراف' : 'Cancel'}
              </Button>
            )}
            {onModifyWithAi && !createdPipeline && !appliedDiff && (
              <Button size="sm" variant="secondary" onClick={onModifyWithAi}>
                <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                {isFa ? 'ویرایش با AI' : 'Modify with AI'}
              </Button>
            )}
            {mode === 'diff' && !appliedDiff && onApplyDiff && (
              <Button
                size="sm"
                variant="primary"
                disabled={creating || hasBlockingErrors}
                onClick={onApplyDiff}
              >
                {creating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                )}
                {isFa ? 'اعمال تغییرات' : 'Apply Changes'}
              </Button>
            )}
            {mode === 'diff' && appliedDiff && canRevert && onRevertDiff && (
              <Button size="sm" variant="secondary" disabled={creating} onClick={onRevertDiff}>
                <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
                {isFa ? 'بازگردانی نسخه قبل' : 'Revert Previous'}
              </Button>
            )}
            {mode === 'create' && !createdPipeline && onCreatePipeline && (
              <Button
                size="sm"
                variant="primary"
                disabled={creating || hasBlockingErrors}
                onClick={onCreatePipeline}
              >
                {creating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <GitBranch className="w-3.5 h-3.5" strokeWidth={1.7} />
                  </>
                )}
                {isFa ? 'ایجاد پایپ‌لاین' : 'Create Pipeline'}
              </Button>
            )}
            {createdPipeline && onOpenInDesigner && (
              <Button size="sm" variant="primary" onClick={() => onOpenInDesigner(createdPipeline.id)}>
                <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                {isFa ? 'باز کردن در طراح پایپ‌لاین' : 'Open in Designer'}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
