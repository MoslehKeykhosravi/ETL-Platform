import { COMPONENT_REGISTRY, getComponentById } from './component-registry.ts';
import {
  autoLayoutGraph,
  validatePipelineGraph,
  type CompiledStoredProcedureParam,
  type PipelineEdgeDef,
  type PipelineGraphDef,
  type PipelineNodeDef,
} from './dag-engine.ts';

export interface GraphDiffSummary {
  addedNodes: Array<{ id: string; label: string; componentId: string }>;
  removedNodes: Array<{ id: string; label: string; componentId: string }>;
  modifiedNodes: Array<{ id: string; label: string; changedKeys: string[] }>;
  addedEdges: Array<{ id: string; source: string; target: string }>;
  removedEdges: Array<{ id: string; source: string; target: string }>;
  summaryText: string;
}

export function computeGraphDiff(before: PipelineGraphDef, after: PipelineGraphDef): GraphDiffSummary {
  const beforeNodes = new Map(before.nodes.map((n) => [n.id, n]));
  const afterNodes = new Map(after.nodes.map((n) => [n.id, n]));

  const addedNodes = after.nodes
    .filter((n) => !beforeNodes.has(n.id))
    .map((n) => ({ id: n.id, label: n.label, componentId: n.componentId }));
  const removedNodes = before.nodes
    .filter((n) => !afterNodes.has(n.id))
    .map((n) => ({ id: n.id, label: n.label, componentId: n.componentId }));

  const modifiedNodes: GraphDiffSummary['modifiedNodes'] = [];
  for (const [id, afterNode] of afterNodes.entries()) {
    const prevNode = beforeNodes.get(id);
    if (!prevNode) continue;
    const changedKeys: string[] = [];
    if (prevNode.label !== afterNode.label) changedKeys.push('label');
    if (prevNode.componentId !== afterNode.componentId) changedKeys.push('componentId');
    if (Boolean(prevNode.disabled) !== Boolean(afterNode.disabled)) changedKeys.push('disabled');
    const allConfigKeys = new Set([
      ...Object.keys(prevNode.config ?? {}),
      ...Object.keys(afterNode.config ?? {}),
    ]);
    for (const k of allConfigKeys) {
      if (JSON.stringify(prevNode.config?.[k]) !== JSON.stringify(afterNode.config?.[k])) {
        changedKeys.push(`config.${k}`);
      }
    }
    if (changedKeys.length > 0) {
      modifiedNodes.push({ id, label: afterNode.label, changedKeys });
    }
  }

  const edgeKey = (e: PipelineEdgeDef) => `${e.source}->${e.target}`;
  const beforeEdges = new Map(before.edges.map((e) => [edgeKey(e), e]));
  const afterEdges = new Map(after.edges.map((e) => [edgeKey(e), e]));

  const addedEdges = after.edges
    .filter((e) => !beforeEdges.has(edgeKey(e)))
    .map((e) => ({ id: e.id, source: e.source, target: e.target }));
  const removedEdges = before.edges
    .filter((e) => !afterEdges.has(edgeKey(e)))
    .map((e) => ({ id: e.id, source: e.source, target: e.target }));

  const parts: string[] = [];
  if (addedNodes.length) parts.push(`+${addedNodes.length} node(s)`);
  if (removedNodes.length) parts.push(`-${removedNodes.length} node(s)`);
  if (modifiedNodes.length) parts.push(`~${modifiedNodes.length} modified node(s)`);
  if (addedEdges.length) parts.push(`+${addedEdges.length} edge(s)`);
  if (removedEdges.length) parts.push(`-${removedEdges.length} edge(s)`);

  return {
    addedNodes,
    removedNodes,
    modifiedNodes,
    addedEdges,
    removedEdges,
    summaryText: parts.length > 0 ? parts.join(', ') : 'No structural changes detected.',
  };
}

export interface ProposedAiNode {
  id: string;
  componentId: string;
  label: string;
  description?: string;
  config: Record<string, unknown>;
}

export interface ProposedAiEdge {
  source: string;
  target: string;
  label?: string;
}

