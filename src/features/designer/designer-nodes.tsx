import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  AlertTriangle,
  CheckCircle2,
  MinusCircle,
  Play,
  XCircle,
} from 'lucide-react';
import {
  getComponentById,
  type ComponentCategory,
  type NodeConfigStatus,
} from '../../server/domain/component-registry';
import { ConnectorIcon, ObjectTypeIcon } from '../../shared/ui/ConnectorIcon';
import { PIPELINE_ROLE_TONES, SEMANTIC_TONES } from '../../shared/ui/semantic-colors';
import { CATEGORY_ROLE_LABEL, PipelineComponentIcon } from './component-icons';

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
  connectionName?: string | null;
  connectionType?: string | null;
}

export type DesignerFlowNode = Node<DesignerNodeData, 'etlNode'>;

const STATUS_STYLE: Record<
  NodeConfigStatus,
  { border: string; badge: string; icon: React.ComponentType<{ className?: string; strokeWidth?: number }>; label: string }
> = {
  not_configured: {
    border: 'border-amber-300 dark:border-amber-700',
    badge: 'text-amber-700 dark:text-amber-400',
    icon: AlertTriangle,
    label: 'Not configured',
  },
  configured: {
    border: 'border-line',
    badge: 'text-ink-muted',
    icon: CheckCircle2,
    label: 'Configured',
  },
  running: {
    border: 'border-sky-500 dark:border-sky-400',
    badge: 'text-sky-700 dark:text-sky-300',
    icon: Play,
    label: 'Running',
  },
  succeeded: {
    border: 'border-emerald-500 dark:border-emerald-600',
    badge: 'text-emerald-700 dark:text-emerald-400',
    icon: CheckCircle2,
    label: 'Succeeded',
  },
  failed: {
    border: 'border-red-500 dark:border-red-500',
    badge: 'text-red-700 dark:text-red-400',
    icon: XCircle,
    label: 'Failed',
  },
  warning: {
    border: 'border-amber-500 dark:border-amber-500',
    badge: 'text-amber-700 dark:text-amber-400',
    icon: AlertTriangle,
    label: 'Warning',
  },
  disabled: {
    border: 'border-line border-dashed opacity-60',
    badge: 'text-ink-subtle',
    icon: MinusCircle,
    label: 'Disabled',
  },
};

const ROLE_BORDER_TINT: Record<ComponentCategory, string> = {
  sources: 'border-s-[3px] border-s-blue-500 dark:border-s-blue-400',
  destinations: 'border-s-[3px] border-s-emerald-500 dark:border-s-emerald-400',
  transformations: 'border-s-[3px] border-s-violet-500 dark:border-s-violet-400',
  data_quality: 'border-s-[3px] border-s-teal-500 dark:border-s-teal-400',
  custom_code: 'border-s-[3px] border-s-amber-500 dark:border-s-amber-400',
  utilities: 'border-s-[3px] border-s-slate-400 dark:border-s-slate-500',
};

