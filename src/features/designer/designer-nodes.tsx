import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  Activity,
  AlertTriangle,
  Archive,
  Bell,
  CheckCircle2,
  Code2,
  Database,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  Filter,
  GitBranch,
  HardDrive,
  Layers,
  MinusCircle,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Table,
  XCircle,
  Zap,
} from 'lucide-react';
import type { ComponentCategory, NodeConfigStatus } from '../../server/domain/component-registry';

export interface DesignerNodeData extends Record<string, unknown> {
  componentId: string;
  label: string;
  category: ComponentCategory;
  shortDescription?: string;
  config: Record<string, unknown>;
  disabled?: boolean;
  status: NodeConfigStatus;
  lastRunInfo?: string | null;
  errorMessage?: string | null;
  hasInputs: boolean;
  hasOutputs: boolean;
  runtimeKey?: string;
}

export type DesignerFlowNode = Node<DesignerNodeData, 'etlNode'>;

const CATEGORY_ICON: Record<ComponentCategory, React.ComponentType<{ className?: string }>> = {
  sources: Database,
  transformations: Sparkles,
  data_quality: ShieldCheck,
  custom_code: Code2,
  destinations: HardDrive,
  utilities: Archive,
};

const COMPONENT_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  src_sqlserver: Database,
  src_postgresql: Database,
  src_mysql: Database,
  src_clickhouse: Database,
  src_duckdb: Zap,
  src_parquet: Layers,
  src_csv: FileText,
  src_json: FileJson,
  src_excel: FileSpreadsheet,
  tr_polars: Zap,
  tr_duckdb_sql: Table,
  tr_pyarrow: Layers,
  tr_pandas: Table,
  tr_filter_rows: Filter,
  tr_join: GitBranch,
  dq_error_classify: ShieldAlert,
  code_python: FileCode2,
  code_sql: Code2,
  util_notify: Bell,
  util_checkpoint: Activity,
  util_quarantine_sink: Archive,
};

const STATUS_STYLE: Record<
  NodeConfigStatus,
  { border: string; badge: string; text: string; icon: React.ComponentType<{ className?: string }>; label: string }
> = {
  not_configured: {
    border: 'border-amber-300 dark:border-amber-700',
    badge: 'text-amber-700 dark:text-amber-400',
    text: 'text-amber-700 dark:text-amber-400',
    icon: AlertTriangle,
    label: 'Not configured',
  },
  configured: {
    border: 'border-slate-300 dark:border-slate-700',
    badge: 'text-slate-600 dark:text-slate-300',
    text: 'text-slate-600 dark:text-slate-400',
    icon: CheckCircle2,
    label: 'Configured',
  },
  running: {
    border: 'border-sky-500 dark:border-sky-400',
    badge: 'text-sky-700 dark:text-sky-300',
    text: 'text-sky-700 dark:text-sky-400',
    icon: Play,
    label: 'Running',
  },
  succeeded: {
    border: 'border-emerald-500 dark:border-emerald-600',
    badge: 'text-emerald-700 dark:text-emerald-400',
    text: 'text-emerald-700 dark:text-emerald-400',
    icon: CheckCircle2,
    label: 'Succeeded',
  },
  failed: {
    border: 'border-red-500 dark:border-red-500',
    badge: 'text-red-700 dark:text-red-400',
    text: 'text-red-700 dark:text-red-400',
    icon: XCircle,
    label: 'Failed',
  },
  warning: {
    border: 'border-amber-500 dark:border-amber-500',
    badge: 'text-amber-700 dark:text-amber-400',
    text: 'text-amber-700 dark:text-amber-400',
    icon: AlertTriangle,
    label: 'Warning',
  },
  disabled: {
    border: 'border-slate-200 dark:border-slate-800 border-dashed opacity-60',
    badge: 'text-slate-400 dark:text-slate-500',
    text: 'text-slate-400 dark:text-slate-500',
    icon: MinusCircle,
    label: 'Disabled',
  },
};

function EtlNodeComponent({ data, selected }: NodeProps<DesignerFlowNode>) {
  const effectiveStatus: NodeConfigStatus = data.disabled ? 'disabled' : data.status;
  const style = STATUS_STYLE[effectiveStatus] ?? STATUS_STYLE.configured;
  const StatusIcon = style.icon;
  const CompIcon = COMPONENT_ICON_MAP[data.componentId] ?? CATEGORY_ICON[data.category] ?? Database;

  return (
    <div
      className={`w-[232px] rounded-xl border bg-white dark:bg-slate-900 shadow-sm transition-shadow ${
        style.border
      } ${selected ? 'ring-2 ring-violet-600/80 shadow-md' : 'hover:shadow-md'}`}
    >
      {data.hasInputs && (
        <Handle
          type="target"
          position={Position.Left}
          className="!w-2.5 !h-2.5 !bg-violet-600 !border-2 !border-white dark:!border-slate-900"
        />
      )}

      <div className="px-3.5 py-2.5 flex items-start gap-2.5">
        <div className="mt-0.5 p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 shrink-0">
          <CompIcon className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {data.label}
            </p>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
            {data.shortDescription ?? data.componentId}
          </p>
        </div>
      </div>

      <div className="px-3.5 py-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[10px]">
        <span className={`inline-flex items-center gap-1 font-medium ${style.badge}`}>
          <StatusIcon className="w-3 h-3 shrink-0" />
          {style.label}
        </span>
        {data.runtimeKey && (
          <span className="font-mono uppercase text-slate-400 dark:text-slate-500">
            {data.runtimeKey}
          </span>
        )}
      </div>

      {(data.lastRunInfo || data.errorMessage) && (
        <div
          className={`px-3.5 py-1.5 border-t border-slate-100 dark:border-slate-800 text-[10px] truncate ${
            data.errorMessage ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400 font-mono tabular-nums'
          }`}
          title={data.errorMessage ?? data.lastRunInfo ?? ''}
        >
          {data.errorMessage ?? data.lastRunInfo}
        </div>
      )}

      {data.hasOutputs && (
        <Handle
          type="source"
          position={Position.Right}
          className="!w-2.5 !h-2.5 !bg-violet-600 !border-2 !border-white dark:!border-slate-900"
        />
      )}
    </div>
  );
}

export const EtlNode = memo(EtlNodeComponent);

export const DESIGNER_NODE_TYPES = {
  etlNode: EtlNode,
};
