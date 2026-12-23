/**
 * Pure, browser-safe Visual Pipeline Designer graph model, starter blueprints,
 * validation diagnostics, and metadata compiler.
 * Zero React or Node.js imports so both client UI and unit tests share one source of truth.
 */

export type DesignerNodeKind =
  | 'source'
  | 'extract'
  | 'transform'
  | 'timeline'
  | 'quality_gate'
  | 'destination'
  | 'schedule';

export interface DesignerNode {
  id: string;
  kind: DesignerNodeKind;
  label: string;
  x: number;
  y: number;
  config: Record<string, string | number | boolean>;
}

export interface DesignerEdge {
  id: string;
  from: string;
  to: string;
}

export interface PipelineGraph {
  code: string;
  name: string;
  description: string;
  environment: 'development' | 'test' | 'staging' | 'production';
  nodes: DesignerNode[];
  edges: DesignerEdge[];
}

export interface GraphDiagnostic {
  level: 'error' | 'warning';
  code: string;
  message: string;
  nodeId?: string;
}

export interface CompiledPipelinePayload {
  code: string;
  name: string;
  description: string;
  pipelineType:
    | 'full'
    | 'incremental'
    | 'cdc'
    | 'snapshot'
    | 'file'
    | 'api'
    | 'transformation'
    | 'validation'
    | 'replication';
  environment: 'development' | 'test' | 'staging' | 'production';
  sourceTable: string;
  destinationTable: string;
  extractionStrategy:
    | 'full'
    | 'watermark'
    | 'composite_watermark'
    | 'key_range'
    | 'time_window'
    | 'cdc'
    | 'snapshot';
  watermarkColumn: string | null;
  primaryKeyColumn: string | null;
  loadStrategy:
    | 'append'
    | 'truncate_reload'
    | 'replace'
    | 'upsert'
    | 'merge'
    | 'partition_replace'
    | 'time_window_replace'
    | 'scd1'
    | 'scd2';
  batchSize: number;
  parallelism: number;
  scheduleCron: string | null;
  tags: string[];
}

export interface DesignerBlueprint {
  id: string;
  titleEn: string;
  titleFa: string;
  summary: string;
  graph: PipelineGraph;
}

export const CANVAS_BOUNDS = {
  minX: 20,
  minY: 20,
  maxX: 860,
  maxY: 310,
} as const;

export function clampNodePosition(x: number, y: number): { x: number; y: number } {
  const safeX = Number.isFinite(x) ? Math.round(x) : CANVAS_BOUNDS.minX;
  const safeY = Number.isFinite(y) ? Math.round(y) : CANVAS_BOUNDS.minY;
  return {
    x: Math.min(CANVAS_BOUNDS.maxX, Math.max(CANVAS_BOUNDS.minX, safeX)),
    y: Math.min(CANVAS_BOUNDS.maxY, Math.max(CANVAS_BOUNDS.minY, safeY)),
  };
}

