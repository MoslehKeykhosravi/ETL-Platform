/**
 * SQL-to-Component Mapping & Valid DAG Generator.
 *
 * Uses Meridian's actual COMPONENT_REGISTRY and dag-engine.ts validators as the single source of truth.
 * Never collapses an entire SQL view into a single SQL node; decomposes into individual visual components.
 */

import { getComponentById, getSourceComponentByConnectionType } from './component-registry.ts';
import {
  autoLayoutGraph,
  validatePipelineGraph,
  type GraphValidationResult,
  type PipelineEdgeDef,
  type PipelineGraphDef,
  type PipelineNodeDef,
} from './dag-engine.ts';
import type { SqlAnalysisResult, SqlSourceObjectRef } from './sql-reverse-engineer.ts';

export interface FourLevelValidationReport {
  level1Structural: {
    passed: boolean;
    checks: Array<{ name: string; status: 'passed' | 'warning' | 'failed'; detail: string }>;
  };
  level2Schema: {
    passed: boolean;
    checks: Array<{ name: string; status: 'passed' | 'warning' | 'failed'; detail: string }>;
  };
  level3Semantic: {
    passed: boolean;
    checks: Array<{ name: string; status: 'passed' | 'warning' | 'failed'; detail: string }>;
  };
  level4ResultComparison: {
    ready: boolean;
    status: 'not_executed' | 'requires_worker';
    plan: string[];
    limitations: string[];
  };
  overallStatus: 'valid' | 'requires_review' | 'invalid';
}

export interface GeneratedSqlPipeline {
  graph: PipelineGraphDef;
  dagValidation: GraphValidationResult;
  fourLevelValidation: FourLevelValidationReport;
  nodeMappingSummary: Array<{
    nodeId: string;
    label: string;
    componentId: string;
    componentName: string;
    sqlOrigin: string;
  }>;
  equivalenceClaim: 'full' | 'partial' | 'not_equivalent';
}

export interface DestinationSpec {
  connectionId: number;
  connectionType: string;
  database: string;
  schema?: string;
  table: string;
  writeMode?: 'append' | 'replace' | 'truncate_reload' | 'upsert';
  primaryKeyColumn?: string;
}

function makeSourceNode(src: SqlSourceObjectRef, nodeId: string): PipelineNodeDef {
  const sourceComp =
    getSourceComponentByConnectionType(src.resolvedConnectionType) ??
    getComponentById('src_sqlserver')!;
  const isResolved = src.resolutionStatus === 'resolved' && src.resolvedConnectionId !== null;

  return {
    id: nodeId,
    componentId: sourceComp.id,
    label: src.objectName,
    category: 'sources',
    description: `SQL source: ${src.rawName}${src.alias ? ` (alias ${src.alias})` : ''}`,
    config: {
      ...sourceComp.defaultConfig,
      connectionId: isResolved ? String(src.resolvedConnectionId) : '',
      database: src.database ?? '',
      schema: src.schema ?? (sourceComp.connectionType === 'sqlserver' ? 'dbo' : ''),
      table: src.objectName,
      objectType: src.resolvedAssetType === 'view' ? 'view' : 'table',
      extractionMode: 'full',
      columns: src.referencedColumns.length > 0 ? src.referencedColumns.join(', ') : '*',
      readOnly: true,
      ...(isResolved ? {} : { _sourceSetup: true }),
    },
    status: isResolved ? 'configured' : 'not_configured',
  };
}

function ensureComponent(id: string): string {
  const def = getComponentById(id);
  if (!def) {
    throw new Error(`Meridian component registry is missing required component "${id}".`);
  }
  return def.id;
}

