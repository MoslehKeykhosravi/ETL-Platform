import type { ComponentType } from 'react';
import {
  Activity,
  ArchiveX,
  ArrowDownUp,
  Bell,
  Braces,
  CalendarClock,
  CalendarRange,
  CheckCheck,
  CheckSquare,
  Code2,
  Columns3,
  CopyCheck,
  Cpu,
  Database,
  DatabaseZap,
  Eraser,
  FileCode2,
  FileJson2,
  FileOutput,
  FileSpreadsheet,
  FileText,
  Filter,
  Fingerprint,
  FunctionSquare,
  GanttChart,
  GitBranch,
  GitMerge,
  Grid2x2,
  HardDrive,
  HardDriveDownload,
  Hash,
  KeyRound,
  Layers,
  Link2,
  ListChecks,
  ListFilter,
  Package,
  PanelTop,
  PencilLine,
  Regex,
  Replace,
  Rows3,
  ShieldAlert,
  ShieldCheck,
  Sigma,
  SlidersHorizontal,
  Sparkles,
  Split,
  Table2,
  Terminal,
  Type,
  Workflow,
  Zap,
} from 'lucide-react';
import { getComponentById, type ComponentCategory } from '../../server/domain/component-registry';
import { ConnectorIcon } from '../../shared/ui/ConnectorIcon';

/**
 * Shared component icon mapping aligned with the Meridian sidebar's lucide-react
 * outline icon system (strokeWidth={1.65}, rounded-lg tinted containers).
 * No emojis, filled glyphs, or text acronym badges are used.
 */
type IconComp = ComponentType<{ className?: string; strokeWidth?: number }>;

export const COMPONENT_ICON_MAP: Record<string, IconComp> = {
  // Sources
  src_sqlserver: Database,
  src_postgresql: Database,
  src_mysql: Database,
  src_clickhouse: Database,
  src_duckdb: Layers,
  src_parquet: FileSpreadsheet,
  src_csv: FileText,
  src_json: FileJson2,
  src_excel: Table2,

  // Transformations
  tr_polars: Zap,
  tr_duckdb_sql: Layers,
  tr_pyarrow: Cpu,
  tr_pandas: Table2,
  tr_python_transform: Terminal,
  tr_select_columns: Columns3,
  tr_rename_columns: PencilLine,
  tr_filter_rows: Filter,
  tr_sort: ArrowDownUp,
  tr_drop_duplicates: CopyCheck,
  tr_cast_types: Replace,
  tr_calc_column: FunctionSquare,
  tr_join: GitMerge,
  tr_union: GitBranch,
  tr_aggregate: Sigma,
  tr_group_by: Rows3,
  tr_pivot: Grid2x2,
  tr_unpivot: PanelTop,
  tr_fill_nulls: Eraser,
  tr_string_ops: Type,
  tr_date_ops: CalendarClock,
  tr_conditional: Split,
  tr_window: SlidersHorizontal,
  tr_timeline: GanttChart,

  // Data Quality
  dq_schema: ListChecks,
  dq_dtype: Hash,
  dq_not_null: CheckSquare,
  dq_unique: Fingerprint,
  dq_pk: KeyRound,
  dq_fk: Link2,
  dq_accepted: ListFilter,
  dq_range: SlidersHorizontal,
  dq_length: Type,
  dq_regex: Regex,
  dq_date: CalendarRange,
  dq_duplicate: CopyCheck,
  dq_ref_integrity: CheckCheck,
  dq_custom_sql: FileCode2,
  dq_custom_python: Terminal,
  dq_error_classify: ShieldAlert,

  // Custom Code
  code_python: Code2,
  code_sql: FileCode2,
  code_polars_expr: Braces,
  code_package: Package,

  // Destinations
  dst_parquet: HardDriveDownload,
  dst_csv: FileOutput,
  dst_clickhouse: DatabaseZap,
  dst_sqlserver: DatabaseZap,
  dst_postgresql: DatabaseZap,
  dst_mysql: DatabaseZap,
  dst_duckdb: DatabaseZap,

  // Utilities
  util_quarantine_sink: ArchiveX,
  util_checkpoint: Activity,
  util_notify: Bell,
};

export const CATEGORY_ICON_MAP: Record<ComponentCategory, IconComp> = {
  sources: Database,
  transformations: Sparkles,
  data_quality: ShieldCheck,
  custom_code: Code2,
  destinations: HardDrive,
  utilities: Workflow,
};

export const CATEGORY_BADGE_STYLE: Record<ComponentCategory, string> = {
  sources: 'bg-blue-50 text-blue-700 border border-blue-200/80 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30',
  transformations: 'bg-violet-50 text-violet-700 border border-violet-200/80 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
  data_quality: 'bg-teal-50 text-teal-700 border border-teal-200/80 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30',
  custom_code: 'bg-amber-50 text-amber-700 border border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  destinations: 'bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  utilities: 'bg-surface-muted text-ink-muted border border-line',
};

export const CATEGORY_ROLE_LABEL: Record<ComponentCategory, string> = {
  sources: 'Source',
  transformations: 'Transformation',
  data_quality: 'Data Quality',
  custom_code: 'Custom Code',
  destinations: 'Destination',
  utilities: 'Utility',
};

export function getComponentIcon(
  componentId: string,
  category?: ComponentCategory,
): IconComp {
  if (COMPONENT_ICON_MAP[componentId]) return COMPONENT_ICON_MAP[componentId];
  const def = getComponentById(componentId);
  const resolvedCategory = category ?? def?.category ?? 'utilities';
  return CATEGORY_ICON_MAP[resolvedCategory] ?? Workflow;
}

export function getConnectorKeyForComponent(
  componentId: string,
  category?: ComponentCategory,
): string | null {
  const def = getComponentById(componentId);
  const cat = category ?? def?.category;
  if (def?.connectionType) return def.connectionType;
  if (cat === 'sources' && componentId.startsWith('src_')) return componentId.slice(4);
  if (cat === 'destinations' && componentId.startsWith('dst_')) return componentId.slice(4);
  return null;
}

interface PipelineComponentIconProps {
  componentId: string;
  category?: ComponentCategory;
  size?: 'xs' | 'sm' | 'md';
  preferConnectorBadge?: boolean;
  className?: string;
}

/**
 * Renders the canonical icon for any pipeline component across the palette,
 * canvas nodes, configuration panel headers, menus, and execution previews.
 */
export function PipelineComponentIcon({
  componentId,
  category,
  size = 'md',
  preferConnectorBadge = true,
  className = '',
}: PipelineComponentIconProps) {
  const def = getComponentById(componentId);
  const resolvedCategory: ComponentCategory = category ?? def?.category ?? 'utilities';
  const connectorKey = preferConnectorBadge
    ? getConnectorKeyForComponent(componentId, resolvedCategory)
    : null;

  const boxSize = size === 'xs' ? 'w-5 h-5' : size === 'sm' ? 'w-6 h-6' : 'w-7 h-7';
  const iconSize = size === 'xs' ? 'w-3 h-3' : size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';

  if (connectorKey) {
    return (
      <ConnectorIcon
        type={connectorKey}
        className={`${boxSize} ${className}`}
        strokeWidth={1.65}
      />
    );
  }

  const Icon = getComponentIcon(componentId, resolvedCategory);
  return (
    <span
      className={`inline-flex items-center justify-center rounded-lg shrink-0 ${boxSize} ${CATEGORY_BADGE_STYLE[resolvedCategory]} ${className}`}
      aria-hidden="true"
    >
      <Icon className={iconSize} strokeWidth={1.65} />
    </span>
  );
}
