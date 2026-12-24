import { getComponentById, type ComponentCategory, type NodeConfigStatus } from './component-registry';

export interface PipelineNodeDef {
  id: string;
  componentId: string;
  label: string;
  category: ComponentCategory;
  description?: string;
  config: Record<string, unknown>;
  disabled?: boolean;
  position?: { x: number; y: number };
  status?: NodeConfigStatus;
  lastRunInfo?: string | null;
  errorMessage?: string | null;
}

export interface PipelineEdgeDef {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  label?: string;
  edgeType?: 'data' | 'quarantine' | 'control';
}

export interface PipelineGraphDef {
  nodes: PipelineNodeDef[];
  edges: PipelineEdgeDef[];
  metadata?: {
    outputStrategy?: 'file_parquet' | 'direct_warehouse';
    rejectionPolicy?: string;
    description?: string;
  };
}

export interface GraphValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface GraphValidationResult {
  valid: boolean;
  issues: GraphValidationIssue[];
  executionOrder: string[];
  stages: string[][];
}

export function isNodeConfigured(node: PipelineNodeDef): boolean {
  const def = getComponentById(node.componentId);
  if (!def) return false;
  if (node.componentId === 'tr_join') {
    const joinType = String(node.config.joinType ?? 'INNER').toUpperCase();
    if (joinType === 'CROSS') return true;
    const conditions = Array.isArray(node.config.conditions) ? node.config.conditions : [];
    const hasStructured = conditions.some(
      (c) =>
        c &&
        typeof c === 'object' &&
        String((c as { leftColumn?: unknown }).leftColumn ?? '').trim() !== '' &&
        String((c as { rightColumn?: unknown }).rightColumn ?? '').trim() !== '',
    );
    const hasLegacyKeys = String(node.config.joinKeys ?? '').trim() !== '';
    return hasStructured || hasLegacyKeys;
  }
  if (def.category === 'sources' && def.requiresConnection) {
    const connId = String(node.config.connectionId ?? '').trim();
    const database = String(node.config.database ?? '').trim();
    const table = String(node.config.table ?? '').trim();
    const customSql = String(node.config.customSql ?? '').trim();
    const mode = String(node.config.extractionMode ?? 'full').trim();
    if (!connId || !database) return false;
    if (node.config._sourceSetup === true) return false;
    if (mode === 'custom_sql') return Boolean(customSql);
    return Boolean(table);
  }
  for (const field of def.configFields) {
    if (!field.required) continue;
    const val = node.config[field.key];
    if (val === undefined || val === null || String(val).trim() === '') {
      return false;
    }
  }
  return true;
}