function EtlNodeComponent({ data, selected }: NodeProps<DesignerFlowNode>) {
  const effectiveStatus: NodeConfigStatus = data.disabled ? 'disabled' : data.status;
  const style = STATUS_STYLE[effectiveStatus] ?? STATUS_STYLE.configured;
  const StatusIcon = style.icon;
  const def = getComponentById(data.componentId);
  const roleTone = SEMANTIC_TONES[PIPELINE_ROLE_TONES[data.category] ?? 'slate'];
  const roleLabel = CATEGORY_ROLE_LABEL[data.category] ?? data.category;
  const isConnectorSource = data.category === 'sources' && Boolean(def?.requiresConnection);
  const isDestination = data.category === 'destinations';
  const tableName = String(data.config.table ?? '').trim();
  const schemaName = String(data.config.schema ?? '').trim();
  const rawObjType = String(data.config.objectType ?? 'table').toLowerCase();
  const isStoredProcedure = rawObjType === 'stored_procedure' || rawObjType === 'procedure';
  const objectTypeLabel = isStoredProcedure
    ? 'Stored Procedure'
    : rawObjType === 'view'
      ? 'View'
      : rawObjType === 'materialized_view'
        ? 'Mat. View'
        : 'Table';
  const isSourceObjectNode = isConnectorSource && Boolean(tableName) && data.config._sourceSetup !== true;
  const paramCount = Array.isArray(data.config.parameters) ? data.config.parameters.length : 0;

  const secondaryLine = isSourceObjectNode
    ? `${schemaName ? `${schemaName}.` : ''}${tableName}`
    : isConnectorSource
      ? 'Select connection & objects'
      : data.componentId === 'tr_join'
        ? `${String(data.config.joinType ?? 'INNER').toUpperCase()} JOIN`
        : data.componentId === 'tr_timeline'
          ? (() => {
              const col = String(data.config.dateColumn ?? '').trim();
              if (!col) return 'Select date column';
              const order = String(data.config.sortOrder ?? 'asc');
              const interval = String(data.config.interval ?? 'none');
              return interval !== 'none'
                ? `${col} · ${order} · ${interval}${data.config.groupByInterval ? ' (grouped)' : ''}`
                : `${col} · ${order}`;
            })()
          : tableName
            ? `${schemaName ? `${schemaName}.` : ''}${tableName}`
            : data.shortDescription ?? data.componentId;

  const driverOrRuntime =
    isSourceObjectNode && isStoredProcedure
      ? `${paramCount} param${paramCount === 1 ? '' : 's'}`
      : isSourceObjectNode && data.config.driver
        ? String(data.config.driver)
        : data.runtimeKey;

  const loadStrategyLabel = (() => {
    if (!isSourceObjectNode || isStoredProcedure) return null;
    const mode = String(data.config.extractionMode ?? 'full');
    const win = String(data.config.loadWindow ?? '');
    if (mode === 'custom_sql') return 'SQL';
    if (mode === 'date_range') return 'Inc · Range';
    if (mode === 'incremental') {
      if (win === 'current_year') return 'Inc · Year';
      if (win === 'last_3_months') return 'Inc · 3m';
      if (win === 'last_6_months') return 'Inc · 6m';
      if (win === 'last_30_days') return 'Inc · 30d';
      if (win === 'custom_range') return 'Inc · Range';
      return 'Inc';
    }
    return 'Full';
  })();

  const tooltip = isSourceObjectNode
    ? `${schemaName ? `${schemaName}.` : ''}${tableName} (${objectTypeLabel})${loadStrategyLabel ? ` · ${loadStrategyLabel}` : ''}${data.connectionName ? ` · ${data.connectionName}` : ''}${data.config.database ? ` · ${String(data.config.database)}` : ''}`
    : undefined;

  return (
    <div
      title={tooltip}
      className={`w-[196px] rounded-[11px] border bg-surface soft-surface-card transition-all ${
        style.border
      } ${ROLE_BORDER_TINT[data.category] ?? ''} ${
        selected
          ? 'ring-2 ring-violet-500/70 border-[var(--gradian-primary-border)] shadow-md'
          : 'hover:border-[var(--gradian-primary-border)] hover:shadow-md'
      }`}
    >
      {data.hasInputs && (
        <Handle
          type="target"
          position={Position.Left}
          className="!w-2 !h-2 !bg-violet-600 !border-2 !border-white dark:!border-slate-900"
        />
      )}

      {/* Role indicator strip */}
      <div className="px-2.5 pt-1.5 pb-0.5 flex items-center justify-between gap-1.5">
        <span
          className={`inline-flex items-center gap-1 text-[9.5px] font-semibold uppercase tracking-wide ${roleTone.iconColor}`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${roleTone.dot}`} aria-hidden="true" />
          {roleLabel}
        </span>
        {(isSourceObjectNode || (isDestination && tableName)) && (
          <span className="inline-flex items-center gap-0.5 text-[9.5px] font-medium text-ink-muted shrink-0">
            <ObjectTypeIcon objectType={rawObjType} className="w-2.5 h-2.5" />
            {objectTypeLabel === 'Stored Procedure' ? 'SP' : objectTypeLabel}
          </span>
        )}
      </div>

      <div className="px-2.5 pb-1.5 flex items-start gap-2">
        {data.connectionType ? (
          <ConnectorIcon type={data.connectionType} className="w-5 h-5 mt-0.5 shrink-0" />
        ) : (
          <PipelineComponentIcon
            componentId={data.componentId}
            category={data.category}
            size="sm"
            className="mt-0.5 shrink-0"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-[11.5px] font-semibold text-ink truncate leading-tight">
            {data.label}
          </p>
          <p
            className="text-[10px] text-ink-muted line-clamp-1 mt-0.5 font-mono"
            title={secondaryLine}
          >
            {secondaryLine}
          </p>
          {data.connectionName && (
            <p
              className="text-[9.5px] text-ink-subtle truncate mt-0.5"
              title={data.connectionName}
            >
              {data.connectionName}
            </p>
          )}
        </div>
      </div>

      <div className="px-2.5 py-1 border-t border-line-subtle flex items-center justify-between gap-1.5 text-[9.5px]">
        <span className={`inline-flex items-center gap-1 font-medium ${style.badge}`}>
          <StatusIcon className="w-2.5 h-2.5 shrink-0" strokeWidth={1.75} />
          {isSourceObjectNode && effectiveStatus === 'configured' ? 'Ready' : style.label}
        </span>
        {loadStrategyLabel ? (
          <span
            className={`px-1 py-0.25 rounded font-semibold uppercase tracking-wide shrink-0 ${
              loadStrategyLabel === 'Full'
                ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                : loadStrategyLabel === 'SQL'
                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                  : 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300'
            }`}
          >
            {loadStrategyLabel}
          </span>
        ) : driverOrRuntime ? (
          <span className="font-mono uppercase text-ink-subtle truncate max-w-[82px]">
            {driverOrRuntime}
          </span>
        ) : null}
      </div>

      {(data.lastRunInfo || data.errorMessage) && (
        <div
          className={`px-2.5 py-1 border-t border-line-subtle text-[9.5px] truncate ${
            data.errorMessage
              ? 'text-red-600 dark:text-red-400'
              : 'text-ink-muted font-mono tabular-nums'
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
          className="!w-2 !h-2 !bg-violet-600 !border-2 !border-white dark:!border-slate-900"
        />
      )}
    </div>
  );
}

export const EtlNode = memo(EtlNodeComponent);

export const DESIGNER_NODE_TYPES = {
  etlNode: EtlNode,
};