export const DESIGNER_BLUEPRINTS: readonly DesignerBlueprint[] = [
  {
    id: 'incremental-watermark',
    titleEn: 'Incremental Watermark',
    titleFa: 'استخراج افزایشی',
    summary: 'SQL Server source → watermark extract → Polars normalize → quality check → ClickHouse upsert.',
    graph: {
      code: 'SALES_INC_DAG',
      name: 'Sales Orders Incremental',
      description: 'Incremental watermark load with primary-key upsert and quality gate.',
      environment: 'development',
      nodes: [
        {
          id: 'src-1',
          kind: 'source',
          label: 'SQL Source Table',
          x: 24,
          y: 88,
          config: { table: 'dbo.SalesOrders', engine: 'sqlserver' },
        },
        {
          id: 'ext-1',
          kind: 'extract',
          label: 'Watermark Extract',
          x: 232,
          y: 88,
          config: {
            strategy: 'watermark',
            watermarkColumn: 'updated_at',
            primaryKeyColumn: 'order_id',
            batchSize: 50000,
            parallelism: 2,
          },
        },
        {
          id: 'trn-1',
          kind: 'transform',
          label: 'Normalize & Dedupe',
          x: 440,
          y: 88,
          config: { operation: 'deduplicate_by_pk', engine: 'polars' },
        },
        {
          id: 'dq-1',
          kind: 'quality_gate',
          label: 'Null & Schema Gate',
          x: 648,
          y: 88,
          config: { rule: 'not_null(order_id, updated_at)', onFailure: 'block_pipeline' },
        },
        {
          id: 'dst-1',
          kind: 'destination',
          label: 'ClickHouse Target',
          x: 856,
          y: 88,
          config: { table: 'analytics.sales_orders', loadStrategy: 'upsert' },
        },
        {
          id: 'sch-1',
          kind: 'schedule',
          label: 'Hourly Schedule',
          x: 24,
          y: 232,
          config: { cron: '0 * * * *', orchestrator: 'airflow' },
        },
      ],
      edges: [
        { id: 'e-1', from: 'src-1', to: 'ext-1' },
        { id: 'e-2', from: 'ext-1', to: 'trn-1' },
        { id: 'e-3', from: 'trn-1', to: 'dq-1' },
        { id: 'e-4', from: 'dq-1', to: 'dst-1' },
        { id: 'e-5', from: 'sch-1', to: 'ext-1' },
      ],
    },
  },
  {
    id: 'cdc-replication',
    titleEn: 'CDC Stream',
    titleFa: 'جریان CDC',
    summary: 'Source CDC capture → deduplication transform → target merge load.',
    graph: {
      code: 'ORDERS_CDC_DAG',
      name: 'Orders CDC Replication',
      description: 'Change data capture replication keeping target table synchronized by primary key.',
      environment: 'staging',
      nodes: [
        {
          id: 'src-1',
          kind: 'source',
          label: 'CDC Source Table',
          x: 40,
          y: 132,
          config: { table: 'dbo.OrderEvents', engine: 'sqlserver' },
        },
        {
          id: 'ext-1',
          kind: 'extract',
          label: 'CDC Log Reader',
          x: 290,
          y: 132,
          config: {
            strategy: 'cdc',
            watermarkColumn: '',
            primaryKeyColumn: 'event_id',
            batchSize: 25000,
            parallelism: 4,
          },
        },
        {
          id: 'trn-1',
          kind: 'transform',
          label: 'Cast & Order LSN',
          x: 540,
          y: 132,
          config: { operation: 'order_by_lsn', engine: 'polars' },
        },
        {
          id: 'dst-1',
          kind: 'destination',
          label: 'ClickHouse Merge',
          x: 790,
          y: 132,
          config: { table: 'analytics.order_events', loadStrategy: 'merge' },
        },
      ],
      edges: [
        { id: 'e-1', from: 'src-1', to: 'ext-1' },
        { id: 'e-2', from: 'ext-1', to: 'trn-1' },
        { id: 'e-3', from: 'trn-1', to: 'dst-1' },
      ],
    },
  },
  {
    id: 'daily-snapshot',
    titleEn: 'Daily Snapshot',
    titleFa: 'اسنپ‌شات روزانه',
    summary: 'Full table read → quality row-count check → replace load on daily cron.',
    graph: {
      code: 'DIM_PROD_SNAP',
      name: 'Products Daily Snapshot',
      description: 'Nightly full snapshot replacement for compact dimension tables.',
      environment: 'development',
      nodes: [
        {
          id: 'src-1',
          kind: 'source',
          label: 'Products Table',
          x: 40,
          y: 88,
          config: { table: 'dbo.DimProducts', engine: 'postgresql' },
        },
        {
          id: 'ext-1',
          kind: 'extract',
          label: 'Full Extract',
          x: 290,
          y: 88,
          config: {
            strategy: 'full',
            watermarkColumn: '',
            primaryKeyColumn: 'product_id',
            batchSize: 100000,
            parallelism: 1,
          },
        },
        {
          id: 'dq-1',
          kind: 'quality_gate',
          label: 'Row Count Check',
          x: 540,
          y: 88,
          config: { rule: 'row_count > 0', onFailure: 'warn' },
        },
        {
          id: 'dst-1',
          kind: 'destination',
          label: 'Warehouse Dimension',
          x: 790,
          y: 88,
          config: { table: 'analytics.dim_products', loadStrategy: 'replace' },
        },
        {
          id: 'sch-1',
          kind: 'schedule',
          label: 'Nightly 02:00 UTC',
          x: 40,
          y: 232,
          config: { cron: '0 2 * * *', orchestrator: 'airflow' },
        },
      ],
      edges: [
        { id: 'e-1', from: 'src-1', to: 'ext-1' },
        { id: 'e-2', from: 'ext-1', to: 'dq-1' },
        { id: 'e-3', from: 'dq-1', to: 'dst-1' },
        { id: 'e-4', from: 'sch-1', to: 'ext-1' },
      ],
    },
  },
];