/**
 * Validates and materializes an AI-proposed pipeline spec strictly against Meridian's
 * real COMPONENT_REGISTRY and authorized connection IDs. Rejects invented component IDs.
 */
export function buildVerifiedGraphFromProposal(
  proposal: {
    nodes: ProposedAiNode[];
    edges: ProposedAiEdge[];
    description?: string;
  },
  authorizedConnectionIds: Set<number>,
): {
  graph: PipelineGraphDef;
  validation: ReturnType<typeof validatePipelineGraph>;
  rejectedComponents: string[];
  sanitizedConnections: string[];
} {
  const rejectedComponents: string[] = [];
  const sanitizedConnections: string[] = [];
  const validNodeIds = new Set<string>();
  const nodes: PipelineNodeDef[] = [];

  for (const pn of proposal.nodes) {
    const def = getComponentById(pn.componentId);
    if (!def) {
      rejectedComponents.push(pn.componentId);
      continue;
    }
    const cfg: Record<string, unknown> = { ...def.defaultConfig, ...(pn.config ?? {}) };
    // Never allow unauthorized or invented connectionId references
    if (def.requiresConnection && cfg.connectionId !== undefined && String(cfg.connectionId).trim() !== '') {
      const cid = Number(cfg.connectionId);
      if (!Number.isInteger(cid) || !authorizedConnectionIds.has(cid)) {
        sanitizedConnections.push(`${pn.label} (connectionId=${String(cfg.connectionId)})`);
        cfg.connectionId = '';
        if (def.category === 'sources') cfg._sourceSetup = true;
      }
    }
    nodes.push({
      id: pn.id,
      componentId: def.id,
      label: pn.label || def.name,
      category: def.category,
      description: pn.description,
      config: cfg,
      status: cfg._sourceSetup ? 'not_configured' : 'configured',
    });
    validNodeIds.add(pn.id);
  }

  const edges: PipelineEdgeDef[] = [];
  let eIdx = 1;
  for (const pe of proposal.edges) {
    if (validNodeIds.has(pe.source) && validNodeIds.has(pe.target) && pe.source !== pe.target) {
      edges.push({
        id: `edge_${eIdx++}`,
        source: pe.source,
        target: pe.target,
        ...(pe.label ? { label: pe.label } : {}),
        edgeType: 'data',
      });
    }
  }

  const layouted = autoLayoutGraph({
    nodes,
    edges,
    metadata: { description: proposal.description },
  });
  const validation = validatePipelineGraph(layouted);
  return { graph: layouted, validation, rejectedComponents, sanitizedConnections };
}

/**
 * Generates a concise catalog summary of Meridian's actual components for LLM system grounding.
 */
export function buildComponentCatalogPromptText(): string {
  return COMPONENT_REGISTRY.map((c) => {
    const keys = c.configFields.map((f) => `${f.key}${f.required ? '*' : ''}`).join(', ');
    return `- ${c.id} (${c.category}): ${c.name} — ${c.shortDescription} | inputs=${c.inputs.min}..${c.inputs.max}, outputs=${c.outputs.min}..${c.outputs.max} | fields=[${keys}]`;
  }).join('\n');
}

/**
 * Builds a validated stored procedure extraction node with upstream MAX() aggregation
 * for dynamic parameter binding (e.g., passing MAX(YearNo) to @Year).
 */