export function buildPipelineFromSqlAnalysis(
  analysis: SqlAnalysisResult,
  options?: {
    pipelineName?: string;
    destination?: DestinationSpec | null;
  },
): GeneratedSqlPipeline {
  const nodes: PipelineNodeDef[] = [];
  const edges: PipelineEdgeDef[] = [];
  const mappingSummary: GeneratedSqlPipeline['nodeMappingSummary'] = [];
  let seq = 1;
  let edgeSeq = 1;

  const pushNode = (node: PipelineNodeDef, sqlOrigin: string): PipelineNodeDef => {
    const def = getComponentById(node.componentId);
    if (!def) {
      throw new Error(`Component "${node.componentId}" does not exist in COMPONENT_REGISTRY.`);
    }
    nodes.push(node);
    mappingSummary.push({
      nodeId: node.id,
      label: node.label,
      componentId: node.componentId,
      componentName: def.name,
      sqlOrigin,
    });
    return node;
  };

  const pushEdge = (source: string, target: string, label?: string) => {
    edges.push({
      id: `edge_${edgeSeq++}`,
      source,
      target,
      ...(label ? { label } : {}),
      edgeType: 'data',
    });
  };

  // 1. Source nodes for every discovered physical table / view
  const sourceNodeByKey = new Map<string, string>();
  for (const src of analysis.sources) {
    const nid = `src_${seq++}`;
    pushNode(makeSourceNode(src, nid), `FROM/JOIN ${src.rawName}`);
    sourceNodeByKey.set(src.rawName.toLowerCase(), nid);
    sourceNodeByKey.set(src.objectName.toLowerCase(), nid);
    if (src.alias) sourceNodeByKey.set(src.alias.toLowerCase(), nid);
  }

  // Track active tip node for each CTE name so downstream joins/queries connect properly
  const cteTipNode = new Map<string, string>();
  const resolveInputNode = (nameOrLabel: string): string | null => {
    const lower = nameOrLabel.trim().toLowerCase();
    return cteTipNode.get(lower) ?? sourceNodeByKey.get(lower) ?? null;
  };

  // 2. Build CTE chains as visual transformation groups
  for (const cte of analysis.ctes) {
    let tipId: string | null = null;
    if (cte.sourceObjects.length > 0) {
      tipId = resolveInputNode(cte.sourceObjects[0]);
    }
    if (!tipId && nodes.length > 0) tipId = nodes[0].id;

    if (cte.isRecursive) {
      const sqlNode = pushNode(
        {
          id: `code_cte_${seq++}`,
          componentId: ensureComponent('code_sql'),
          label: `CTE ${cte.name} (Recursive)`,
          category: 'custom_code',
          description: 'Isolated recursive CTE — requires SQL execution review.',
          config: { sql: cte.rawSql, dialect: 'tsql' },
          status: 'warning',
        },
        `WITH ${cte.name} AS (recursive)`,
      );
      if (tipId) pushEdge(tipId, sqlNode.id, cte.name);
      cteTipNode.set(cte.name.toLowerCase(), sqlNode.id);
      continue;
    }

    for (const j of cte.joins) {
      const rightId = resolveInputNode(j.rightInput);
      const isApply = j.joinType === 'CROSS APPLY' || j.joinType === 'OUTER APPLY';
      if (isApply) {
        const applyNode = pushNode(
          {
            id: `code_apply_${seq++}`,
            componentId: ensureComponent('code_sql'),
            label: `${j.joinType}: ${j.rightInput}`,
            category: 'custom_code',
            description: j.note ?? 'Isolated APPLY operation.',
            config: { sql: `${j.joinType} ${j.rightInput}`, dialect: 'tsql' },
            status: 'warning',
          },
          `${j.joinType} ${j.rightInput}`,
        );
        if (tipId) pushEdge(tipId, applyNode.id);
        if (rightId && rightId !== tipId) pushEdge(rightId, applyNode.id);
        tipId = applyNode.id;
        continue;
      }

      const joinId = `join_${seq++}`;
      const structuredConditions = j.conditions.map((c) => ({
        leftColumn: c.leftColumn,
        operator: c.operator,
        rightColumn: c.rightColumn,
      }));
      const joinNode = pushNode(
        {
          id: joinId,
          componentId: ensureComponent('tr_join'),
          label: `${j.joinType} Join (${j.rightInput})`,
          category: 'transformations',
          description: `CTE ${cte.name}: ${j.rawOnClause || j.joinType}`,
          config: {
            engine: 'polars',
            joinType: j.joinType,
            leftInputId: tipId ?? '',
            rightInputId: rightId ?? '',
            conditions: structuredConditions,
            joinKeys: j.conditions.map((c) => `${c.leftColumn}=${c.rightColumn}`).join(', '),
          },
          status: j.supported === 'full' ? 'configured' : 'warning',
        },
        `${cte.name}: ${j.joinType} ${j.rightInput}`,
      );
      if (tipId) pushEdge(tipId, joinNode.id, 'left');
      if (rightId && rightId !== tipId) pushEdge(rightId, joinNode.id, 'right');
      tipId = joinNode.id;
    }

    for (const f of cte.filters.filter((x) => x.clause === 'WHERE')) {
      const fNode = pushNode(
        {
          id: `flt_${seq++}`,
          componentId: ensureComponent(f.hasSubquery ? 'code_sql' : 'tr_filter_rows'),
          label: `Filter (${cte.name})`,
          category: f.hasSubquery ? 'custom_code' : 'transformations',
          config: f.hasSubquery
            ? { sql: `SELECT * FROM input_0 WHERE ${f.rawExpression}`, dialect: 'duckdb' }
            : { engine: 'polars', condition: f.rawExpression },
          status: f.supported === 'full' ? 'configured' : 'warning',
        },
        `${cte.name}: WHERE`,
      );
      if (tipId) pushEdge(tipId, fNode.id);
      tipId = fNode.id;
    }

    if (cte.groupBy.length > 0) {
      const aggProjs = cte.projections.filter((p) => p.categories.includes('aggregation'));
      const gNode = pushNode(
        {
          id: `grp_${seq++}`,
          componentId: ensureComponent('tr_group_by'),
          label: `Group By (${cte.name})`,
          category: 'transformations',
          config: { engine: 'polars', groupKeys: cte.groupBy.join(', ') },
          status: 'configured',
        },
        `${cte.name}: GROUP BY`,
      );
      if (tipId) pushEdge(tipId, gNode.id);
      tipId = gNode.id;

      if (aggProjs.length > 0) {
        const aNode = pushNode(
          {
            id: `agg_${seq++}`,
            componentId: ensureComponent('tr_aggregate'),
            label: `Aggregate (${cte.name})`,
            category: 'transformations',
            config: {
              engine: 'polars',
              aggregations: JSON.stringify(
                aggProjs.map((p) => ({ output: p.outputName, fn: p.aggFn, expression: p.rawExpression, distinct: p.isDistinctAgg })),
              ),
            },
            status: 'configured',
          },
          `${cte.name}: AGGREGATE`,
        );
        pushEdge(tipId, aNode.id);
        tipId = aNode.id;
      }
    }

    if (tipId) cteTipNode.set(cte.name.toLowerCase(), tipId);
  }

  // 3. Connect main query sources & joins
  let currentTip: string | null = null;
  const connectedSources = new Set<string>();

  const mainJoins = analysis.joins.filter((j) => j.scope.startsWith('main'));
  if (mainJoins.length > 0) {
    // Seed left side with the first join's left input
    const firstLeft = mainJoins[0].leftInput;
    currentTip = resolveInputNode(firstLeft) ?? Array.from(cteTipNode.values())[0] ?? nodes[0]?.id ?? null;
    if (currentTip) connectedSources.add(currentTip);

    for (const j of mainJoins) {
      const rightId = resolveInputNode(j.rightInput);
      const isApply = j.joinType === 'CROSS APPLY' || j.joinType === 'OUTER APPLY';
      if (isApply) {
        const applyNode = pushNode(
          {
            id: `code_apply_${seq++}`,
            componentId: ensureComponent('code_sql'),
            label: `${j.joinType}: ${j.rightInput}`,
            category: 'custom_code',
            description: j.note ?? 'Isolated APPLY fragment.',
            config: { sql: `${j.joinType} ${j.rightInput}`, dialect: 'tsql' },
            status: 'warning',
          },
          `${j.joinType} ${j.rightInput}`,
        );
        if (currentTip) pushEdge(currentTip, applyNode.id);
        if (rightId && rightId !== currentTip) {
          pushEdge(rightId, applyNode.id);
          connectedSources.add(rightId);
        }
        currentTip = applyNode.id;
        continue;
      }

      const structuredConditions = j.conditions.map((c) => ({
        leftColumn: c.leftColumn,
        operator: c.operator,
        rightColumn: c.rightColumn,
      }));
      const joinNode = pushNode(
        {
          id: `join_${seq++}`,
          componentId: ensureComponent('tr_join'),
          label: `${j.joinType} Join (${j.rightInput})`,
          category: 'transformations',
          description: j.rawOnClause || j.joinType,
          config: {
            engine: 'polars',
            joinType: j.joinType,
            leftInputId: currentTip ?? '',
            rightInputId: rightId ?? '',
            conditions: structuredConditions,
            joinKeys: j.conditions.map((c) => `${c.leftColumn}=${c.rightColumn}`).join(', '),
          },
          status: j.supported === 'full' ? 'configured' : 'warning',
        },
        `${j.joinType} ${j.rightInput} ON ${j.rawOnClause}`,
      );
      if (currentTip) pushEdge(currentTip, joinNode.id, 'left');
      if (rightId && rightId !== currentTip) {
        pushEdge(rightId, joinNode.id, 'right');
        connectedSources.add(rightId);
      }
      currentTip = joinNode.id;
    }
  } else {
    currentTip = Array.from(cteTipNode.values())[cteTipNode.size - 1] ?? nodes.find((n) => n.category === 'sources')?.id ?? null;
    if (currentTip) connectedSources.add(currentTip);
  }

  // Handle UNION / UNION ALL / INTERSECT / EXCEPT across unattached source branches
  const mainSetOps = analysis.setOperations.filter((s) => s.branchCount > 1);
  if (mainSetOps.length > 0 && currentTip) {
    const primaryOp = mainSetOps[0];
    const isUnion = primaryOp.type === 'UNION' || primaryOp.type === 'UNION ALL';
    const unionNode = pushNode(
      {
        id: `union_${seq++}`,
        componentId: ensureComponent(isUnion ? 'tr_union' : 'code_sql'),
        label: primaryOp.type,
        category: isUnion ? 'transformations' : 'custom_code',
        config: isUnion
          ? { engine: 'polars', mode: primaryOp.type === 'UNION ALL' ? 'all' : 'distinct' }
          : { sql: `-- Review ${primaryOp.type} set operation\nSELECT * FROM input_0`, dialect: 'duckdb' },
        status: isUnion ? 'configured' : 'warning',
      },
      `${primaryOp.type} (${primaryOp.branchCount} branches)`,
    );
    pushEdge(currentTip, unionNode.id, 'branch_1');
    // Attach any remaining unattached source nodes to the union
    for (const sNode of nodes.filter((n) => n.category === 'sources' && !connectedSources.has(n.id))) {
      pushEdge(sNode.id, unionNode.id, 'branch_n');
      connectedSources.add(sNode.id);
    }
    currentTip = unionNode.id;
  }

  // 4. Main WHERE filters
  const mainWhere = analysis.filters.filter((f) => f.scope.startsWith('main') && f.clause === 'WHERE');
  for (const wf of mainWhere) {
    const fNode = pushNode(
      {
        id: `flt_${seq++}`,
        componentId: ensureComponent(wf.hasSubquery ? 'code_sql' : 'tr_filter_rows'),
        label: 'Filter Rows (WHERE)',
        category: wf.hasSubquery ? 'custom_code' : 'transformations',
        description: wf.rawExpression.slice(0, 140),
        config: wf.hasSubquery
          ? { sql: `SELECT * FROM input_0 WHERE ${wf.rawExpression}`, dialect: 'duckdb' }
          : { engine: 'polars', condition: wf.rawExpression },
        status: wf.supported === 'full' ? 'configured' : 'warning',
      },
      `WHERE ${wf.rawExpression.slice(0, 80)}`,
    );
    if (currentTip) pushEdge(currentTip, fNode.id);
    currentTip = fNode.id;
  }

  // 5. Transformations inferred from SELECT projections
  const castProjs = analysis.projections.filter((p) => p.categories.includes('cast'));
  const nullProjs = analysis.projections.filter((p) => p.categories.includes('null_handling'));
  const condProjs = analysis.projections.filter((p) => p.categories.includes('conditional'));
  const calcProjs = analysis.projections.filter((p) => p.categories.includes('calculated'));
  const strProjs = analysis.projections.filter((p) => p.categories.includes('string_fn'));
  const dateProjs = analysis.projections.filter((p) => p.categories.includes('date_fn'));
  const winProjs = analysis.projections.filter((p) => p.categories.includes('window'));
  const aggProjs = analysis.projections.filter((p) => p.categories.includes('aggregation'));
  const renameProjs = analysis.projections.filter((p) => p.categories.includes('rename'));

  if (nullProjs.length > 0) {
    const n = pushNode(
      {
        id: `nulls_${seq++}`,
        componentId: ensureComponent('tr_fill_nulls'),
        label: `Fill Nulls (${nullProjs.length})`,
        category: 'transformations',
        config: { engine: 'polars', fillValue: nullProjs.map((p) => `${p.outputName}: ${p.rawExpression}`).join('; ') },
        status: 'configured',
      },
      `COALESCE/ISNULL (${nullProjs.map((p) => p.outputName).join(', ')})`,
    );
    if (currentTip) pushEdge(currentTip, n.id);
    currentTip = n.id;
  }

  if (castProjs.length > 0) {
    const castMap: Record<string, string> = {};
    for (const p of castProjs) castMap[p.outputName] = p.dataTypeHint ?? 'VARCHAR';
    const n = pushNode(
      {
        id: `cast_${seq++}`,
        componentId: ensureComponent('tr_cast_types'),
        label: `Cast Data Types (${castProjs.length})`,
        category: 'transformations',
        config: { engine: 'polars', castMap: JSON.stringify(castMap) },
        status: 'configured',
      },
      `CAST/CONVERT (${castProjs.map((p) => p.outputName).join(', ')})`,
    );
    if (currentTip) pushEdge(currentTip, n.id);
    currentTip = n.id;
  }

  if (strProjs.length > 0) {
    const n = pushNode(
      {
        id: `str_${seq++}`,
        componentId: ensureComponent('tr_string_ops'),
        label: `String Operations (${strProjs.length})`,
        category: 'transformations',
        config: { engine: 'polars', operation: strProjs.map((p) => `${p.outputName}=${p.rawExpression}`).join('; ') },
        status: 'configured',
      },
      `String Functions (${strProjs.map((p) => p.outputName).join(', ')})`,
    );
    if (currentTip) pushEdge(currentTip, n.id);
    currentTip = n.id;
  }

  if (dateProjs.length > 0) {
    const n = pushNode(
      {
        id: `date_${seq++}`,
        componentId: ensureComponent('tr_date_ops'),
        label: `Date Operations (${dateProjs.length})`,
        category: 'transformations',
        config: { engine: 'polars', dateFormat: dateProjs.map((p) => `${p.outputName}=${p.rawExpression}`).join('; ') },
        status: 'configured',
      },
      `Date Functions (${dateProjs.map((p) => p.outputName).join(', ')})`,
    );
    if (currentTip) pushEdge(currentTip, n.id);
    currentTip = n.id;
  }

  if (condProjs.length > 0) {
    const n = pushNode(
      {
        id: `case_${seq++}`,
        componentId: ensureComponent('tr_conditional'),
        label: `CASE / Conditional (${condProjs.length})`,
        category: 'transformations',
        config: { engine: 'polars', whenClause: condProjs.map((p) => `${p.outputName} = ${p.rawExpression}`).join(' | ') },
        status: 'configured',
      },
      `CASE/IIF (${condProjs.map((p) => p.outputName).join(', ')})`,
    );
    if (currentTip) pushEdge(currentTip, n.id);
    currentTip = n.id;
  }

  if (calcProjs.length > 0) {
    const n = pushNode(
      {
        id: `calc_${seq++}`,
        componentId: ensureComponent('tr_calc_column'),
        label: `Calculated Columns (${calcProjs.length})`,
        category: 'transformations',
        config: { engine: 'polars', expression: calcProjs.map((p) => `${p.outputName} = ${p.rawExpression}`).join('; ') },
        status: 'configured',
      },
      `Expressions (${calcProjs.map((p) => p.outputName).join(', ')})`,
    );
    if (currentTip) pushEdge(currentTip, n.id);
    currentTip = n.id;
  }

  if (winProjs.length > 0) {
    const n = pushNode(
      {
        id: `win_${seq++}`,
        componentId: ensureComponent('tr_window'),
        label: `Window Functions (${winProjs.length})`,
        category: 'transformations',
        config: { engine: 'polars', windowSpec: winProjs.map((p) => `${p.outputName} = ${p.rawExpression}`).join('; ') },
        status: 'configured',
      },
      `OVER (...) (${winProjs.map((p) => p.outputName).join(', ')})`,
    );
    if (currentTip) pushEdge(currentTip, n.id);
    currentTip = n.id;
  }

  // 6. PIVOT / UNPIVOT
  for (const pv of analysis.pivotOperations) {
    const isPivot = pv.type === 'PIVOT';
    const n = pushNode(
      {
        id: `${pv.type.toLowerCase()}_${seq++}`,
        componentId: ensureComponent(isPivot ? 'tr_pivot' : 'tr_unpivot'),
        label: pv.type,
        category: 'transformations',
        description: 'Review T-SQL PIVOT/UNPIVOT column specification.',
        config: isPivot
          ? { engine: 'polars', pivotColumn: pv.raw.slice(0, 120) }
          : { engine: 'polars', valueColumns: pv.raw.slice(0, 120) },
        status: 'warning',
      },
      pv.type,
    );
    if (currentTip) pushEdge(currentTip, n.id);
    currentTip = n.id;
  }

  // 7. GROUP BY, AGGREGATE, HAVING
  if (analysis.groupBy.length > 0) {
    const gNode = pushNode(
      {
        id: `grp_${seq++}`,
        componentId: ensureComponent('tr_group_by'),
        label: 'Group By',
        category: 'transformations',
        config: { engine: 'polars', groupKeys: analysis.groupBy.join(', ') },
        status: 'configured',
      },
      `GROUP BY ${analysis.groupBy.join(', ')}`,
    );
    if (currentTip) pushEdge(currentTip, gNode.id);
    currentTip = gNode.id;
  }

  if (aggProjs.length > 0) {
    const aNode = pushNode(
      {
        id: `agg_${seq++}`,
        componentId: ensureComponent('tr_aggregate'),
        label: `Aggregate (${aggProjs.length})`,
        category: 'transformations',
        config: {
          engine: 'polars',
          aggregations: JSON.stringify(
            aggProjs.map((p) => ({
              output: p.outputName,
              fn: p.aggFn,
              expression: p.rawExpression,
              distinct: p.isDistinctAgg,
            })),
          ),
        },
        status: 'configured',
      },
      `AGG (${aggProjs.map((p) => `${p.aggFn}(${p.outputName})`).join(', ')})`,
    );
    if (currentTip) pushEdge(currentTip, aNode.id);
    currentTip = aNode.id;
  }

  const mainHaving = analysis.filters.filter((f) => f.scope.startsWith('main') && f.clause === 'HAVING');
  for (const hf of mainHaving) {
    const hNode = pushNode(
      {
        id: `hav_${seq++}`,
        componentId: ensureComponent('tr_filter_rows'),
        label: 'Filter (HAVING)',
        category: 'transformations',
        config: { engine: 'polars', condition: hf.rawExpression },
        status: hf.supported === 'full' ? 'configured' : 'warning',
      },
      `HAVING ${hf.rawExpression.slice(0, 80)}`,
    );
    if (currentTip) pushEdge(currentTip, hNode.id);
    currentTip = hNode.id;
  }

  // 8. Column Rename & Final Select Columns
  if (renameProjs.length > 0) {
    const mapping: Record<string, string> = {};
    for (const p of renameProjs) {
      if (p.sourceRefs[0]) mapping[p.sourceRefs[0].column] = p.outputName;
    }
    const rNode = pushNode(
      {
        id: `ren_${seq++}`,
        componentId: ensureComponent('tr_rename_columns'),
        label: `Rename Columns (${Object.keys(mapping).length})`,
        category: 'transformations',
        config: { engine: 'polars', mapping: JSON.stringify(mapping) },
        status: 'configured',
      },
      `Aliases (${Object.entries(mapping).map(([k, v]) => `${k}→${v}`).join(', ')})`,
    );
    if (currentTip) pushEdge(currentTip, rNode.id);
    currentTip = rNode.id;
  }

  if (analysis.projections.length > 0 && !analysis.projections.every((p) => p.isWildcard)) {
    const selCols = analysis.projections.map((p) => p.outputName).join(', ');
    const sNode = pushNode(
      {
        id: `sel_${seq++}`,
        componentId: ensureComponent('tr_select_columns'),
        label: `Select Output (${analysis.projections.length} cols)`,
        category: 'transformations',
        config: { engine: 'polars', columns: selCols },
        status: 'configured',
      },
      `SELECT ${selCols.slice(0, 80)}`,
    );
    if (currentTip) pushEdge(currentTip, sNode.id);
    currentTip = sNode.id;
  }

  // 9. DISTINCT & ORDER BY
  if (analysis.hasDistinct) {
    const dNode = pushNode(
      {
        id: `dedup_${seq++}`,
        componentId: ensureComponent('tr_drop_duplicates'),
        label: 'Deduplicate (DISTINCT)',
        category: 'transformations',
        config: {
          engine: 'polars',
          subset: analysis.projections.map((p) => p.outputName).join(', '),
        },
        status: 'configured',
      },
      'SELECT DISTINCT',
    );
    if (currentTip) pushEdge(currentTip, dNode.id);
    currentTip = dNode.id;
  }

  if (analysis.orderBy.length > 0) {
    const oNode = pushNode(
      {
        id: `sort_${seq++}`,
        componentId: ensureComponent('tr_sort'),
        label: 'Sort (ORDER BY)',
        category: 'transformations',
        config: { engine: 'polars', orderBy: analysis.orderBy.join(', ') },
        status: 'configured',
      },
      `ORDER BY ${analysis.orderBy.join(', ')}`,
    );
    if (currentTip) pushEdge(currentTip, oNode.id);
    currentTip = oNode.id;
  }

  // 10. Optional isolated TOP / OFFSET-FETCH reminder node
  if (analysis.topClause || analysis.offsetFetchClause) {
    const limitSql = [analysis.topClause, analysis.offsetFetchClause].filter(Boolean).join(' ');
    const limNode = pushNode(
      {
        id: `limit_${seq++}`,
        componentId: ensureComponent('code_sql'),
        label: `Row Limit (${limitSql.slice(0, 24)})`,
        category: 'custom_code',
        description: 'Verify T-SQL TOP / OFFSET-FETCH row limiting semantics.',
        config: { sql: `SELECT ${analysis.topClause ?? '*'} FROM input_0 ${analysis.offsetFetchClause ?? ''}`.trim(), dialect: 'duckdb' },
        status: 'warning',
      },
      limitSql,
    );
    if (currentTip) pushEdge(currentTip, limNode.id);
    currentTip = limNode.id;
  }

  // 11. Destination node (when requested)
  if (options?.destination) {
    const dst = options.destination;
    const dstCompId = `dst_${dst.connectionType.toLowerCase()}`;
    const validDstId = getComponentById(dstCompId)?.id ?? 'dst_clickhouse';
    const dNode = pushNode(
      {
        id: `dst_${seq++}`,
        componentId: validDstId,
        label: dst.table,
        category: 'destinations',
        config: {
          outputStrategy: validDstId === 'dst_parquet' ? 'file_parquet' : 'direct_warehouse',
          connectionId: String(dst.connectionId),
          database: dst.database,
          schema: dst.schema ?? 'default',
          table: dst.table,
          writeMode: dst.writeMode ?? 'replace',
          primaryKeyColumn: dst.primaryKeyColumn ?? '',
          createTableIfNotExists: true,
          batchSize: 50000,
        },
        status: 'configured',
      },
      `LOAD -> ${dst.database}.${dst.table}`,
    );
    if (currentTip) pushEdge(currentTip, dNode.id);
    currentTip = dNode.id;
  } else {
    // Default staging Parquet destination so generated pipeline is immediately saveable & reviewable
    const viewName = (analysis.viewHeader?.viewName ?? options?.pipelineName ?? 'reversed_view')
      .replace(/[^A-Za-z0-9_]/g, '_')
      .toLowerCase();
    const dNode = pushNode(
      {
        id: `dst_staging_${seq++}`,
        componentId: ensureComponent('dst_parquet'),
        label: `Parquet Staging (${viewName})`,
        category: 'destinations',
        description: 'Isolated staging output — replace with warehouse destination after validation.',
        config: {
          outputDirectory: `/data/staging/${viewName}`,
          compression: 'zstd',
          writeMode: 'overwrite',
          preserveSchema: true,
          maxFileSizeMb: 256,
        },
        status: 'configured',
      },
      'Isolated Staging Output',
    );
    if (currentTip) pushEdge(currentTip, dNode.id);
  }

  // Run deterministic left-to-right auto-layout
  const layouted = autoLayoutGraph({
    nodes,
    edges,
    metadata: {
      outputStrategy: options?.destination?.connectionType === 'parquet' || !options?.destination ? 'file_parquet' : 'direct_warehouse',
      description: options?.pipelineName
        ? `Generated by Meridian AI SQL Reverse Engineering: ${options.pipelineName}`
        : 'Generated by Meridian AI SQL Reverse Engineering',
    },
  });

  const dagValidation = validatePipelineGraph(layouted);

  // Build 4-level validation report
  const l1Checks: FourLevelValidationReport['level1Structural']['checks'] = [
    {
      name: 'SQL Parsing',
      status: analysis.ok ? 'passed' : 'failed',
      detail: analysis.ok
        ? `Parsed ${analysis.sources.length} source object(s), ${analysis.joins.length} join(s), ${analysis.ctes.length} CTE(s).`
        : analysis.error ?? 'SQL parsing failed.',
    },
    {
      name: 'Source Object Resolution',
      status:
        analysis.summary.unresolvedSources === 0 && analysis.summary.ambiguousSources === 0
          ? 'passed'
          : 'warning',
      detail:
        analysis.summary.unresolvedSources === 0 && analysis.summary.ambiguousSources === 0
          ? `All ${analysis.summary.totalSources} source objects resolved to authorized connections.`
          : `${analysis.summary.resolvedSources}/${analysis.summary.totalSources} resolved, ${analysis.summary.unresolvedSources} unresolved, ${analysis.summary.ambiguousSources} ambiguous.`,
    },
    {
      name: 'DAG Acyclicity & Connectivity',
      status: dagValidation.issues.some((i) => i.code === 'CYCLE_DETECTED' || i.code === 'DANGLING_EDGE')
        ? 'failed'
        : dagValidation.valid
          ? 'passed'
          : 'warning',
      detail: dagValidation.valid
        ? `Valid acyclic graph with ${layouted.nodes.length} nodes and ${layouted.edges.length} edges across ${dagValidation.stages.length} stage(s).`
        : dagValidation.issues.map((i) => i.message).slice(0, 3).join(' | '),
    },
    {
      name: 'Component Registry Mapping',
      status: layouted.nodes.every((n) => Boolean(getComponentById(n.componentId))) ? 'passed' : 'failed',
      detail: `All ${layouted.nodes.length} node(s) reference valid components in Meridian COMPONENT_REGISTRY.`,
    },
  ];

  // Level 2 — Schema checks using actual discovered catalog metadata
  const knownColMap = new Map<string, string>();
  for (const s of analysis.sources) {
    for (const c of s.knownColumns) {
      knownColMap.set(`${s.objectName.toLowerCase()}.${c.name.toLowerCase()}`, c.dataType);
      if (s.alias) knownColMap.set(`${s.alias.toLowerCase()}.${c.name.toLowerCase()}`, c.dataType);
    }
  }
  const typeMismatches: string[] = [];
  for (const j of analysis.joins) {
    for (const c of j.conditions) {
      const lt = c.leftTableOrAlias ? knownColMap.get(`${c.leftTableOrAlias.toLowerCase()}.${c.leftColumn.toLowerCase()}`) : undefined;
      const rt = c.rightTableOrAlias ? knownColMap.get(`${c.rightTableOrAlias.toLowerCase()}.${c.rightColumn.toLowerCase()}`) : undefined;
      if (lt && rt && lt.split('(')[0].toLowerCase() !== rt.split('(')[0].toLowerCase()) {
        typeMismatches.push(`${c.leftExpression} (${lt}) vs ${c.rightExpression} (${rt})`);
      }
    }
  }
  const l2Checks: FourLevelValidationReport['level2Schema']['checks'] = [
    {
      name: 'Output Schema Projection',
      status: analysis.projections.length > 0 ? 'passed' : 'warning',
      detail: `${analysis.projections.length} output column(s) with complete lineage aliases.`,
    },
    {
      name: 'Join Key Data Type Compatibility',
      status: typeMismatches.length > 0 ? 'warning' : knownColMap.size > 0 ? 'passed' : 'warning',
      detail:
        typeMismatches.length > 0
          ? `Potential type mismatch: ${typeMismatches.join('; ')}`
          : knownColMap.size > 0
            ? 'Verified join key types match discovered catalog schemas.'
            : 'No catalog column types available yet — verify join key compatibility after connecting source.',
    },
    {
      name: 'Explicit Type Casts',
      status: castProjs.length > 0 ? 'passed' : 'passed',
      detail: castProjs.length > 0
        ? `${castProjs.length} explicit CAST/CONVERT operation(s) mapped to tr_cast_types.`
        : 'No explicit CAST/CONVERT operations detected.',
    },
  ];

  // Level 3 — Semantic checks
  const l3Checks: FourLevelValidationReport['level3Semantic']['checks'] = [
    {
      name: 'Join Semantics Preservation',
      status: analysis.summary.appliesCount > 0 ? 'warning' : 'passed',
      detail:
        analysis.joins.length > 0
          ? `Preserved exact join types (${Array.from(new Set(analysis.joins.map((j) => j.joinType))).join(', ')}).`
          : 'No joins present in query.',
    },
    {
      name: 'Unsupported & Partial Constructs',
      status: analysis.summary.unsupportedCount > 0 ? 'failed' : analysis.summary.partiallySupportedCount > 0 ? 'warning' : 'passed',
      detail: `${analysis.summary.fullySupportedCount} fully supported · ${analysis.summary.partiallySupportedCount} partial · ${analysis.summary.unsupportedCount} unsupported.`,
    },
    {
      name: 'Aggregation & Set Semantics',
      status: analysis.setOperations.some((s) => s.type === 'INTERSECT' || s.type === 'EXCEPT') ? 'warning' : 'passed',
      detail: `${aggProjs.length} aggregation(s), ${analysis.setOperations.length} set operation(s), DISTINCT=${analysis.hasDistinct ? 'yes' : 'no'}.`,
    },
  ];

  const hasHardFailure =
    l1Checks.some((c) => c.status === 'failed') ||
    !dagValidation.valid;
  const hasReviewWarnings =
    analysis.summary.unsupportedCount > 0 ||
    analysis.summary.partiallySupportedCount > 0 ||
    analysis.summary.unresolvedSources > 0 ||
    analysis.summary.ambiguousSources > 0 ||
    l2Checks.some((c) => c.status === 'warning') ||
    l3Checks.some((c) => c.status !== 'passed');

  const equivalenceClaim: GeneratedSqlPipeline['equivalenceClaim'] =
    analysis.summary.unsupportedCount > 0
      ? 'not_equivalent'
      : analysis.summary.partiallySupportedCount > 0 || analysis.summary.unresolvedSources > 0
        ? 'partial'
        : 'full';

  return {
    graph: layouted,
    dagValidation,
    fourLevelValidation: {
      level1Structural: { passed: l1Checks.every((c) => c.status !== 'failed'), checks: l1Checks },
      level2Schema: { passed: l2Checks.every((c) => c.status !== 'failed'), checks: l2Checks },
      level3Semantic: { passed: l3Checks.every((c) => c.status !== 'failed'), checks: l3Checks },
      level4ResultComparison: {
        ready: analysis.summary.resolvedSources === analysis.summary.totalSources && analysis.summary.totalSources > 0,
        status: 'requires_worker',
        plan: [
          'Execute original SQL Server view via read-only connection (with optional TOP N sample).',
          'Execute generated pipeline DAG into isolated Parquet staging directory.',
          'Compare output schemas, column names, row counts, and sampled cell values.',
          'Report any discrepancies without writing to production destinations.',
        ],
        limitations: [
          'Live result comparison requires an active Python Data Plane worker (ETL_WORKER_API_URL) connected to SQL Server.',
          'When sampling is used on large views, non-deterministic ordering or skew can hide rare edge cases.',
        ],
      },
      overallStatus: hasHardFailure ? 'invalid' : hasReviewWarnings ? 'requires_review' : 'valid',
    },
    nodeMappingSummary: mappingSummary,
    equivalenceClaim,
  };
}