export function validatePipelineGraph(graph: PipelineGraphDef): GraphValidationResult {
  const issues: GraphValidationIssue[] = [];
  const activeNodes = graph.nodes.filter((n) => !n.disabled);
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));

  if (activeNodes.length === 0) {
    issues.push({
      severity: 'error',
      code: 'EMPTY_GRAPH',
      message: 'Pipeline must contain at least one enabled node.',
    });
    return { valid: false, issues, executionOrder: [], stages: [] };
  }

  // Validate individual nodes
  for (const node of graph.nodes) {
    const def = getComponentById(node.componentId);
    if (!def) {
      issues.push({
        severity: 'error',
        code: 'UNKNOWN_COMPONENT',
        message: `Node "${node.label}" references unknown component "${node.componentId}".`,
        nodeId: node.id,
      });
      continue;
    }
    if (!node.disabled && !isNodeConfigured(node)) {
      issues.push({
        severity: 'warning',
        code: 'INCOMPLETE_CONFIG',
        message: `Node "${node.label}" has missing required configuration fields.`,
        nodeId: node.id,
      });
    }
    if (!node.disabled && def.category === 'sources' && def.supportedDrivers?.length) {
      const configuredDriver = String(node.config.driver ?? '').trim();
      if (configuredDriver && !def.supportedDrivers.includes(configuredDriver)) {
        issues.push({
          severity: 'error',
          code: 'UNSUPPORTED_DRIVER',
          message: `Driver "${configuredDriver}" is not supported by ${def.name}. Allowed: ${def.supportedDrivers.join(', ')}.`,
          nodeId: node.id,
        });
      }
    }
    if (!node.disabled && def.category === 'sources' && def.supportedExtractionModes?.length) {
      const configuredMode = String(node.config.extractionMode ?? '').trim();
      if (configuredMode && !def.supportedExtractionModes.includes(configuredMode)) {
        issues.push({
          severity: 'error',
          code: 'UNSUPPORTED_EXTRACTION_MODE',
          message: `Extraction mode "${configuredMode}" is not supported by ${def.name}. Allowed: ${def.supportedExtractionModes.join(', ')}.`,
          nodeId: node.id,
        });
      }
    }
    if (!node.disabled && def.category === 'sources' && String(node.config.objectType ?? '').toLowerCase() === 'stored_procedure') {
      const spIssues = validateStoredProcedureParameters(node, activeNodes);
      for (const issue of spIssues) {
        issues.push(issue);
      }
    }
  }

  // Validate edges
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  const reverseAdj = new Map<string, string[]>();

  for (const n of activeNodes) {
    inDegree.set(n.id, 0);
    adjacency.set(n.id, []);
    reverseAdj.set(n.id, []);
  }

  const seenEdges = new Set<string>();
  for (const edge of graph.edges) {
    const src = nodeMap.get(edge.source);
    const dst = nodeMap.get(edge.target);
    if (!src || !dst) {
      issues.push({
        severity: 'error',
        code: 'DANGLING_EDGE',
        message: `Edge "${edge.id}" references a missing source or target node.`,
        edgeId: edge.id,
      });
      continue;
    }
    if (edge.source === edge.target) {
      issues.push({
        severity: 'error',
        code: 'SELF_LOOP',
        message: `Node "${src.label}" cannot connect to itself.`,
        nodeId: src.id,
        edgeId: edge.id,
      });
      continue;
    }
    if (src.disabled || dst.disabled) {
      continue;
    }
    const sig = `${edge.source}->${edge.target}:${edge.sourceHandle ?? 'default'}`;
    if (seenEdges.has(sig)) {
      issues.push({
        severity: 'warning',
        code: 'DUPLICATE_EDGE',
        message: `Duplicate connection between "${src.label}" and "${dst.label}".`,
        edgeId: edge.id,
      });
      continue;
    }
    seenEdges.add(sig);

    const srcDef = getComponentById(src.componentId);
    const dstDef = getComponentById(dst.componentId);
    if (dstDef && dstDef.category === 'sources') {
      issues.push({
        severity: 'error',
        code: 'INVALID_SOURCE_INPUT',
        message: `Source node "${dst.label}" cannot accept upstream connections.`,
        nodeId: dst.id,
        edgeId: edge.id,
      });
    }
    if (srcDef && srcDef.outputs.max === 0) {
      issues.push({
        severity: 'error',
        code: 'INVALID_SINK_OUTPUT',
        message: `Terminal node "${src.label}" cannot have outgoing connections.`,
        nodeId: src.id,
        edgeId: edge.id,
      });
    }

    adjacency.get(edge.source)!.push(edge.target);
    reverseAdj.get(edge.target)!.push(edge.source);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  // Kahn's topological sort + level/stage grouping
  const executionOrder: string[] = [];
  const stages: string[][] = [];
  let currentLevel = activeNodes.filter((n) => (inDegree.get(n.id) ?? 0) === 0).map((n) => n.id);

  const remainingDegree = new Map(inDegree);
  while (currentLevel.length > 0) {
    stages.push(currentLevel);
    const nextLevel: string[] = [];
    for (const id of currentLevel) {
      executionOrder.push(id);
      for (const nextId of adjacency.get(id) ?? []) {
        const deg = (remainingDegree.get(nextId) ?? 0) - 1;
        remainingDegree.set(nextId, deg);
        if (deg === 0) nextLevel.push(nextId);
      }
    }
    currentLevel = nextLevel;
  }

  if (executionOrder.length !== activeNodes.length) {
    issues.push({
      severity: 'error',
      code: 'CYCLE_DETECTED',
      message: 'Pipeline graph contains a circular dependency (cycle). DAG execution requires an acyclic graph.',
    });
  }

  const sources = activeNodes.filter((n) => n.category === 'sources');
  const destinations = activeNodes.filter((n) => n.category === 'destinations');
  if (sources.length === 0) {
    issues.push({
      severity: 'warning',
      code: 'NO_SOURCE',
      message: 'No source node is present in this pipeline.',
    });
  }
  if (destinations.length === 0) {
    issues.push({
      severity: 'warning',
      code: 'NO_DESTINATION',
      message: 'No destination node is present in this pipeline.',
    });
  }

  // Check Join node topology and configuration
  const validJoinTypes = new Set(['INNER', 'LEFT', 'RIGHT', 'FULL OUTER', 'CROSS']);
  for (const node of activeNodes) {
    if (node.componentId !== 'tr_join') continue;
    const upstream = reverseAdj.get(node.id) ?? [];
    if (upstream.length < 2) {
      issues.push({
        severity: 'error',
        code: 'JOIN_NEEDS_TWO_INPUTS',
        message: `Join node "${node.label}" requires at least 2 upstream inputs (found ${upstream.length}).`,
        nodeId: node.id,
      });
    }
    const joinType = String(node.config.joinType ?? 'INNER').toUpperCase();
    if (!validJoinTypes.has(joinType)) {
      issues.push({
        severity: 'error',
        code: 'INVALID_JOIN_TYPE',
        message: `Join node "${node.label}" specifies unsupported join type "${joinType}".`,
        nodeId: node.id,
      });
    } else if (joinType !== 'CROSS') {
      const conditions = Array.isArray(node.config.conditions) ? node.config.conditions : [];
      const validConditions = conditions.filter(
        (c) =>
          c &&
          typeof c === 'object' &&
          String((c as { leftColumn?: unknown }).leftColumn ?? '').trim() !== '' &&
          String((c as { rightColumn?: unknown }).rightColumn ?? '').trim() !== '',
      );
      const hasLegacyKeys = String(node.config.joinKeys ?? '').trim() !== '';
      if (validConditions.length === 0 && !hasLegacyKeys) {
        issues.push({
          severity: 'warning',
          code: 'JOIN_CONDITIONS_MISSING',
          message: `Join node "${node.label}" has no join key conditions configured.`,
          nodeId: node.id,
        });
      }
    }
  }

  // Check Timeline node configuration
  const validTimelineOrders = new Set(['asc', 'desc']);
  const validTimelineIntervals = new Set(['none', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year']);
  const validTimelineNullPolicies = new Set(['last', 'first', 'drop', 'quarantine']);
  for (const node of activeNodes) {
    if (node.componentId !== 'tr_timeline') continue;
    const dateCol = String(node.config.dateColumn ?? '').trim();
    if (!dateCol) {
      issues.push({
        severity: 'error',
        code: 'TIMELINE_MISSING_DATE_COLUMN',
        message: `Timeline node "${node.label}" requires a date/time column.`,
        nodeId: node.id,
      });
    }
    const sortOrder = String(node.config.sortOrder ?? 'asc').trim().toLowerCase();
    if (!validTimelineOrders.has(sortOrder)) {
      issues.push({
        severity: 'error',
        code: 'TIMELINE_INVALID_SORT_ORDER',
        message: `Timeline node "${node.label}" has invalid sort order "${sortOrder}". Allowed: asc, desc.`,
        nodeId: node.id,
      });
    }
    const interval = String(node.config.interval ?? 'none').trim().toLowerCase();
    if (!validTimelineIntervals.has(interval)) {
      issues.push({
        severity: 'error',
        code: 'TIMELINE_INVALID_INTERVAL',
        message: `Timeline node "${node.label}" has invalid time interval "${interval}".`,
        nodeId: node.id,
      });
    }
    if (Boolean(node.config.groupByInterval) && interval === 'none') {
      issues.push({
        severity: 'error',
        code: 'TIMELINE_GROUP_REQUIRES_INTERVAL',
        message: `Timeline node "${node.label}" requires a time interval other than "none" when grouping by interval.`,
        nodeId: node.id,
      });
    }
    const nullHandling = String(node.config.nullHandling ?? 'last').trim().toLowerCase();
    if (!validTimelineNullPolicies.has(nullHandling)) {
      issues.push({
        severity: 'error',
        code: 'TIMELINE_INVALID_NULL_HANDLING',
        message: `Timeline node "${node.label}" has invalid null/invalid date policy "${nullHandling}".`,
        nodeId: node.id,
      });
    }
    const startRaw = String(node.config.startDate ?? '').trim();
    const endRaw = String(node.config.endDate ?? '').trim();
    const startMs = startRaw ? Date.parse(startRaw) : NaN;
    const endMs = endRaw ? Date.parse(endRaw) : NaN;
    if (startRaw && Number.isNaN(startMs)) {
      issues.push({
        severity: 'error',
        code: 'TIMELINE_INVALID_START_DATE',
        message: `Timeline node "${node.label}" has an invalid start date "${startRaw}".`,
        nodeId: node.id,
      });
    }
    if (endRaw && Number.isNaN(endMs)) {
      issues.push({
        severity: 'error',
        code: 'TIMELINE_INVALID_END_DATE',
        message: `Timeline node "${node.label}" has an invalid end date "${endRaw}".`,
        nodeId: node.id,
      });
    }
    if (startRaw && endRaw && !Number.isNaN(startMs) && !Number.isNaN(endMs) && startMs > endMs) {
      issues.push({
        severity: 'error',
        code: 'TIMELINE_INVALID_DATE_RANGE',
        message: `Timeline node "${node.label}" start date must not be after end date.`,
        nodeId: node.id,
      });
    }
  }

  // Check isolated nodes when graph has > 1 node
  if (activeNodes.length > 1) {
    for (const node of activeNodes) {
      const hasIn = (reverseAdj.get(node.id)?.length ?? 0) > 0;
      const hasOut = (adjacency.get(node.id)?.length ?? 0) > 0;
      if (!hasIn && !hasOut) {
        issues.push({
          severity: 'warning',
          code: 'DISCONNECTED_NODE',
          message: `Node "${node.label}" is disconnected from the pipeline flow.`,
          nodeId: node.id,
        });
      }
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  return {
    valid: !hasErrors,
    issues,
    executionOrder,
    stages,
  };
}

/**
 * Computes deterministic left-to-right layered positions ignoring prior UI coordinates.
 */
export function autoLayoutGraph(graph: PipelineGraphDef): PipelineGraphDef {
  const validation = validatePipelineGraph(graph);
  const xSpacing = 248;
  const ySpacing = 104;
  const positioned = new Map<string, { x: number; y: number }>();

  if (validation.stages.length > 0) {
    validation.stages.forEach((stage, stageIdx) => {
      const totalHeight = (stage.length - 1) * ySpacing;
      const startY = Math.max(80, 260 - totalHeight / 2);
      stage.forEach((nodeId, rowIdx) => {
        positioned.set(nodeId, {
          x: 60 + stageIdx * xSpacing,
          y: startY + rowIdx * ySpacing,
        });
      });
    });
  }

  let extraIdx = 0;
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const pos = positioned.get(node.id);
      if (pos) return { ...node, position: pos };
      const fallback = { x: 60 + extraIdx * 240, y: 420 };
      extraIdx += 1;
      return { ...node, position: fallback };
    }),
  };
}

function normalizeSelectedColumns(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((c) => String(c).trim()).filter(Boolean);
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '*') return [];
    return trimmed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export interface CompiledStoredProcedureParam {
  name: string;
  dataType: string;
  direction: 'IN' | 'OUT' | 'INOUT';
  nullable: boolean;
  valueMode: 'constant' | 'dynamic' | 'variable';
  constantValue?: string | number | boolean | null;
  upstreamNodeId?: string;
  upstreamOutputField?: string;
  variableName?: string;
}

const SAFE_SQL_PARAM_NAME = /^@?[A-Za-z_][A-Za-z0-9_]*$/;
const SAFE_VAR_NAME = /^[A-Za-z_][A-Za-z0-9_.]*$/;

export function validateStoredProcedureValueByType(
  dataType: string,
  value: unknown,
): string | null {
  if (value === null || value === undefined || value === '') return null;
  const t = dataType.toLowerCase();
  const str = String(value).trim();

  if (/\b(tinyint|smallint|int|bigint)\b/.test(t)) {
    if (!/^-?\d+$/.test(str)) {
      return `Expected an integer value for SQL type "${dataType}".`;
    }
    return null;
  }
  if (/\b(decimal|numeric|float|real|money|smallmoney)\b/.test(t)) {
    if (!/^-?\d+(\.\d+)?$/.test(str)) {
      return `Expected a numeric value for SQL type "${dataType}".`;
    }
    return null;
  }
  if (/\bbit\b/.test(t)) {
    if (!['0', '1', 'true', 'false'].includes(str.toLowerCase())) {
      return `Expected a boolean value (true/false/0/1) for SQL type "${dataType}".`;
    }
    return null;
  }
  if (/\bdate\b/.test(t) && !/datetime/.test(t)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      return `Expected YYYY-MM-DD date format for SQL type "${dataType}".`;
    }
    return null;
  }
  if (/datetime/.test(t)) {
    const parsed = Date.parse(str);
    if (Number.isNaN(parsed)) {
      return `Expected a valid date/time value for SQL type "${dataType}".`;
    }
    return null;
  }
  if (/uniqueidentifier/.test(t)) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str)) {
      return `Expected a valid GUID for SQL type "${dataType}".`;
    }
    return null;
  }
  return null;
}

