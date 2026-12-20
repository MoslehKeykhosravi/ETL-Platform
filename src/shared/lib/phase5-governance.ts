import type { MetadataAssetDTO, MetadataColumn } from '../types/platform';

// --- 1. Column-Level Lineage Parser & Impact Tracer ---

export type LineageTransformType =
  | 'direct'
  | 'rename'
  | 'cast'
  | 'expression'
  | 'aggregation'
  | 'string_clean'
  | 'derived';

export interface ColumnLineageEdge {
  id: string;
  sourceTable: string;
  sourceColumn: string;
  targetTable: string;
  targetColumn: string;
  transformType: LineageTransformType;
  expression: string;
  pipelineCode?: string;
}

export interface TransformStepInput {
  op: string;
  column?: string;
  from?: string;
  to?: string;
  columns?: string[];
  mapping?: Record<string, string>;
  dataType?: string;
  expression?: string;
}

const SQL_KEYWORDS = new Set([
  'SELECT',
  'DISTINCT',
  'FROM',
  'WHERE',
  'AS',
  'CAST',
  'COALESCE',
  'NULLIF',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'AND',
  'OR',
  'NOT',
  'NULL',
  'IS',
  'IN',
  'SUM',
  'COUNT',
  'AVG',
  'MIN',
  'MAX',
  'UPPER',
  'LOWER',
  'TRIM',
  'LTRIM',
  'RTRIM',
  'SUBSTRING',
  'CONCAT',
  'ROUND',
  'DATE',
  'INT',
  'BIGINT',
  'DECIMAL',
  'NUMERIC',
  'VARCHAR',
  'NVARCHAR',
  'TEXT',
  'BOOLEAN',
  'TIMESTAMP',
  'DATETIME2',
  'FLOAT',
  'DOUBLE',
  'TRUE',
  'FALSE',
]);

