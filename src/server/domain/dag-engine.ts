import { getComponentById, type ComponentCategory, type NodeConfigStatus } from './component-registry.ts';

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
  const xSpacing = 310;
  const ySpacing = 140;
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

/**
 * Compiles a visual pipeline graph into a position-independent backend execution plan.
 */
export function compileExecutionPlan(graph: PipelineGraphDef) {
  const validation = validatePipelineGraph(graph);
  if (!validation.valid) {
    return { valid: false as const, validation, steps: [] };
  }

  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const steps = validation.executionOrder.map((nodeId, orderIndex) => {
    const node = nodeMap.get(nodeId)!;
    const dependencies = graph.edges
      .filter((e) => e.target === nodeId)
      .map((e) => ({ fromNodeId: e.source, edgeType: e.edgeType ?? 'data' }));
    return {
      orderIndex,
      nodeId: node.id,
      componentId: node.componentId,
      label: node.label,
      category: node.category,
      dependencies,
      config: node.config,
    };
  });

  return { valid: true as const, validation, steps };
}