export function buildStoredProcedureDynamicPlan(params: {
  connectionId: number;
  connectionType: string;
  database: string;
  schema: string;
  procedureName: string;
  parameters: Array<{
    name: string;
    dataType: string;
    direction?: 'IN' | 'OUT' | 'INOUT';
    nullable?: boolean;
    hasDefault?: boolean;
    valueMode?: 'constant' | 'dynamic' | 'variable';
    constantValue?: string | number | boolean | null;
    upstreamColumn?: string;
    aggregateFn?: 'MAX' | 'MIN' | 'COUNT' | 'SUM';
    variableName?: string;
  }>;
  upstreamSourceNode?: {
    connectionId: number;
    database: string;
    schema: string;
    table: string;
  };
}): { graph: PipelineGraphDef; validation: ReturnType<typeof validatePipelineGraph> } {
  const nodes: PipelineNodeDef[] = [];
  const edges: PipelineEdgeDef[] = [];
  const srcCompId = getComponentById(`src_${params.connectionType}`) ? `src_${params.connectionType}` : 'src_sqlserver';

  let upstreamAggId: string | null = null;
  const dynamicParams = params.parameters.filter((p) => p.valueMode === 'dynamic' && p.upstreamColumn);

  if (params.upstreamSourceNode && dynamicParams.length > 0) {
    const srcId = 'src_upstream';
    nodes.push({
      id: srcId,
      componentId: srcCompId,
      label: params.upstreamSourceNode.table,
      category: 'sources',
      config: {
        connectionId: String(params.upstreamSourceNode.connectionId),
        database: params.upstreamSourceNode.database,
        schema: params.upstreamSourceNode.schema,
        table: params.upstreamSourceNode.table,
        objectType: 'table',
        extractionMode: 'full',
        columns: dynamicParams.map((p) => p.upstreamColumn!).join(', '),
        readOnly: true,
      },
      status: 'configured',
    });

    upstreamAggId = 'agg_sp_params';
    nodes.push({
      id: upstreamAggId,
      componentId: 'tr_aggregate',
      label: `Compute Dynamic Parameter(s)`,
      category: 'transformations',
      config: {
        engine: 'polars',
        aggregations: JSON.stringify(
          dynamicParams.map((p) => ({
            fn: p.aggregateFn ?? 'MAX',
            column: p.upstreamColumn,
            output: `${(p.aggregateFn ?? 'MAX').toLowerCase()}_${p.upstreamColumn}`,
          })),
        ),
      },
      status: 'configured',
    });
    edges.push({ id: 'e_src_agg', source: srcId, target: upstreamAggId, edgeType: 'data' });
  }

  const compiledParams: CompiledStoredProcedureParam[] = params.parameters.map((p) => {
    const mode = p.valueMode ?? (p.upstreamColumn ? 'dynamic' : 'constant');
    const outField = p.upstreamColumn
      ? `${(p.aggregateFn ?? 'MAX').toLowerCase()}_${p.upstreamColumn}`
      : undefined;
    return {
      name: p.name.startsWith('@') ? p.name : `@${p.name}`,
      dataType: p.dataType,
      direction: p.direction ?? 'IN',
      nullable: Boolean(p.nullable),
      valueMode: mode,
      ...(mode === 'constant' ? { constantValue: p.constantValue ?? '' } : {}),
      ...(mode === 'dynamic' && upstreamAggId
        ? { upstreamNodeId: upstreamAggId, upstreamOutputField: outField }
        : {}),
      ...(mode === 'variable' ? { variableName: p.variableName ?? '' } : {}),
    };
  });

  const spId = 'sp_source';
  nodes.push({
    id: spId,
    componentId: srcCompId,
    label: params.procedureName,
    category: 'sources',
    description: `Stored procedure ${params.schema}.${params.procedureName} with ${compiledParams.length} parameter(s).`,
    config: {
      connectionId: String(params.connectionId),
      database: params.database,
      schema: params.schema,
      table: params.procedureName,
      objectType: 'stored_procedure',
      extractionMode: 'custom_sql',
      customSql: `EXEC [${params.schema}].[${params.procedureName}]`,
      parameters: compiledParams,
      readOnly: true,
    },
    status: 'configured',
  });

  const dstId = 'dst_staging';
  nodes.push({
    id: dstId,
    componentId: 'dst_parquet',
    label: `Parquet (${params.procedureName})`,
    category: 'destinations',
    config: {
      outputDirectory: `/data/staging/${params.procedureName.toLowerCase()}`,
      compression: 'zstd',
      writeMode: 'overwrite',
    },
    status: 'configured',
  });
  edges.push({ id: 'e_sp_dst', source: spId, target: dstId, edgeType: 'data' });

  const layouted = autoLayoutGraph({
    nodes,
    edges,
    metadata: { description: `Stored procedure workflow for ${params.schema}.${params.procedureName}` },
  });
  return { graph: layouted, validation: validatePipelineGraph(layouted) };
}