export function validateStoredProcedureParameters(
  node: PipelineNodeDef,
  allNodes: PipelineNodeDef[],
): GraphValidationIssue[] {
  const issues: GraphValidationIssue[] = [];
  const rawParams = Array.isArray(node.config.parameters)
    ? node.config.parameters
    : Array.isArray(node.config.procedureParameters)
      ? node.config.procedureParameters
    : [];
  const nodeIds = new Set(allNodes.map((n) => n.id));

  for (const raw of rawParams) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Partial<CompiledStoredProcedureParam> & { hasDefault?: boolean };
    const name = String(p.name ?? '').trim();
    if (!SAFE_SQL_PARAM_NAME.test(name)) {
      issues.push({
        severity: 'error',
        code: 'INVALID_SP_PARAM_NAME',
        message: `Stored procedure node "${node.label}" has invalid parameter name "${name}".`,
        nodeId: node.id,
      });
      continue;
    }

    const direction = p.direction ?? 'IN';
    if (direction === 'OUT') continue;

    const mode = p.valueMode ?? 'constant';
    const dataType = String(p.dataType ?? 'nvarchar');
    const required = !p.nullable && !p.hasDefault;

    if (mode === 'constant') {
      const val = p.constantValue;
      const isEmpty = val === undefined || val === null || String(val).trim() === '';
      if (required && isEmpty) {
        issues.push({
          severity: 'error',
          code: 'MISSING_SP_PARAM_VALUE',
          message: `Required stored procedure parameter "${name}" (${dataType}) on "${node.label}" needs a value.`,
          nodeId: node.id,
        });
      } else if (!isEmpty) {
        const typeErr = validateStoredProcedureValueByType(dataType, val);
        if (typeErr) {
          issues.push({
            severity: 'error',
            code: 'INVALID_SP_PARAM_TYPE',
            message: `Parameter "${name}" on "${node.label}": ${typeErr}`,
            nodeId: node.id,
          });
        }
      }
    } else if (mode === 'dynamic') {
      const upId = String(p.upstreamNodeId ?? '').trim();
      const upField = String(p.upstreamOutputField ?? '').trim();
      if (!upId || !nodeIds.has(upId)) {
        issues.push({
          severity: 'error',
          code: 'INVALID_SP_DYNAMIC_REF',
          message: `Parameter "${name}" on "${node.label}" references a missing pipeline component "${upId || 'unset'}".`,
          nodeId: node.id,
        });
      } else if (upId === node.id) {
        issues.push({
          severity: 'error',
          code: 'SELF_SP_DYNAMIC_REF',
          message: `Parameter "${name}" on "${node.label}" cannot reference its own node.`,
          nodeId: node.id,
        });
      }
      if (!upField || !SAFE_VAR_NAME.test(upField)) {
        issues.push({
          severity: 'error',
          code: 'INVALID_SP_DYNAMIC_FIELD',
          message: `Parameter "${name}" on "${node.label}" requires a valid upstream output field name.`,
          nodeId: node.id,
        });
      }
    } else if (mode === 'variable') {
      const varName = String(p.variableName ?? '').trim();
      if (!varName || !SAFE_VAR_NAME.test(varName)) {
        issues.push({
          severity: 'error',
          code: 'INVALID_SP_VARIABLE_NAME',
          message: `Parameter "${name}" on "${node.label}" requires a valid pipeline variable name.`,
          nodeId: node.id,
        });
      }
    }
  }
  return issues;
}