function stripSqlComments(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitTopLevelComma(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let current = '';

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '(') depth += 1;
      else if (ch === ')' && depth > 0) depth -= 1;
      else if (ch === ',' && depth === 0) {
        if (current.trim()) parts.push(current.trim());
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function cleanIdentifier(raw: string): string {
  return raw.trim().replace(/^[["`]+|[\]"`]+$/g, '');
}

function stripStringLiterals(expr: string): string {
  return expr.replace(/'(?:''|[^'])*'/g, "''");
}

function detectTransformType(expr: string, srcCol: string, targetCol: string): LineageTransformType {
  const upper = expr.toUpperCase();
  if (/\b(SUM|COUNT|AVG|MIN|MAX)\s*\(/.test(upper)) return 'aggregation';
  if (/\bCAST\s*\(/.test(upper)) return 'cast';
  if (/\b(UPPER|LOWER|TRIM|LTRIM|RTRIM)\s*\(/.test(upper)) return 'string_clean';
  if (/[+\-*/]|\bCASE\b|\bCOALESCE\b|\bCONCAT\b|\bSUBSTRING\b|\bROUND\b/.test(upper)) {
    return 'expression';
  }
  if (srcCol.toLowerCase() !== targetCol.toLowerCase()) return 'rename';
  return 'direct';
}

function extractSourceRefs(expr: string, defaultTable: string): Array<{ table: string; column: string }> {
  const sanitized = stripStringLiterals(expr);
  const tokens = sanitized.match(/[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?/g) ?? [];
  const refs: Array<{ table: string; column: string }> = [];
  const seen = new Set<string>();

  for (const raw of tokens) {
    if (raw.includes('.')) {
      const [prefix, col] = raw.split('.');
      if (!prefix || !col) continue;
      if (SQL_KEYWORDS.has(col.toUpperCase())) continue;
      const key = `${prefix.toLowerCase()}.${col.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ table: prefix, column: col });
      }
    } else {
      if (SQL_KEYWORDS.has(raw.toUpperCase())) continue;
      // Ignore function names immediately followed by '(' in the sanitized expression
      const fnCheck = new RegExp(`\\b${raw}\\s*\\(`);
      if (fnCheck.test(sanitized)) continue;
      const key = `${defaultTable.toLowerCase()}.${raw.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ table: defaultTable, column: raw });
      }
    }
  }
  return refs;
}

export function parseSqlColumnLineage(
  sql: string,
  targetTable: string,
  fallbackSourceTable = 'unknown_source',
): { sourceTables: string[]; edges: ColumnLineageEdge[]; error?: string } {
  const cleaned = stripSqlComments(sql);
  if (!cleaned) {
    return { sourceTables: [], edges: [], error: 'SQL query is empty.' };
  }

  const upper = cleaned.toUpperCase();
  if (!upper.startsWith('SELECT ')) {
    return { sourceTables: [], edges: [], error: 'Only read-only SELECT statements can be parsed.' };
  }
  if (/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|MERGE|EXEC|CREATE)\b/.test(upper)) {
    return { sourceTables: [], edges: [], error: 'Mutating SQL statements are not permitted in lineage parser.' };
  }

  // Locate top-level FROM keyword
  let depth = 0;
  let inSingle = false;
  let fromIndex = -1;
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle) {
      if (ch === '(') depth += 1;
      else if (ch === ')' && depth > 0) depth -= 1;
      else if (depth === 0 && upper.slice(i, i + 6) === ' FROM ') {
        fromIndex = i;
        break;
      }
    }
  }

  if (fromIndex === -1) {
    return { sourceTables: [], edges: [], error: 'Could not locate a top-level FROM clause.' };
  }

  const selectClause = cleaned
    .slice(6, fromIndex)
    .replace(/^\s*DISTINCT\s+/i, '')
    .trim();
  const afterFrom = cleaned.slice(fromIndex + 6).trim();

  // Extract primary FROM table & optional alias, plus JOIN tables & aliases
  const aliasToTable = new Map<string, string>();
  const sourceTables: string[] = [];

  const registerTable = (tableRaw: string, aliasRaw?: string) => {
    const tbl = cleanIdentifier(tableRaw);
    if (!tbl || SQL_KEYWORDS.has(tbl.toUpperCase())) return;
    if (!sourceTables.includes(tbl)) sourceTables.push(tbl);
    aliasToTable.set(tbl.toLowerCase(), tbl);
    const short = tbl.split('.').pop();
    if (short) aliasToTable.set(short.toLowerCase(), tbl);
    if (aliasRaw && !['WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'CROSS', 'ON', 'GROUP', 'ORDER', 'LIMIT', 'HAVING'].includes(aliasRaw.toUpperCase())) {
      aliasToTable.set(cleanIdentifier(aliasRaw).toLowerCase(), tbl);
    }
  };

  const fromMatch = afterFrom.match(/^([A-Za-z0-9_."[\]`]+)(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*))?/i);
  if (fromMatch?.[1]) {
    registerTable(fromMatch[1], fromMatch[2]);
  }
  const joinRe = /\bJOIN\s+([A-Za-z0-9_."[\]`]+)(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*))?/gi;
  for (const m of afterFrom.matchAll(joinRe)) {
    if (m[1]) registerTable(m[1], m[2]);
  }

  const defaultSource = sourceTables[0] ?? fallbackSourceTable;
  const projections = splitTopLevelComma(selectClause);
  const edges: ColumnLineageEdge[] = [];

  projections.forEach((rawItem, idx) => {
    const item = rawItem.trim();
    if (!item || item === '*' || item.endsWith('.*')) {
      const wildcardTable = item.endsWith('.*')
        ? aliasToTable.get(cleanIdentifier(item.slice(0, -2)).toLowerCase()) ?? item.slice(0, -2)
        : defaultSource;
      edges.push({
        id: `edge_sql_${idx}_star`,
        sourceTable: wildcardTable,
        sourceColumn: '*',
        targetTable,
        targetColumn: '*',
        transformType: 'direct',
        expression: item,
      });
      return;
    }

    let exprPart = item;
    let targetCol = '';

    const asMatch = item.match(/^(.*)\s+AS\s+([A-Za-z_"`[\]][A-Za-z0-9_"`[\]]*)$/i);
    if (asMatch) {
      exprPart = asMatch[1].trim();
      targetCol = cleanIdentifier(asMatch[2]);
    } else if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(item)) {
      targetCol = cleanIdentifier(item.split('.').pop() ?? item);
    } else {
      const trailingAlias = item.match(/^(.*[)\]])\s+([A-Za-z_][A-Za-z0-9_]*)$/);
      if (trailingAlias && !SQL_KEYWORDS.has(trailingAlias[2].toUpperCase())) {
        exprPart = trailingAlias[1].trim();
        targetCol = cleanIdentifier(trailingAlias[2]);
      } else {
        targetCol = `expr_${idx + 1}`;
      }
    }

    const refs = extractSourceRefs(exprPart, defaultSource);
    if (refs.length === 0) {
      edges.push({
        id: `edge_sql_${idx}_derived`,
        sourceTable: defaultSource,
        sourceColumn: '(literal)',
        targetTable,
        targetColumn: targetCol,
        transformType: 'derived',
        expression: exprPart,
      });
      return;
    }

    refs.forEach((ref, rIdx) => {
      const resolvedTable = aliasToTable.get(ref.table.toLowerCase()) ?? ref.table;
      edges.push({
        id: `edge_sql_${idx}_${rIdx}`,
        sourceTable: resolvedTable,
        sourceColumn: ref.column,
        targetTable,
        targetColumn: targetCol,
        transformType: refs.length > 1 ? 'expression' : detectTransformType(exprPart, ref.column, targetCol),
        expression: exprPart,
      });
    });
  });

  return { sourceTables: sourceTables.length > 0 ? sourceTables : [defaultSource], edges };
}

export function extractLineageFromTransformSteps(
  sourceTable: string,
  targetTable: string,
  sourceColumns: string[],
  steps: TransformStepInput[],
  pipelineCode?: string,
): ColumnLineageEdge[] {
  const active = new Map<string, { sourceColumn: string; transformType: LineageTransformType; expression: string }>();
  for (const col of sourceColumns) {
    active.set(col, { sourceColumn: col, transformType: 'direct', expression: col });
  }

  for (const step of steps) {
    const op = step.op.toLowerCase();
    if (op === 'select' && Array.isArray(step.columns)) {
      const keep = new Set(step.columns);
      for (const col of [...active.keys()]) {
        if (!keep.has(col)) active.delete(col);
      }
    } else if (op === 'drop_columns' && Array.isArray(step.columns)) {
      for (const col of step.columns) active.delete(col);
    } else if (op === 'rename' && step.mapping) {
      for (const [fromCol, toCol] of Object.entries(step.mapping)) {
        const existing = active.get(fromCol);
        if (existing) {
          active.delete(fromCol);
          active.set(toCol, {
            sourceColumn: existing.sourceColumn,
            transformType: 'rename',
            expression: `${fromCol} AS ${toCol}`,
          });
        }
      }
    } else if (op === 'cast' && step.column) {
      const existing = active.get(step.column);
      if (existing) {
        active.set(step.column, {
          sourceColumn: existing.sourceColumn,
          transformType: 'cast',
          expression: `CAST(${step.column} AS ${step.dataType ?? 'unknown'})`,
        });
      }
    } else if ((op === 'trim' || op === 'upper' || op === 'lower') && step.column) {
      const existing = active.get(step.column);
      if (existing) {
        active.set(step.column, {
          sourceColumn: existing.sourceColumn,
          transformType: 'string_clean',
          expression: `${op.toUpperCase()}(${step.column})`,
        });
      }
    }
  }

  return [...active.entries()].map(([targetCol, info], idx) => ({
    id: `edge_step_${pipelineCode ?? 'p'}_${idx}`,
    sourceTable,
    sourceColumn: info.sourceColumn,
    targetTable,
    targetColumn: targetCol,
    transformType: info.transformType,
    expression: info.expression,
    pipelineCode,
  }));
}

export function traceColumnImpact(
  edges: ColumnLineageEdge[],
  tableName: string,
  columnName: string,
): {
  upstream: ColumnLineageEdge[];
  downstream: ColumnLineageEdge[];
  affectedTables: string[];
} {
  const norm = (s: string) => s.trim().toLowerCase();
  const targetKey = `${norm(tableName)}.${norm(columnName)}`;

  const upstream: ColumnLineageEdge[] = [];
  const downstream: ColumnLineageEdge[] = [];
  const seenUp = new Set<string>();
  const seenDown = new Set<string>();
  const affectedTables = new Set<string>();

  const upQueue: string[] = [targetKey];
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!;
    for (const edge of edges) {
      const eTarget = `${norm(edge.targetTable)}.${norm(edge.targetColumn)}`;
      if (eTarget === cur && !seenUp.has(edge.id)) {
        seenUp.add(edge.id);
        upstream.push(edge);
        affectedTables.add(edge.sourceTable);
        upQueue.push(`${norm(edge.sourceTable)}.${norm(edge.sourceColumn)}`);
      }
    }
  }

  const downQueue: string[] = [targetKey];
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!;
    for (const edge of edges) {
      const eSource = `${norm(edge.sourceTable)}.${norm(edge.sourceColumn)}`;
      if (eSource === cur && !seenDown.has(edge.id)) {
        seenDown.add(edge.id);
        downstream.push(edge);
        affectedTables.add(edge.targetTable);
        downQueue.push(`${norm(edge.targetTable)}.${norm(edge.targetColumn)}`);
      }
    }
  }

  return {
    upstream,
    downstream,
    affectedTables: [...affectedTables],
  };
}

// --- 2. Automated Schema Drift Diff Engine ---

export interface DetectedSchemaDrift {
  columnName: string;
  changeType: 'column_added' | 'column_removed' | 'type_changed' | 'nullability_changed' | 'pk_changed';
  previousDefinition: string | null;
  newDefinition: string | null;
  severity: 'compatible' | 'warning' | 'breaking';
}

const NUMERIC_RANK: Record<string, number> = {
  TINYINT: 1,
  SMALLINT: 2,
  INT: 3,
  INTEGER: 3,
  BIGINT: 4,
};

function baseType(raw: string): string {
  return raw.trim().toUpperCase().split('(')[0].trim();
}

function parsePrecisionScale(raw: string): { p: number; s: number } | null {
  const m = raw.match(/\((\d+)(?:\s*,\s*(\d+))?\)/);
  if (!m) return null;
  return { p: Number(m[1]), s: m[2] ? Number(m[2]) : 0 };
}

function formatColDef(col: MetadataColumn): string {
  return `${col.dataType} ${col.nullable ? 'NULL' : 'NOT NULL'}${col.primaryKey ? ' PK' : ''}`;
}

export function classifyTypeTransition(prevType: string, nextType: string): 'compatible' | 'warning' | 'breaking' {
  const pBase = baseType(prevType);
  const nBase = baseType(nextType);
  if (pBase === nBase) {
    const pDim = parsePrecisionScale(prevType);
    const nDim = parsePrecisionScale(nextType);
    if (!pDim || !nDim) return 'compatible';
    if (nDim.p >= pDim.p && nDim.s >= pDim.s) return nDim.p === pDim.p && nDim.s === pDim.s ? 'compatible' : 'warning';
    return 'breaking';
  }
  const pRank = NUMERIC_RANK[pBase];
  const nRank = NUMERIC_RANK[nBase];
  if (pRank !== undefined && nRank !== undefined) {
    return nRank > pRank ? 'warning' : 'breaking';
  }
  if ((pBase === 'VARCHAR' || pBase === 'NVARCHAR') && nBase === 'TEXT') {
    return 'warning';
  }
  return 'breaking';
}

export function diffTableSchemas(
  previousColumns: MetadataColumn[],
  currentColumns: MetadataColumn[],
): DetectedSchemaDrift[] {
  const prevMap = new Map(previousColumns.map((c) => [c.name.toLowerCase(), c]));
  const currMap = new Map(currentColumns.map((c) => [c.name.toLowerCase(), c]));
  const drifts: DetectedSchemaDrift[] = [];

  for (const [key, curr] of currMap.entries()) {
    const prev = prevMap.get(key);
    if (!prev) {
      drifts.push({
        columnName: curr.name,
        changeType: 'column_added',
        previousDefinition: null,
        newDefinition: formatColDef(curr),
        severity: curr.nullable ? 'compatible' : 'warning',
      });
      continue;
    }

    if (prev.primaryKey !== curr.primaryKey) {
      drifts.push({
        columnName: curr.name,
        changeType: 'pk_changed',
        previousDefinition: formatColDef(prev),
        newDefinition: formatColDef(curr),
        severity: 'breaking',
      });
    }

    if (prev.dataType.trim().toUpperCase() !== curr.dataType.trim().toUpperCase()) {
      drifts.push({
        columnName: curr.name,
        changeType: 'type_changed',
        previousDefinition: prev.dataType,
        newDefinition: curr.dataType,
        severity: classifyTypeTransition(prev.dataType, curr.dataType),
      });
    }

    if (prev.nullable !== curr.nullable) {
      drifts.push({
        columnName: curr.name,
        changeType: 'nullability_changed',
        previousDefinition: formatColDef(prev),
        newDefinition: formatColDef(curr),
        severity: 'warning',
      });
    }
  }

  for (const [key, prev] of prevMap.entries()) {
    if (!currMap.has(key)) {
      drifts.push({
        columnName: prev.name,
        changeType: 'column_removed',
        previousDefinition: formatColDef(prev),
        newDefinition: null,
        severity: 'breaking',
      });
    }
  }

  return drifts;
}

export function resolveDriftPolicyAction(
  severity: 'compatible' | 'warning' | 'breaking',
): 'auto_approve' | 'warn' | 'block_execution' {
  if (severity === 'breaking') return 'block_execution';
  if (severity === 'warning') return 'warn';
  return 'auto_approve';
}

// --- 3. Data Contracts Enforcement Engine ---

export type ContractEnforcementMode = 'block_pipeline' | 'quarantine' | 'warn_only';
export type ContractStatus = 'passing' | 'warning' | 'violated' | 'pending';

export interface ContractColumnExpectation {
  name: string;
  dataType?: string;
  nullable?: boolean;
  primaryKey?: boolean;
}

export interface ContractCheckDetail {
  check: string;
  status: 'passed' | 'warning' | 'failed';
  detail: string;
}

export interface ContractEvaluationResult {
  status: ContractStatus;
  score: number;
  evaluatedAt: string;
  checks: ContractCheckDetail[];
}

export interface DataContractDTO {
  id: string;
  name: string;
  owner: string;
  producerTeam: string;
  consumerTeam: string;
  targetTable: string; // e.g. dbo.EmployeeMaster or clinical_ops.public.lab_samples
  enforcementMode: ContractEnforcementMode;
  maxFreshnessMinutes: number;
  minRowCount: number;
  blockOnBreakingDrift: boolean;
  requiredColumns: ContractColumnExpectation[];
  enabled: boolean;
  lastEvaluation: ContractEvaluationResult | null;
  createdAt: string;
}

function tableMatches(contractTarget: string, candidate: string): boolean {
  const norm = (s: string) => s.trim().toLowerCase();
  const c = norm(contractTarget);
  const t = norm(candidate);
  if (!c || !t) return false;
  return t === c || t.endsWith(`.${c}`) || c.endsWith(`.${t}`);
}

export function evaluateDataContract(
  contract: DataContractDTO,
  assets: Array<
    Pick<
      MetadataAssetDTO,
      'databaseName' | 'schemaName' | 'tableName' | 'columnsJson' | 'rowCountEstimate' | 'lastSyncedAt'
    >
  >,
  executions: Array<{ status: string; finishedAt: string | null }>,
  schemaChanges: Array<{
    databaseName: string;
    schemaName: string;
    tableName: string;
    severity: string;
    resolutionStatus: string;
  }>,
  nowMs = Date.now(),
): ContractEvaluationResult {
  const checks: ContractCheckDetail[] = [];

  const asset = assets.find((a) =>
    tableMatches(contract.targetTable, `${a.databaseName}.${a.schemaName}.${a.tableName}`),
  );

  // 1. Required columns & types
  if (!asset) {
    checks.push({
      check: 'catalog_asset_presence',
      status: 'warning',
      detail: `Table "${contract.targetTable}" is not yet registered in Metadata Catalog.`,
    });
  } else {
    const colMap = new Map(asset.columnsJson.map((c) => [c.name.toLowerCase(), c]));
    let missingCount = 0;
    let typeMismatchCount = 0;
    let nullabilityWarningCount = 0;

    for (const req of contract.requiredColumns) {
      const actual = colMap.get(req.name.toLowerCase());
      if (!actual) {
        missingCount += 1;
        checks.push({
          check: `column:${req.name}`,
          status: 'failed',
          detail: `Required column "${req.name}" is missing from ${asset.tableName}.`,
        });
        continue;
      }
      if (req.dataType && req.dataType.trim()) {
        const trans = classifyTypeTransition(req.dataType, actual.dataType);
        if (trans === 'breaking') {
          typeMismatchCount += 1;
          checks.push({
            check: `column:${req.name}:type`,
            status: 'failed',
            detail: `Expected type ${req.dataType} but catalog shows ${actual.dataType}.`,
          });
        } else if (trans === 'warning') {
          nullabilityWarningCount += 1;
          checks.push({
            check: `column:${req.name}:type`,
            status: 'warning',
            detail: `Type widened from ${req.dataType} to ${actual.dataType}.`,
          });
        }
      }
      if (req.nullable === false && actual.nullable) {
        nullabilityWarningCount += 1;
        checks.push({
          check: `column:${req.name}:nullable`,
          status: 'warning',
          detail: `Contract expects NOT NULL on "${req.name}", but schema allows NULL.`,
        });
      }
      if (req.primaryKey && !actual.primaryKey) {
        checks.push({
          check: `column:${req.name}:pk`,
          status: 'failed',
          detail: `Expected primary key constraint on "${req.name}".`,
        });
      }
    }

    if (
      contract.requiredColumns.length > 0 &&
      missingCount === 0 &&
      typeMismatchCount === 0 &&
      nullabilityWarningCount === 0
    ) {
      checks.push({
        check: 'schema_columns',
        status: 'passed',
        detail: `All ${contract.requiredColumns.length} required column(s) match contract expectations.`,
      });
    }

    // 2. Row volume bound
    if (contract.minRowCount > 0) {
      if (asset.rowCountEstimate >= contract.minRowCount) {
        checks.push({
          check: 'min_row_count',
          status: 'passed',
          detail: `Estimated ${asset.rowCountEstimate.toLocaleString('en-US')} rows meets minimum ${contract.minRowCount.toLocaleString('en-US')}.`,
        });
      } else {
        checks.push({
          check: 'min_row_count',
          status: 'failed',
          detail: `Estimated ${asset.rowCountEstimate.toLocaleString('en-US')} rows is below contract floor ${contract.minRowCount.toLocaleString('en-US')}.`,
        });
      }
    }
  }

  // 3. Freshness SLA
  const relatedExec = executions
    .filter((e) => e.status === 'succeeded' && e.finishedAt)
    .sort((a, b) => ((a.finishedAt ?? '') < (b.finishedAt ?? '') ? 1 : -1))[0];
  const freshestIso = asset?.lastSyncedAt ?? relatedExec?.finishedAt ?? null;

  if (!freshestIso) {
    checks.push({
      check: 'freshness_sla',
      status: 'warning',
      detail: 'No sync or completed execution timestamp available to measure freshness SLA.',
    });
  } else {
    const ageMinutes = Math.max(0, Math.round((nowMs - Date.parse(freshestIso)) / 60_000));
    if (ageMinutes <= contract.maxFreshnessMinutes) {
      checks.push({
        check: 'freshness_sla',
        status: 'passed',
        detail: `Data age (${ageMinutes}m) is within SLA (${contract.maxFreshnessMinutes}m).`,
      });
    } else {
      checks.push({
        check: 'freshness_sla',
        status: 'failed',
        detail: `Freshness SLA breached: data age is ${ageMinutes}m vs limit ${contract.maxFreshnessMinutes}m.`,
      });
    }
  }

  // 4. Open/blocked breaking schema drift
  const relatedDrift = schemaChanges.filter(
    (ch) =>
      ch.resolutionStatus !== 'approved' &&
      tableMatches(contract.targetTable, `${ch.databaseName}.${ch.schemaName}.${ch.tableName}`),
  );
  const breakingDrift = relatedDrift.filter((ch) => ch.severity === 'breaking');
  if (contract.blockOnBreakingDrift && breakingDrift.length > 0) {
    checks.push({
      check: 'breaking_schema_drift',
      status: 'failed',
      detail: `${breakingDrift.length} unresolved breaking schema change(s) detected on ${contract.targetTable}.`,
    });
  } else if (relatedDrift.length > 0) {
    checks.push({
      check: 'breaking_schema_drift',
      status: 'warning',
      detail: `${relatedDrift.length} non-breaking drift event(s) awaiting stewardship approval.`,
    });
  } else {
    checks.push({
      check: 'breaking_schema_drift',
      status: 'passed',
      detail: 'No unresolved schema drift events affecting this contract.',
    });
  }

  const failedCount = checks.filter((c) => c.status === 'failed').length;
  const warningCount = checks.filter((c) => c.status === 'warning').length;
  const total = Math.max(1, checks.length);
  const passedWeight = checks.filter((c) => c.status === 'passed').length + warningCount * 0.5;
  const score = Math.round((passedWeight / total) * 100);

  let status: ContractStatus = 'passing';
  if (failedCount > 0) status = 'violated';
  else if (warningCount > 0) status = 'warning';

  return {
    status,
    score,
    evaluatedAt: new Date(nowMs).toISOString(),
    checks,
  };
}