export function cloneBlueprintGraph(blueprintId: string): PipelineGraph {
  const found = DESIGNER_BLUEPRINTS.find((bp) => bp.id === blueprintId) ?? DESIGNER_BLUEPRINTS[0]!;
  return {
    ...found.graph,
    nodes: found.graph.nodes.map((node) => ({ ...node, config: { ...node.config } })),
    edges: found.graph.edges.map((edge) => ({ ...edge })),
  };
}

export function detectGraphCycle(nodes: readonly DesignerNode[], edges: readonly DesignerEdge[]): boolean {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const adjacency = new Map<string, string[]>();
  for (const id of nodeIds) {
    adjacency.set(id, []);
  }
  for (const edge of edges) {
    if (nodeIds.has(edge.from) && nodeIds.has(edge.to)) {
      adjacency.get(edge.from)?.push(edge.to);
    }
  }

  const state = new Map<string, 0 | 1 | 2>(); // 0 unvisited, 1 visiting, 2 done
  const visit = (id: string): boolean => {
    const current = state.get(id) ?? 0;
    if (current === 1) return true;
    if (current === 2) return false;
    state.set(id, 1);
    for (const next of adjacency.get(id) ?? []) {
      if (visit(next)) return true;
    }
    state.set(id, 2);
    return false;
  };

  for (const id of nodeIds) {
    if ((state.get(id) ?? 0) === 0 && visit(id)) {
      return true;
    }
  }
  return false;
}

function isSimpleCronValid(expr: string): boolean {
  const trimmed = expr.trim();
  if (!trimmed) return true;
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 5) return false;
  const partRe = /^(\*|\d+|\d+-\d+|\*\/\d+|\d+\/\d+|(\d+,)+\d+)$/;
  return parts.every((p) => partRe.test(p));
}

const WATERMARK_STRATEGIES = new Set(['watermark', 'composite_watermark', 'time_window']);
const PK_LOAD_STRATEGIES = new Set(['upsert', 'merge', 'scd2']);