export interface CompiledSourceObject {
  nodeId: string;
  label: string;
  componentId: string;
  sourceType: string;
  connectionId: number | null;
  database: string;
  schema: string;
  table: string;
  objectType: 'table' | 'view' | 'stored_procedure';
  driver: string | null;
  extractionMode: string;
  selectedColumns: string[];
  parameters?: CompiledStoredProcedureParam[];
  advancedSettings: Record<string, unknown>;
}

/**
 * Compiles a visual pipeline graph into a position-independent backend execution plan.
 * Source object nodes emit a dedicated sourceObject reference without duplicating credentials.
 */
export function compileExecutionPlan(graph: PipelineGraphDef) {
  const validation = validatePipelineGraph(graph);
  if (!validation.valid) {
    return { valid: false as const, validation, steps: [], sourceObjects: [] as CompiledSourceObject[] };
  }

  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const sourceObjects: CompiledSourceObject[] = [];

  const steps = validation.executionOrder.map((nodeId, orderIndex) => {
    const node = nodeMap.get(nodeId)!;
    const def = getComponentById(node.componentId);
    const dependencies = graph.edges
      .filter((e) => e.target === nodeId)
      .map((e) => ({ fromNodeId: e.source, edgeType: e.edgeType ?? 'data' }));
    const joinSpec =
      node.componentId === 'tr_join'
        ? {
            joinType: String(node.config.joinType ?? 'INNER').toUpperCase(),
            leftInputId: node.config.leftInputId || dependencies[0]?.fromNodeId || null,
            rightInputId: node.config.rightInputId || dependencies[1]?.fromNodeId || null,
            conditions: Array.isArray(node.config.conditions) ? node.config.conditions : [],
          }
        : undefined;

    let sourceObject: CompiledSourceObject | undefined;
    if (node.category === 'sources' && def?.requiresConnection) {
      const rawConnId = Number(node.config.connectionId);
      const connectionId = Number.isInteger(rawConnId) && rawConnId > 0 ? rawConnId : null;
      const rawObjType = String(node.config.objectType ?? 'table').toLowerCase();
      const objType: 'table' | 'view' | 'stored_procedure' =
        rawObjType === 'stored_procedure'
          ? 'stored_procedure'
          : rawObjType === 'view'
            ? 'view'
            : 'table';
      const rawParams = Array.isArray(node.config.parameters)
        ? (node.config.parameters as CompiledStoredProcedureParam[])
        : Array.isArray(node.config.procedureParameters)
          ? (node.config.procedureParameters as CompiledStoredProcedureParam[])
          : undefined;
      const queryTimeoutRaw = node.config.queryTimeoutSec ?? node.config.queryTimeout;
      sourceObject = {
        nodeId: node.id,
        label: node.label,
        componentId: node.componentId,
        sourceType: def.connectionType ?? node.componentId.replace(/^src_/, ''),
        connectionId,
        database: String(node.config.database ?? '').trim(),
        schema: String(node.config.schema ?? '').trim(),
        table: String(node.config.table ?? '').trim(),
        objectType: objType,
        driver: node.config.driver ? String(node.config.driver) : null,
        extractionMode: objType === 'stored_procedure' ? 'stored_procedure' : String(node.config.extractionMode ?? 'full'),
        selectedColumns: normalizeSelectedColumns(node.config.columns),
        ...(objType === 'stored_procedure' && rawParams ? { parameters: rawParams } : {}),
        advancedSettings: {
          batchSize: node.config.batchSize ?? null,
          fetchSize: node.config.fetchSize ?? null,
          queryTimeoutSec: queryTimeoutRaw ?? null,
          parallelism: node.config.parallelism ?? null,
          readOnly: node.config.readOnly !== false,
          whereFilter: node.config.whereFilter ?? '',
          watermarkColumn: node.config.watermarkColumn ?? '',
          loadWindow: node.config.loadWindow ?? '',
          dateFrom: node.config.dateFrom ?? '',
          dateTo: node.config.dateTo ?? '',
          customSql: node.config.extractionMode === 'custom_sql' ? String(node.config.customSql ?? '') : '',
        },
      };
      sourceObjects.push(sourceObject);
    }

    return {
      orderIndex,
      nodeId: node.id,
      componentId: node.componentId,
      label: node.label,
      category: node.category,
      dependencies,
      config: node.config,
      ...(joinSpec ? { joinSpec } : {}),
      ...(sourceObject ? { sourceObject } : {}),
    };
  });

  return { valid: true as const, validation, steps, sourceObjects };
}