export function validatePipelineGraph(graph: PipelineGraph): GraphDiagnostic[] {
  const diagnostics: GraphDiagnostic[] = [];
  const trimmedCode = graph.code.trim();
  const trimmedName = graph.name.trim();

  if (!/^[A-Za-z0-9_-]{2,60}$/.test(trimmedCode)) {
    diagnostics.push({
      level: 'error',
      code: 'INVALID_CODE',
      message: 'Pipeline code must be 2–60 letters, numbers, hyphens, or underscores.',
    });
  }
  if (trimmedName.length < 2) {
    diagnostics.push({
      level: 'error',
      code: 'INVALID_NAME',
      message: 'Pipeline name must be at least 2 characters.',
    });
  }

  const sources = graph.nodes.filter((n) => n.kind === 'source');
  const destinations = graph.nodes.filter((n) => n.kind === 'destination');
  const extracts = graph.nodes.filter((n) => n.kind === 'extract');
  const schedules = graph.nodes.filter((n) => n.kind === 'schedule');

  if (sources.length === 0) {
    diagnostics.push({
      level: 'error',
      code: 'MISSING_SOURCE',
      message: 'Add at least one Source node.',
    });
  }
  if (destinations.length === 0) {
    diagnostics.push({
      level: 'error',
      code: 'MISSING_DESTINATION',
      message: 'Add at least one Destination node.',
    });
  }

  const sourceTable = String(sources[0]?.config['table'] ?? '').trim();
  if (sources.length > 0 && !sourceTable) {
    diagnostics.push({
      level: 'error',
      code: 'EMPTY_SOURCE_TABLE',
      message: 'Source node requires a source table name.',
      nodeId: sources[0]?.id,
    });
  }

  const destinationTable = String(destinations[0]?.config['table'] ?? '').trim();
  if (destinations.length > 0 && !destinationTable) {
    diagnostics.push({
      level: 'error',
      code: 'EMPTY_DESTINATION_TABLE',
      message: 'Destination node requires a target table name.',
      nodeId: destinations[0]?.id,
    });
  }

  const strategy = String(extracts[0]?.config['strategy'] ?? 'full').trim();
  const watermarkColumn = String(extracts[0]?.config['watermarkColumn'] ?? '').trim();
  const primaryKeyColumn = String(extracts[0]?.config['primaryKeyColumn'] ?? '').trim();
  const loadStrategy = String(destinations[0]?.config['loadStrategy'] ?? 'append').trim();

  if (WATERMARK_STRATEGIES.has(strategy) && !watermarkColumn) {
    diagnostics.push({
      level: 'error',
      code: 'MISSING_WATERMARK',
      message: `Extraction strategy "${strategy}" requires a watermark column.`,
      nodeId: extracts[0]?.id,
    });
  }
  if (strategy === 'composite_watermark' && !primaryKeyColumn) {
    diagnostics.push({
      level: 'error',
      code: 'MISSING_PK_FOR_COMPOSITE',
      message: 'Composite watermark requires a primary key column.',
      nodeId: extracts[0]?.id,
    });
  }
  if (PK_LOAD_STRATEGIES.has(loadStrategy) && !primaryKeyColumn) {
    diagnostics.push({
      level: 'error',
      code: 'MISSING_PK_FOR_LOAD',
      message: `Load strategy "${loadStrategy}" requires a primary key column on the Extract node.`,
      nodeId: destinations[0]?.id,
    });
  }

  const cron = String(schedules[0]?.config['cron'] ?? '').trim();
  if (cron && !isSimpleCronValid(cron)) {
    diagnostics.push({
      level: 'error',
      code: 'INVALID_CRON',
      message: 'Schedule cron expression must have 5 space-separated fields.',
      nodeId: schedules[0]?.id,
    });
  }

  if (detectGraphCycle(graph.nodes, graph.edges)) {
    diagnostics.push({
      level: 'error',
      code: 'GRAPH_CYCLE',
      message: 'Pipeline graph contains a cycle. Remove cyclic edge before saving.',
    });
  }

  const validTimelineOrders = new Set(['asc', 'desc']);
  const validTimelineIntervals = new Set(['none', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year']);
  const validTimelineNullPolicies = new Set(['last', 'first', 'drop', 'quarantine']);
  for (const node of graph.nodes) {
    if (node.kind !== 'timeline') continue;
    const dateCol = String(node.config['dateColumn'] ?? '').trim();
    if (!dateCol) {
      diagnostics.push({
        level: 'error',
        code: 'TIMELINE_MISSING_DATE_COLUMN',
        message: `Timeline node "${node.label}" requires a date/time column.`,
        nodeId: node.id,
      });
    }
    const sortOrder = String(node.config['sortOrder'] ?? 'asc').trim().toLowerCase();
    if (!validTimelineOrders.has(sortOrder)) {
      diagnostics.push({
        level: 'error',
        code: 'TIMELINE_INVALID_SORT_ORDER',
        message: `Timeline node "${node.label}" has invalid sort order "${sortOrder}".`,
        nodeId: node.id,
      });
    }
    const interval = String(node.config['interval'] ?? 'none').trim().toLowerCase();
    if (!validTimelineIntervals.has(interval)) {
      diagnostics.push({
        level: 'error',
        code: 'TIMELINE_INVALID_INTERVAL',
        message: `Timeline node "${node.label}" has invalid time interval "${interval}".`,
        nodeId: node.id,
      });
    }
    if (Boolean(node.config['groupByInterval']) && interval === 'none') {
      diagnostics.push({
        level: 'error',
        code: 'TIMELINE_GROUP_REQUIRES_INTERVAL',
        message: `Timeline node "${node.label}" requires a time interval other than "none" when grouping.`,
        nodeId: node.id,
      });
    }
    const nullHandling = String(node.config['nullHandling'] ?? 'last').trim().toLowerCase();
    if (!validTimelineNullPolicies.has(nullHandling)) {
      diagnostics.push({
        level: 'error',
        code: 'TIMELINE_INVALID_NULL_HANDLING',
        message: `Timeline node "${node.label}" has invalid null/invalid date policy "${nullHandling}".`,
        nodeId: node.id,
      });
    }
    const startRaw = String(node.config['startDate'] ?? '').trim();
    const endRaw = String(node.config['endDate'] ?? '').trim();
    const startMs = startRaw ? Date.parse(startRaw) : NaN;
    const endMs = endRaw ? Date.parse(endRaw) : NaN;
    if (startRaw && Number.isNaN(startMs)) {
      diagnostics.push({
        level: 'error',
        code: 'TIMELINE_INVALID_START_DATE',
        message: `Timeline node "${node.label}" has an invalid start date "${startRaw}".`,
        nodeId: node.id,
      });
    }
    if (endRaw && Number.isNaN(endMs)) {
      diagnostics.push({
        level: 'error',
        code: 'TIMELINE_INVALID_END_DATE',
        message: `Timeline node "${node.label}" has an invalid end date "${endRaw}".`,
        nodeId: node.id,
      });
    }
    if (startRaw && endRaw && !Number.isNaN(startMs) && !Number.isNaN(endMs) && startMs > endMs) {
      diagnostics.push({
        level: 'error',
        code: 'TIMELINE_INVALID_DATE_RANGE',
        message: `Timeline node "${node.label}" start date must not be after end date.`,
        nodeId: node.id,
      });
    }
  }

  const connectedIds = new Set<string>();
  for (const e of graph.edges) {
    connectedIds.add(e.from);
    connectedIds.add(e.to);
  }
  if (graph.nodes.length > 1) {
    for (const node of graph.nodes) {
      if (!connectedIds.has(node.id)) {
        diagnostics.push({
          level: 'warning',
          code: 'DISCONNECTED_NODE',
          message: `Node "${node.label}" is not connected to the flow.`,
          nodeId: node.id,
        });
      }
    }
  }

  return diagnostics;
}

const VALID_EXTRACTION = new Set<CompiledPipelinePayload['extractionStrategy']>([
  'full',
  'watermark',
  'composite_watermark',
  'key_range',
  'time_window',
  'cdc',
  'snapshot',
]);

const VALID_LOAD = new Set<CompiledPipelinePayload['loadStrategy']>([
  'append',
  'truncate_reload',
  'replace',
  'upsert',
  'merge',
  'partition_replace',
  'time_window_replace',
  'scd1',
  'scd2',
]);

export function compileGraphToPipelinePayload(graph: PipelineGraph): CompiledPipelinePayload {
  const source = graph.nodes.find((n) => n.kind === 'source');
  const extract = graph.nodes.find((n) => n.kind === 'extract');
  const destination = graph.nodes.find((n) => n.kind === 'destination');
  const schedule = graph.nodes.find((n) => n.kind === 'schedule');
  const hasTransform = graph.nodes.some((n) => n.kind === 'transform');
  const hasTimeline = graph.nodes.some((n) => n.kind === 'timeline');
  const hasQuality = graph.nodes.some((n) => n.kind === 'quality_gate');

  const rawStrategy = String(extract?.config['strategy'] ?? 'full');
  const extractionStrategy: CompiledPipelinePayload['extractionStrategy'] = VALID_EXTRACTION.has(
    rawStrategy as CompiledPipelinePayload['extractionStrategy'],
  )
    ? (rawStrategy as CompiledPipelinePayload['extractionStrategy'])
    : 'full';

  const rawLoad = String(destination?.config['loadStrategy'] ?? 'append');
  const loadStrategy: CompiledPipelinePayload['loadStrategy'] = VALID_LOAD.has(
    rawLoad as CompiledPipelinePayload['loadStrategy'],
  )
    ? (rawLoad as CompiledPipelinePayload['loadStrategy'])
    : 'append';

  const rawBatch = Number(extract?.config['batchSize'] ?? 50000);
  const batchSize = Number.isFinite(rawBatch)
    ? Math.min(1_000_000, Math.max(1_000, Math.round(rawBatch)))
    : 50000;

  const rawParallel = Number(extract?.config['parallelism'] ?? 2);
  const parallelism = Number.isFinite(rawParallel)
    ? Math.min(32, Math.max(1, Math.round(rawParallel)))
    : 2;

  const watermarkColumn = String(extract?.config['watermarkColumn'] ?? '').trim() || null;
  const primaryKeyColumn = String(extract?.config['primaryKeyColumn'] ?? '').trim() || null;
  const scheduleCron = String(schedule?.config['cron'] ?? '').trim() || null;

  const pipelineType: CompiledPipelinePayload['pipelineType'] =
    extractionStrategy === 'cdc'
      ? 'cdc'
      : extractionStrategy === 'full'
        ? 'full'
        : extractionStrategy === 'snapshot'
          ? 'snapshot'
          : 'incremental';

  const tags = ['visual-designer'];
  if (hasTransform) tags.push('transform');
  if (hasTimeline) tags.push('timeline');
  if (hasQuality) tags.push('quality-gate');

  return {
    code: graph.code.trim().toUpperCase(),
    name: graph.name.trim(),
    description: graph.description.trim(),
    pipelineType,
    environment: graph.environment,
    sourceTable: String(source?.config['table'] ?? '').trim(),
    destinationTable: String(destination?.config['table'] ?? '').trim(),
    extractionStrategy,
    watermarkColumn,
    primaryKeyColumn,
    loadStrategy,
    batchSize,
    parallelism,
    scheduleCron,
    tags,
  };
}
