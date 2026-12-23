/**
 * Deterministic SQL Server (T-SQL) View Reverse-Engineering & Semantic Analysis Engine.
 *
 * Separates lexical/structural parsing, object & alias resolution, column-level lineage,
 * join/transformation detection, and compatibility reporting from LLM reasoning.
 */

export interface SqlSourceObjectRef {
  id: string;
  rawName: string;
  database: string | null;
  schema: string | null;
  objectName: string;
  alias: string | null;
  kind: 'table_or_view' | 'cte_ref' | 'derived_table';
  referencedColumns: string[];
  usages: string[]; // e.g., ['FROM', 'INNER JOIN', 'WHERE', 'SELECT', 'GROUP BY']
  resolvedConnectionId: number | null;
  resolvedConnectionName: string | null;
  resolvedConnectionType: string | null;
  resolvedAssetType: 'table' | 'view' | 'materialized_view' | null;
  resolutionStatus: 'resolved' | 'ambiguous' | 'unresolved' | 'internal';
  candidateConnections: Array<{ id: number; name: string; type: string; databaseName: string; schemaName: string }>;
  knownColumns: Array<{ name: string; dataType: string; nullable: boolean; primaryKey: boolean }>;
}

export interface SqlJoinCondition {
  leftExpression: string;
  leftTableOrAlias: string | null;
  leftColumn: string;
  operator: string;
  rightExpression: string;
  rightTableOrAlias: string | null;
  rightColumn: string;
  isComplexExpression: boolean;
}

export interface SqlJoinDef {
  id: string;
  scope: string; // 'main' | cte name | subquery id
  joinType: 'INNER' | 'LEFT' | 'RIGHT' | 'FULL OUTER' | 'CROSS' | 'CROSS APPLY' | 'OUTER APPLY';
  leftInput: string;
  rightInput: string;
  rightAlias: string | null;
  rawOnClause: string;
  conditions: SqlJoinCondition[];
  additionalPredicates: string[];
  supported: 'full' | 'partial' | 'unsupported';
  note?: string;
}

export interface SqlFilterDef {
  id: string;
  scope: string;
  clause: 'WHERE' | 'HAVING';
  rawExpression: string;
  operators: string[];
  referencedColumns: string[];
  hasSubquery: boolean;
  supported: 'full' | 'partial' | 'unsupported';
}

export type SqlColumnOpCategory =
  | 'direct'
  | 'rename'
  | 'calculated'
  | 'conditional'
  | 'null_handling'
  | 'cast'
  | 'string_fn'
  | 'date_fn'
  | 'aggregation'
  | 'window'
  | 'literal';

export interface SqlProjectedColumn {
  id: string;
  scope: string;
  outputName: string;
  rawExpression: string;
  sourceRefs: Array<{ tableOrAlias: string | null; resolvedObject: string | null; column: string }>;
  categories: SqlColumnOpCategory[];
  operations: string[];
  dataTypeHint: string | null;
  isWildcard: boolean;
  isDistinctAgg: boolean;
  windowSpec?: {
    fn: string;
    partitionBy: string[];
    orderBy: string[];
  };
  aggFn?: string;
}

export interface SqlCteDef {
  name: string;
  rawSql: string;
  isRecursive: boolean;
  sourceObjects: string[];
  joins: SqlJoinDef[];
  filters: SqlFilterDef[];
  projections: SqlProjectedColumn[];
  groupBy: string[];
  having: SqlFilterDef | null;
  hasDistinct: boolean;
  unionBranches: number;
  orderBy: string[];
}

export interface ColumnLineageEntry {
  outputColumn: string;
  sourceObjects: string[];
  sourceColumns: string[];
  joinDependencies: string[];
  operations: string[];
  expression: string;
  aliasChanged: boolean;
  dataTypeHint: string | null;
  steps: string[]; // Human-readable lineage chain
}

export interface SqlCompatibilityItem {
  operation: string;
  category: string;
  detail: string;
  scope: string;
  status: 'fully_supported' | 'partially_supported' | 'unsupported';
  mappedComponentId: string | null;
  reason?: string;
}

export interface SqlAnalysisSummary {
  totalSources: number;
  resolvedSources: number;
  unresolvedSources: number;
  ambiguousSources: number;
  referencedColumnsCount: number;
  joinsCount: number;
  filtersCount: number;
  calculatedExpressionsCount: number;
  aggregationsCount: number;
  windowFunctionsCount: number;
  ctesCount: number;
  recursiveCtesCount: number;
  unionsCount: number;
  setOpsCount: number;
  subqueriesCount: number;
  pivotsCount: number;
  appliesCount: number;
  fullySupportedCount: number;
  partiallySupportedCount: number;
  unsupportedCount: number;
  pipelineStatus: 'ready' | 'requires_review' | 'blocked';
}

export interface SqlAnalysisResult {
  ok: boolean;
  error?: string;
  originalSql: string;
  viewHeader: {
    database: string | null;
    schema: string | null;
    viewName: string | null;
  } | null;
  ctes: SqlCteDef[];
  sources: SqlSourceObjectRef[];
  joins: SqlJoinDef[];
  filters: SqlFilterDef[];
  projections: SqlProjectedColumn[];
  columnRoles: {
    selected: string[];
    join: string[];
    filter: string[];
    groupBy: string[];
    aggregationInputs: string[];
    orderBy: string[];
    calculated: string[];
    windowInputs: string[];
    output: string[];
  };
  groupBy: string[];
  orderBy: string[];
  topClause: string | null;
  offsetFetchClause: string | null;
  hasDistinct: boolean;
  setOperations: Array<{ type: 'UNION' | 'UNION ALL' | 'INTERSECT' | 'EXCEPT'; branchCount: number }>;
  pivotOperations: Array<{ type: 'PIVOT' | 'UNPIVOT'; raw: string; scope: string }>;
  derivedTables: Array<{ id: string; alias: string | null; scope: string; rawSql: string }>;
  lineage: ColumnLineageEntry[];
  compatibility: SqlCompatibilityItem[];
  summary: SqlAnalysisSummary;
  warnings: string[];
}

export interface CatalogConnectionContext {
  id: number;
  name: string;
  type: string;
  role: string;
  databaseName: string;
  defaultSchema: string;
  status: string;
}

export interface CatalogAssetContext {
  connectionId: number;
  databaseName: string;
  schemaName: string;
  tableName: string;
  assetType: 'table' | 'view' | 'materialized_view';
  columnsJson: Array<{ name: string; dataType: string; nullable: boolean; primaryKey: boolean }>;
}

export interface SourceResolutionOverride {
  rawName: string;
  connectionId: number;
  database?: string;
  schema?: string;
  table?: string;
}

const RESERVED_WORDS = new Set([
  'SELECT', 'DISTINCT', 'ALL', 'TOP', 'PERCENT', 'WITH', 'TIES', 'AS', 'FROM',
  'WHERE', 'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'OFFSET', 'ROWS',
  'FETCH', 'NEXT', 'ONLY', 'UNION', 'INTERSECT', 'EXCEPT', 'INNER', 'LEFT',
  'RIGHT', 'FULL', 'OUTER', 'CROSS', 'JOIN', 'ON', 'APPLY', 'PIVOT', 'UNPIVOT',
  'FOR', 'IN', 'NOT', 'NULL', 'IS', 'AND', 'OR', 'BETWEEN', 'LIKE', 'EXISTS',
  'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'CAST', 'CONVERT', 'TRY_CAST',
  'TRY_CONVERT', 'COALESCE', 'ISNULL', 'NULLIF', 'IIF', 'OVER', 'PARTITION',
  'ROW_NUMBER', 'RANK', 'DENSE_RANK', 'NTILE', 'LAG', 'LEAD', 'FIRST_VALUE',
  'LAST_VALUE', 'SUM', 'COUNT', 'AVG', 'MIN', 'MAX', 'STRING_AGG', 'STDEV',
  'VAR', 'UPPER', 'LOWER', 'TRIM', 'LTRIM', 'RTRIM', 'SUBSTRING', 'LEN',
  'LENGTH', 'CHARINDEX', 'PATINDEX', 'REPLACE', 'CONCAT', 'CONCAT_WS', 'LEFT',
  'RIGHT', 'STUFF', 'REVERSE', 'DATEADD', 'DATEDIFF', 'DATEPART', 'DATENAME',
  'YEAR', 'MONTH', 'DAY', 'GETDATE', 'SYSDATETIME', 'EOMONTH', 'FORMAT',
  'ROUND', 'ABS', 'CEILING', 'FLOOR', 'POWER', 'SQRT', 'SIGN', 'TRUE', 'FALSE',
  'INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT', 'DECIMAL', 'NUMERIC',
  'FLOAT', 'REAL', 'MONEY', 'SMALLMONEY', 'BIT', 'VARCHAR', 'NVARCHAR', 'CHAR',
  'NCHAR', 'TEXT', 'NTEXT', 'DATE', 'TIME', 'DATETIME', 'DATETIME2',
  'DATETIMEOFFSET', 'UNIQUEIDENTIFIER', 'BINARY', 'VARBINARY', 'XML', 'JSON',
  'WITHIN', 'GROUP', 'NO', 'CHECK', 'NOLOCK', 'ROWLOCK', 'UPDLOCK', 'READUNCOMMITTED',
]);

const AGG_FN_NAMES = new Set(['SUM', 'COUNT', 'AVG', 'MIN', 'MAX', 'STRING_AGG', 'STDEV', 'VAR', 'CHECKSUM_AGG']);
const WINDOW_FN_NAMES = new Set(['ROW_NUMBER', 'RANK', 'DENSE_RANK', 'NTILE', 'LAG', 'LEAD', 'FIRST_VALUE', 'LAST_VALUE', 'PERCENT_RANK', 'CUME_DIST']);
const STRING_FN_NAMES = new Set(['UPPER', 'LOWER', 'TRIM', 'LTRIM', 'RTRIM', 'SUBSTRING', 'LEN', 'LENGTH', 'CHARINDEX', 'PATINDEX', 'REPLACE', 'CONCAT', 'CONCAT_WS', 'STUFF', 'REVERSE', 'LEFT', 'RIGHT']);
const DATE_FN_NAMES = new Set(['DATEADD', 'DATEDIFF', 'DATEPART', 'DATENAME', 'YEAR', 'MONTH', 'DAY', 'GETDATE', 'SYSDATETIME', 'EOMONTH', 'DATEFROMPARTS', 'CONVERT', 'FORMAT']);

export function cleanSqlIdent(raw: string): string {
  return raw
    .trim()
    .replace(/^\[|\]$/g, '')
    .replace(/^"|"$/g, '')
    .replace(/^`|`$/g, '')
    .trim();
}

export function splitQualifiedName(raw: string): { database: string | null; schema: string | null; name: string } {
  const parts: string[] = [];
  let cur = '';
  let inBracket = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '[' && !inDouble) {
      inBracket = true;
      continue;
    }
    if (ch === ']' && inBracket) {
      inBracket = false;
      continue;
    }
    if (ch === '"' && !inBracket) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '.' && !inBracket && !inDouble) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  if (parts.length >= 3) {
    return { database: parts[parts.length - 3], schema: parts[parts.length - 2], name: parts[parts.length - 1] };
  }
  if (parts.length === 2) {
    return { database: null, schema: parts[0], name: parts[1] };
  }
  return { database: null, schema: null, name: parts[0] ?? cleanSqlIdent(raw) };
}

/** Strips SQL comments while preserving string literals and bracketed identifiers. */
function stripComments(sql: string): string {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inBracket = false;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (!inSingle && !inDouble && !inBracket) {
      if (ch === '-' && next === '-') {
        while (i < sql.length && sql[i] !== '\n') i += 1;
        out += ' ';
        continue;
      }
      if (ch === '/' && next === '*') {
        i += 2;
        while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
        i += 2;
        out += ' ';
        continue;
      }
    }
    if (ch === "'" && !inDouble && !inBracket) {
      out += ch;
      if (inSingle && next === "'") {
        out += next;
        i += 2;
        continue;
      }
      inSingle = !inSingle;
      i += 1;
      continue;
    }
    if (ch === '"' && !inSingle && !inBracket) {
      inDouble = !inDouble;
    } else if (ch === '[' && !inSingle && !inDouble) {
      inBracket = true;
    } else if (ch === ']' && inBracket) {
      inBracket = false;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** Helper to iterate through top-level characters skipping strings, brackets, and nested parens. */
function scanTopLevel(
  sql: string,
  cb: (idx: number, upperSlice: (len: number) => string, ch: string) => boolean | void,
): void {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBracket = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'" && !inDouble && !inBracket) {
      if (inSingle && sql[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle && !inBracket) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '[' && !inSingle && !inDouble) {
      inBracket = true;
      continue;
    }
    if (ch === ']' && inBracket) {
      inBracket = false;
      continue;
    }
    if (inSingle || inDouble || inBracket) continue;
    if (ch === '(') {
      depth += 1;
      continue;
    }
    if (ch === ')' && depth > 0) {
      depth -= 1;
      continue;
    }
    if (depth === 0) {
      const stop = cb(i, (len: number) => sql.slice(i, i + len).toUpperCase(), ch);
      if (stop) return;
    }
  }
}

function isWordBoundary(sql: string, idx: number, len: number): boolean {
  const before = idx === 0 ? ' ' : sql[idx - 1];
  const after = idx + len >= sql.length ? ' ' : sql[idx + len];
  return !/[A-Za-z0-9_$]/.test(before) && !/[A-Za-z0-9_$]/.test(after);
}

function findMatchingParen(sql: string, openIdx: number): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBracket = false;
  for (let i = openIdx; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'" && !inDouble && !inBracket) {
      if (inSingle && sql[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle && !inBracket) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '[' && !inSingle && !inDouble) {
      inBracket = true;
      continue;
    }
    if (ch === ']' && inBracket) {
      inBracket = false;
      continue;
    }
    if (inSingle || inDouble || inBracket) continue;
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let last = 0;
  scanTopLevel(input, (i, _u, ch) => {
    if (ch === ',') {
      const piece = input.slice(last, i).trim();
      if (piece) parts.push(piece);
      last = i + 1;
    }
  });
  const tail = input.slice(last).trim();
  if (tail) parts.push(tail);
  return parts;
}

function splitTopLevelSetOps(
  sql: string,
): { branches: string[]; ops: Array<'UNION' | 'UNION ALL' | 'INTERSECT' | 'EXCEPT'> } {
  const branches: string[] = [];
  const ops: Array<'UNION' | 'UNION ALL' | 'INTERSECT' | 'EXCEPT'> = [];
  let last = 0;
  let skipUntil = -1;

  scanTopLevel(sql, (i, slice) => {
    if (i < skipUntil) return;
    if (slice(9) === 'UNION ALL' && isWordBoundary(sql, i, 9)) {
      branches.push(sql.slice(last, i).trim());
      ops.push('UNION ALL');
      last = i + 9;
      skipUntil = last;
      return;
    }
    if (slice(5) === 'UNION' && isWordBoundary(sql, i, 5)) {
      branches.push(sql.slice(last, i).trim());
      ops.push('UNION');
      last = i + 5;
      skipUntil = last;
      return;
    }
    if (slice(9) === 'INTERSECT' && isWordBoundary(sql, i, 9)) {
      branches.push(sql.slice(last, i).trim());
      ops.push('INTERSECT');
      last = i + 9;
      skipUntil = last;
      return;
    }
    if (slice(6) === 'EXCEPT' && isWordBoundary(sql, i, 6)) {
      branches.push(sql.slice(last, i).trim());
      ops.push('EXCEPT');
      last = i + 6;
      skipUntil = last;
    }
  });

  const tail = sql.slice(last).trim();
  if (tail) branches.push(tail);
  return { branches, ops };
}

function extractCtes(sql: string): { ctes: Array<{ name: string; body: string }>; rest: string } {
  const trimmed = sql.trim();
  if (!/^WITH\b/i.test(trimmed)) return { ctes: [], rest: trimmed };
  // Guard against WITH (NOLOCK) hints
  if (/^WITH\s*\(/i.test(trimmed)) return { ctes: [], rest: trimmed };

  const ctes: Array<{ name: string; body: string }> = [];
  let pos = trimmed.match(/^WITH\s+/i)?.[0].length ?? 4;

  while (pos < trimmed.length) {
    // Skip optional RECURSIVE
    const recMatch = trimmed.slice(pos).match(/^RECURSIVE\s+/i);
    if (recMatch) pos += recMatch[0].length;

    const nameMatch = trimmed
      .slice(pos)
      .match(/^(\[[^\]]+\]|"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(?:\s*\([^)]*\))?\s+AS\s*\(/i);
    if (!nameMatch) break;

    const name = cleanSqlIdent(nameMatch[1]);
    const openParen = pos + nameMatch[0].length - 1;
    const closeParen = findMatchingParen(trimmed, openParen);
    if (closeParen === -1) break;

    const body = trimmed.slice(openParen + 1, closeParen).trim();
    ctes.push({ name, body });
    pos = closeParen + 1;

    while (pos < trimmed.length && /\s/.test(trimmed[pos])) pos += 1;
    if (trimmed[pos] === ',') {
      pos += 1;
      while (pos < trimmed.length && /\s/.test(trimmed[pos])) pos += 1;
      continue;
    }
    break;
  }

  return { ctes, rest: trimmed.slice(pos).trim() };
}

function findTopLevelKeyword(sql: string, keywords: string[], startFrom = 0): { index: number; keyword: string } | null {
  const sorted = [...keywords].sort((a, b) => b.length - a.length);
  let found: { index: number; keyword: string } | null = null;
  scanTopLevel(sql, (i, slice) => {
    if (i < startFrom) return;
    for (const kw of sorted) {
      if (slice(kw.length) === kw && isWordBoundary(sql, i, kw.length)) {
        found = { index: i, keyword: kw };
        return true;
      }
    }
  });
  return found;
}

function stripStringLiterals(expr: string): string {
  return expr.replace(/N?'(?:''|[^'])*'/g, "''");
}

function extractColumnRefsFromExpr(
  expr: string,
  aliasMap: Map<string, string>,
): Array<{ tableOrAlias: string | null; resolvedObject: string | null; column: string }> {
  const sanitized = stripStringLiterals(expr)
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/"([^"]+)"/g, '$1');
  const refs: Array<{ tableOrAlias: string | null; resolvedObject: string | null; column: string }> = [];
  const seen = new Set<string>();

  // Match alias.col or col identifiers
  const regex = /\b([A-Za-z_][A-Za-z0-9_]*)\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)\b|\b([A-Za-z_][A-Za-z0-9_]*)\b/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(sanitized)) !== null) {
    if (match[1] && match[2]) {
      const tblAlias = match[1];
      const col = match[2];
      if (RESERVED_WORDS.has(col.toUpperCase())) continue;
      // Skip SQL function calls like dbo.MyFunc(...)
      const after = sanitized.slice(match.index + match[0].length);
      if (/^\s*\(/.test(after)) continue;
      const key = `${tblAlias.toLowerCase()}.${col.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({
          tableOrAlias: tblAlias,
          resolvedObject: aliasMap.get(tblAlias.toLowerCase()) ?? null,
          column: col,
        });
      }
    } else if (match[3]) {
      const word = match[3];
      const upper = word.toUpperCase();
      if (RESERVED_WORDS.has(upper)) continue;
      if (/^\d+$/.test(word)) continue;
      const after = sanitized.slice(match.index + match[0].length);
      if (/^\s*\(/.test(after)) continue;
      // Skip preceding dot (already matched)
      const prev = match.index > 0 ? sanitized[match.index - 1] : ' ';
      if (prev === '.') continue;
      const key = `.${word.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        const singleSource = aliasMap.size === 1 ? Array.from(aliasMap.values())[0] : null;
        refs.push({
          tableOrAlias: null,
          resolvedObject: singleSource,
          column: word,
        });
      }
    }
  }
  return refs;
}

function splitAndPredicates(clause: string): string[] {
  const parts: string[] = [];
  let last = 0;
  let inBetween = false;
  let skipUntil = -1;

  scanTopLevel(clause, (i, slice) => {
    if (i < skipUntil) return;
    if (slice(7) === 'BETWEEN' && isWordBoundary(clause, i, 7)) {
      inBetween = true;
      skipUntil = i + 7;
      return;
    }
    if (slice(3) === 'AND' && isWordBoundary(clause, i, 3)) {
      if (inBetween) {
        inBetween = false;
        skipUntil = i + 3;
        return;
      }
      parts.push(clause.slice(last, i).trim());
      last = i + 3;
      skipUntil = last;
    }
  });
  const tail = clause.slice(last).trim();
  if (tail) parts.push(tail);
  return parts;
}

function parseOnClauseConditions(rawOn: string): {
  conditions: SqlJoinCondition[];
  additionalPredicates: string[];
} {
  const predicates = splitAndPredicates(rawOn);
  const conditions: SqlJoinCondition[] = [];
  const additionalPredicates: string[] = [];

  for (const pred of predicates) {
    // Simple equality or inequality between two columns: A.Key = B.Key
    const m = pred.match(
      /^(\[?[^\s.=[\]]+\]?\.)?(\[?[^\s=<>!()[\]]+\]?)\s*(=|<>|!=|<=|>=|<|>)\s*(\[?[^\s.=[\]]+\]?\.)?(\[?[^\s=<>!()[\]]+\]?)$/,
    );
    if (m) {
      const leftAlias = m[1] ? cleanSqlIdent(m[1].slice(0, -1)) : null;
      const leftCol = cleanSqlIdent(m[2]);
      const op = m[3];
      const rightAlias = m[4] ? cleanSqlIdent(m[4].slice(0, -1)) : null;
      const rightCol = cleanSqlIdent(m[5]);
      // Treat literals (e.g., B.IsActive = 1) as additional predicate
      const isRightLiteral = /^(\d+|'.*'|\bNULL\b|\bTRUE\b|\bFALSE\b)$/i.test(m[5].trim());
      if (isRightLiteral) {
        additionalPredicates.push(pred);
      } else {
        conditions.push({
          leftExpression: leftAlias ? `${leftAlias}.${leftCol}` : leftCol,
          leftTableOrAlias: leftAlias,
          leftColumn: leftCol,
          operator: op,
          rightExpression: rightAlias ? `${rightAlias}.${rightCol}` : rightCol,
          rightTableOrAlias: rightAlias,
          rightColumn: rightCol,
          isComplexExpression: op !== '=',
        });
      }
    } else {
      additionalPredicates.push(pred);
    }
  }
  return { conditions, additionalPredicates };
}

function detectFilterOperators(expr: string): string[] {
  const upper = stripStringLiterals(expr).toUpperCase();
  const ops: string[] = [];
  const checks: Array<[RegExp, string]> = [
    [/\bAND\b/, 'AND'],
    [/\bOR\b/, 'OR'],
    [/\bNOT\s+IN\b/, 'NOT IN'],
    [/\bIN\s*\(/, 'IN'],
    [/\bNOT\s+EXISTS\b/, 'NOT EXISTS'],
    [/\bEXISTS\s*\(/, 'EXISTS'],
    [/\bBETWEEN\b/, 'BETWEEN'],
    [/\bNOT\s+LIKE\b/, 'NOT LIKE'],
    [/\bLIKE\b/, 'LIKE'],
    [/\bIS\s+NOT\s+NULL\b/, 'IS NOT NULL'],
    [/\bIS\s+NULL\b/, 'IS NULL'],
    [/\bNOT\b/, 'NOT'],
  ];
  for (const [re, label] of checks) {
    if (re.test(upper)) ops.push(label);
  }
  return ops;
}

function parseSelectProjectionItem(
  rawItem: string,
  idx: number,
  scope: string,
  aliasMap: Map<string, string>,
): SqlProjectedColumn {
  const item = rawItem.trim();
  if (item === '*' || item.endsWith('.*')) {
    const prefix = item.endsWith('.*') ? cleanSqlIdent(item.slice(0, -2)) : null;
    return {
      id: `${scope}_col_${idx}`,
      scope,
      outputName: item,
      rawExpression: item,
      sourceRefs: [{ tableOrAlias: prefix, resolvedObject: prefix ? aliasMap.get(prefix.toLowerCase()) ?? null : null, column: '*' }],
      categories: ['direct'],
      operations: ['SELECT *'],
      dataTypeHint: null,
      isWildcard: true,
      isDistinctAgg: false,
    };
  }

  let exprPart = item;
  let outputName = '';

  // Find top-level AS alias (avoid matching CAST(... AS TYPE))
  let lastAsIdx = -1;
  scanTopLevel(item, (i, slice) => {
    if (slice(2) === 'AS' && isWordBoundary(item, i, 2)) {
      lastAsIdx = i;
    }
  });
  if (lastAsIdx !== -1) {
    exprPart = item.slice(0, lastAsIdx).trim();
    outputName = cleanSqlIdent(item.slice(lastAsIdx + 2).trim());
  } else if (/^(\[[^\]]+\]|"[A-Za-z0-9_]+"|[A-Za-z_][A-Za-z0-9_]*)(\s*\.\s*(\[[^\]]+\]|"[A-Za-z0-9_]+"|[A-Za-z_][A-Za-z0-9_]*))*$/.test(item)) {
    const parts = splitQualifiedName(item);
    outputName = parts.name;
  } else {
    // Trailing implicit alias: expr alias
    const trailing = item.match(/^(.*[)\]\d'])\s+(\[[^\]]+\]|"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)$/);
    if (trailing && !RESERVED_WORDS.has(cleanSqlIdent(trailing[2]).toUpperCase())) {
      exprPart = trailing[1].trim();
      outputName = cleanSqlIdent(trailing[2]);
    } else {
      outputName = `expr_${idx + 1}`;
    }
  }

  const sanitized = stripStringLiterals(exprPart);
  const upper = sanitized.toUpperCase();
  const categories = new Set<SqlColumnOpCategory>();
  const operations: string[] = [];
  let dataTypeHint: string | null = null;
  let isDistinctAgg = false;
  let aggFn: string | undefined;
  let windowSpec: SqlProjectedColumn['windowSpec'] | undefined;

  // Detect window functions
  const winMatch = upper.match(/\b(ROW_NUMBER|RANK|DENSE_RANK|NTILE|LAG|LEAD|FIRST_VALUE|LAST_VALUE|PERCENT_RANK|CUME_DIST|SUM|COUNT|AVG|MIN|MAX)\s*\([^)]*\)\s*OVER\s*\(([\s\S]*)\)/);
  if (winMatch) {
    categories.add('window');
    operations.push(`WINDOW ${winMatch[1]} OVER (...)`);
    const overBody = winMatch[2];
    const partMatch = overBody.match(/PARTITION\s+BY\s+([\s\S]*?)(?:\bORDER\s+BY\b|$)/i);
    const ordMatch = overBody.match(/ORDER\s+BY\s+([\s\S]*)$/i);
    windowSpec = {
      fn: winMatch[1],
      partitionBy: partMatch ? splitTopLevelCommas(partMatch[1]) : [],
      orderBy: ordMatch ? splitTopLevelCommas(ordMatch[1]) : [],
    };
  }

  // Detect aggregations (excluding window functions if only window)
  for (const fn of AGG_FN_NAMES) {
    const aggRe = new RegExp(`\\b${fn}\\s*\\(([^)]*)\\)`, 'i');
    const am = sanitized.match(aggRe);
    if (am && !(winMatch && upper.includes(`${fn}(`) && /\bOVER\s*\(/i.test(upper))) {
      categories.add('aggregation');
      aggFn = fn;
      if (/\bDISTINCT\b/i.test(am[1])) {
        isDistinctAgg = true;
        operations.push(`${fn}(DISTINCT)`);
      } else {
        operations.push(fn);
      }
    }
  }

  // Detect CAST / CONVERT
  const castMatch = sanitized.match(/\b(?:TRY_)?CAST\s*\([\s\S]*?\bAS\s+([A-Za-z0-9_(),\s]+?)\s*\)/i);
  if (castMatch) {
    categories.add('cast');
    dataTypeHint = castMatch[1].trim().toUpperCase();
    operations.push(`CAST AS ${dataTypeHint}`);
  }
  const convMatch = sanitized.match(/\b(?:TRY_)?CONVERT\s*\(\s*([A-Za-z0-9_(),]+)\s*,/i);
  if (convMatch) {
    categories.add('cast');
    dataTypeHint = convMatch[1].trim().toUpperCase();
    operations.push(`CONVERT(${dataTypeHint})`);
  }

  // Detect conditional logic
  if (/\bCASE\b/i.test(upper)) {
    categories.add('conditional');
    operations.push('CASE WHEN');
  }
  if (/\bIIF\s*\(/i.test(upper)) {
    categories.add('conditional');
    operations.push('IIF');
  }

  // Detect null handling
  if (/\bCOALESCE\s*\(/i.test(upper)) {
    categories.add('null_handling');
    operations.push('COALESCE');
  }
  if (/\bISNULL\s*\(/i.test(upper)) {
    categories.add('null_handling');
    operations.push('ISNULL');
  }
  if (/\bNULLIF\s*\(/i.test(upper)) {
    categories.add('null_handling');
    operations.push('NULLIF');
  }

  // Detect string functions
  for (const fn of STRING_FN_NAMES) {
    if (new RegExp(`\\b${fn}\\s*\\(`, 'i').test(upper)) {
      categories.add('string_fn');
      operations.push(fn);
    }
  }

  // Detect date functions
  for (const fn of DATE_FN_NAMES) {
    if (fn === 'CONVERT') continue;
    if (new RegExp(`\\b${fn}\\s*\\(`, 'i').test(upper)) {
      categories.add('date_fn');
      operations.push(fn);
    }
  }

  // Detect arithmetic operators outside brackets/strings
  if (/[+\-*/%]/.test(sanitized.replace(/\bCAST\s*\([^)]+\)/gi, ''))) {
    categories.add('calculated');
    if (sanitized.includes('*')) operations.push('MULTIPLY');
    if (sanitized.includes('/')) operations.push('DIVIDE');
    if (sanitized.includes('+')) operations.push('ADD');
    if (sanitized.includes('-')) operations.push('SUBTRACT');
  }

  const refs = extractColumnRefsFromExpr(exprPart, aliasMap);
  if (categories.size === 0) {
    if (refs.length === 0) {
      categories.add('literal');
      operations.push('LITERAL');
    } else if (refs.length === 1 && refs[0].column.toLowerCase() !== outputName.toLowerCase()) {
      categories.add('rename');
      operations.push(`RENAME ${refs[0].column} -> ${outputName}`);
    } else {
      categories.add('direct');
      operations.push('DIRECT');
    }
  }

  return {
    id: `${scope}_col_${idx}`,
    scope,
    outputName,
    rawExpression: exprPart,
    sourceRefs: refs,
    categories: Array.from(categories),
    operations: Array.from(new Set(operations)),
    dataTypeHint,
    isWildcard: false,
    isDistinctAgg,
    ...(windowSpec ? { windowSpec } : {}),
    ...(aggFn ? { aggFn } : {}),
  };
}

interface ParsedQueryBlock {
  scope: string;
  hasDistinct: boolean;
  topClause: string | null;
  offsetFetchClause: string | null;
  aliasMap: Map<string, string>;
  sources: Array<{
    rawName: string;
    alias: string | null;
    kind: 'table_or_view' | 'cte_ref' | 'derived_table';
    usage: string;
    rawSubquery?: string;
  }>;
  joins: SqlJoinDef[];
  whereFilter: SqlFilterDef | null;
  havingFilter: SqlFilterDef | null;
  groupBy: string[];
  orderBy: string[];
  projections: SqlProjectedColumn[];
  pivots: Array<{ type: 'PIVOT' | 'UNPIVOT'; raw: string; scope: string }>;
  derivedTables: Array<{ id: string; alias: string | null; scope: string; rawSql: string }>;
}

function parseSingleSelectBlock(
  sql: string,
  scope: string,
  knownCteNames: Set<string>,
): ParsedQueryBlock | null {
  let body = sql.trim();
  // Unwrap wrapping parens if balanced
  while (body.startsWith('(') && findMatchingParen(body, 0) === body.length - 1) {
    body = body.slice(1, -1).trim();
  }
  if (!/^SELECT\b/i.test(body)) return null;

  const fromMatch = findTopLevelKeyword(body, ['FROM'], 6);
  let selectPart = fromMatch ? body.slice(6, fromMatch.index).trim() : body.slice(6).trim();
  const afterFromRaw = fromMatch ? body.slice(fromMatch.index + 4).trim() : '';

  let hasDistinct = false;
  if (/^DISTINCT\b/i.test(selectPart)) {
    hasDistinct = true;
    selectPart = selectPart.replace(/^DISTINCT\s+/i, '').trim();
  }
  let topClause: string | null = null;
  const topMatch = selectPart.match(/^TOP\s*(?:\([^)]+\)|\d+)\s*(?:PERCENT\s*)?(?:WITH\s+TIES\s*)?/i);
  if (topMatch) {
    topClause = topMatch[0].trim();
    selectPart = selectPart.slice(topMatch[0].length).trim();
  }

  // Split trailing clauses: WHERE, GROUP BY, HAVING, ORDER BY, OFFSET
  const clauses: {
    from: string;
    where: string;
    groupBy: string;
    having: string;
    orderBy: string;
    offsetFetch: string | null;
  } = { from: afterFromRaw, where: '', groupBy: '', having: '', orderBy: '', offsetFetch: null };

  const clauseKeywords = ['WHERE', 'GROUP BY', 'HAVING', 'ORDER BY', 'OFFSET'];
  const firstClause = findTopLevelKeyword(afterFromRaw, clauseKeywords, 0);
  if (firstClause) {
    clauses.from = afterFromRaw.slice(0, firstClause.index).trim();
    let curKw = firstClause.keyword;
    let curStart = firstClause.index + firstClause.keyword.length;

    while (true) {
      const nextClause = findTopLevelKeyword(afterFromRaw, clauseKeywords, curStart);
      const chunk = nextClause
        ? afterFromRaw.slice(curStart, nextClause.index).trim()
        : afterFromRaw.slice(curStart).trim();

      if (curKw === 'WHERE') clauses.where = chunk;
      else if (curKw === 'GROUP BY') clauses.groupBy = chunk;
      else if (curKw === 'HAVING') clauses.having = chunk;
      else if (curKw === 'ORDER BY') clauses.orderBy = chunk;
      else if (curKw === 'OFFSET') clauses.offsetFetch = `OFFSET ${chunk}`;

      if (!nextClause) break;
      curKw = nextClause.keyword;
      curStart = nextClause.index + nextClause.keyword.length;
    }
  }

  // Parse FROM + JOIN chain
  const aliasMap = new Map<string, string>();
  const sources: ParsedQueryBlock['sources'] = [];
  const joins: SqlJoinDef[] = [];
  const pivots: ParsedQueryBlock['pivots'] = [];
  const derivedTables: ParsedQueryBlock['derivedTables'] = [];

  const joinPattern = [
    'LEFT OUTER JOIN', 'RIGHT OUTER JOIN', 'FULL OUTER JOIN',
    'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN', 'CROSS JOIN',
    'CROSS APPLY', 'OUTER APPLY', 'PIVOT', 'UNPIVOT', 'JOIN',
  ];

  const segments: Array<{ kw: string; text: string }> = [];
  let cursor = 0;
  let currentKw = 'FROM';
  while (cursor < clauses.from.length) {
    const next = findTopLevelKeyword(clauses.from, joinPattern, cursor);
    if (!next) {
      const segText = clauses.from.slice(cursor).trim();
      if (segText) segments.push({ kw: currentKw, text: segText });
      break;
    }
    const segText = clauses.from.slice(cursor, next.index).trim();
    if (segText) segments.push({ kw: currentKw, text: segText });
    currentKw = next.keyword;
    cursor = next.index + next.keyword.length;
  }

  const normalizeJoinType = (kw: string): SqlJoinDef['joinType'] => {
    const u = kw.toUpperCase();
    if (u.startsWith('LEFT')) return 'LEFT';
    if (u.startsWith('RIGHT')) return 'RIGHT';
    if (u.startsWith('FULL')) return 'FULL OUTER';
    if (u === 'CROSS JOIN') return 'CROSS';
    if (u === 'CROSS APPLY') return 'CROSS APPLY';
    if (u === 'OUTER APPLY') return 'OUTER APPLY';
    return 'INNER';
  };

  let prevInputLabel = '';
  segments.forEach((seg, segIdx) => {
    const segText = seg.text.trim();
    if (seg.kw === 'PIVOT' || seg.kw === 'UNPIVOT') {
      pivots.push({ type: seg.kw as 'PIVOT' | 'UNPIVOT', raw: `${seg.kw} ${segText}`, scope });
      return;
    }

    // Split ON clause for joins
    let targetPart = segText;
    let rawOn = '';
    if (seg.kw !== 'FROM' && seg.kw !== 'CROSS JOIN' && seg.kw !== 'CROSS APPLY' && seg.kw !== 'OUTER APPLY') {
      const onMatch = findTopLevelKeyword(segText, ['ON'], 0);
      if (onMatch) {
        targetPart = segText.slice(0, onMatch.index).trim();
        rawOn = segText.slice(onMatch.index + 2).trim();
      }
    }

    // Remove SQL Server table hints like WITH (NOLOCK)
    const cleanedTarget = targetPart.replace(/\bWITH\s*\([^)]*\)/gi, '').trim();

    let rawName = '';
    let alias: string | null = null;
    let kind: 'table_or_view' | 'cte_ref' | 'derived_table' = 'table_or_view';
    let rawSubquery: string | undefined;

    if (cleanedTarget.startsWith('(')) {
      const closeIdx = findMatchingParen(cleanedTarget, 0);
      if (closeIdx !== -1) {
        rawSubquery = cleanedTarget.slice(1, closeIdx).trim();
        const afterParen = cleanedTarget.slice(closeIdx + 1).trim();
        const aliasMatch = afterParen.match(/^(?:AS\s+)?(\[[^\]]+\]|"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)/i);
        alias = aliasMatch ? cleanSqlIdent(aliasMatch[1]) : `sub_${segIdx}`;
        rawName = `derived:${alias}`;
        kind = 'derived_table';
        derivedTables.push({ id: `${scope}_sub_${segIdx}`, alias, scope, rawSql: rawSubquery });
      }
    } else {
      const tblMatch = cleanedTarget.match(
        /^((?:\[[^\]]+\]|"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(?:\s*\.\s*(?:\[[^\]]+\]|"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)){0,2})(?:\s+(?:AS\s+)?(\[[^\]]+\]|"[^"]+"|[A-Za-z_][A-Za-z0-9_]*))?/i,
      );
      if (tblMatch) {
        rawName = tblMatch[1].replace(/\s*\.\s*/g, '.').trim();
        const candidateAlias = tblMatch[2] ? cleanSqlIdent(tblMatch[2]) : null;
        if (candidateAlias && !RESERVED_WORDS.has(candidateAlias.toUpperCase())) {
          alias = candidateAlias;
        }
        const parsedName = splitQualifiedName(rawName);
        if (!parsedName.schema && knownCteNames.has(parsedName.name.toLowerCase())) {
          kind = 'cte_ref';
        }
      }
    }

    if (!rawName) return;

    const canonicalName = kind === 'derived_table' ? rawName : cleanDisplayName(rawName);
    const shortName = splitQualifiedName(rawName).name;
    aliasMap.set(canonicalName.toLowerCase(), canonicalName);
    aliasMap.set(shortName.toLowerCase(), canonicalName);
    if (alias) aliasMap.set(alias.toLowerCase(), canonicalName);

    sources.push({ rawName: canonicalName, alias, kind, usage: seg.kw, ...(rawSubquery ? { rawSubquery } : {}) });

    if (seg.kw !== 'FROM') {
      const joinType = normalizeJoinType(seg.kw);
      const isApply = joinType === 'CROSS APPLY' || joinType === 'OUTER APPLY';
      const { conditions, additionalPredicates } = rawOn
        ? parseOnClauseConditions(rawOn)
        : { conditions: [], additionalPredicates: [] };
      const hasComplex = conditions.some((c) => c.isComplexExpression) || additionalPredicates.length > 0;

      joins.push({
        id: `${scope}_join_${joins.length + 1}`,
        scope,
        joinType,
        leftInput: prevInputLabel || 'input_0',
        rightInput: canonicalName,
        rightAlias: alias,
        rawOnClause: rawOn,
        conditions,
        additionalPredicates,
        supported: isApply ? 'unsupported' : hasComplex ? 'partial' : 'full',
        ...(isApply
          ? { note: `${joinType} requires correlated row-wise evaluation; not natively supported by declarative tr_join.` }
          : hasComplex
            ? { note: 'Join contains non-equi or compound predicates; review generated filter/expression step.' }
            : {}),
      });
      prevInputLabel = `${joinType} (${prevInputLabel} + ${canonicalName})`;
    } else {
      prevInputLabel = canonicalName;
    }
  });

  // Projections
  const rawProjItems = splitTopLevelCommas(selectPart);
  const projections = rawProjItems.map((item, idx) => parseSelectProjectionItem(item, idx, scope, aliasMap));

  // WHERE & HAVING
  const makeFilter = (clause: 'WHERE' | 'HAVING', raw: string): SqlFilterDef | null => {
    if (!raw.trim()) return null;
    const ops = detectFilterOperators(raw);
    const hasSubquery = /\(\s*SELECT\b/i.test(raw);
    const hasExists = ops.includes('EXISTS') || ops.includes('NOT EXISTS');
    const colRefs = extractColumnRefsFromExpr(raw, aliasMap).map((r) =>
      r.resolvedObject ? `${r.resolvedObject}.${r.column}` : r.column,
    );
    return {
      id: `${scope}_${clause.toLowerCase()}`,
      scope,
      clause,
      rawExpression: raw.trim(),
      operators: ops,
      referencedColumns: Array.from(new Set(colRefs)),
      hasSubquery,
      supported: hasExists ? 'partial' : hasSubquery ? 'partial' : 'full',
    };
  };

  const whereFilter = makeFilter('WHERE', clauses.where);
  const havingFilter = makeFilter('HAVING', clauses.having);
  const groupBy = clauses.groupBy ? splitTopLevelCommas(clauses.groupBy) : [];
  const orderBy = clauses.orderBy ? splitTopLevelCommas(clauses.orderBy) : [];

  return {
    scope,
    hasDistinct,
    topClause,
    offsetFetchClause: clauses.offsetFetch,
    aliasMap,
    sources,
    joins,
    whereFilter,
    havingFilter,
    groupBy,
    orderBy,
    projections,
    pivots,
    derivedTables,
  };
}

function cleanDisplayName(rawName: string): string {
  const parts = splitQualifiedName(rawName);
  return [parts.database, parts.schema, parts.name].filter(Boolean).join('.');
}

function resolveAgainstCatalog(
  source: SqlSourceObjectRef,
  connections: CatalogConnectionContext[],
  assets: CatalogAssetContext[],
  overrides: SourceResolutionOverride[],
): void {
  if (source.kind !== 'table_or_view') {
    source.resolutionStatus = 'internal';
    return;
  }

  // User-supplied explicit mapping override takes precedence
  const override = overrides.find(
    (o) =>
      o.rawName.toLowerCase() === source.rawName.toLowerCase() ||
      o.rawName.toLowerCase() === source.objectName.toLowerCase(),
  );
  if (override) {
    const conn = connections.find((c) => c.id === override.connectionId);
    if (conn) {
      source.resolvedConnectionId = conn.id;
      source.resolvedConnectionName = conn.name;
      source.resolvedConnectionType = conn.type;
      source.resolutionStatus = 'resolved';
      if (override.database) source.database = override.database;
      if (override.schema) source.schema = override.schema;
      if (override.table) source.objectName = override.table;
      const matchingAsset = assets.find(
        (a) =>
          a.connectionId === conn.id &&
          a.tableName.toLowerCase() === source.objectName.toLowerCase(),
      );
      if (matchingAsset) {
        source.resolvedAssetType = matchingAsset.assetType;
        source.knownColumns = matchingAsset.columnsJson ?? [];
      }
      return;
    }
  }

  const connMap = new Map(connections.map((c) => [c.id, c]));
  const matches = assets.filter((a) => {
    const nameMatch = a.tableName.toLowerCase() === source.objectName.toLowerCase();
    if (!nameMatch) return false;
    if (source.schema && a.schemaName.toLowerCase() !== source.schema.toLowerCase()) return false;
    if (source.database && a.databaseName.toLowerCase() !== source.database.toLowerCase()) return false;
    return true;
  });

  const uniqueConnIds = Array.from(new Set(matches.map((m) => m.connectionId)));
  source.candidateConnections = matches
    .map((m) => {
      const c = connMap.get(m.connectionId);
      if (!c) return null;
      return { id: c.id, name: c.name, type: c.type, databaseName: m.databaseName, schemaName: m.schemaName };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  if (uniqueConnIds.length === 1) {
    const m = matches[0];
    const c = connMap.get(m.connectionId);
    if (c) {
      source.resolvedConnectionId = c.id;
      source.resolvedConnectionName = c.name;
      source.resolvedConnectionType = c.type;
      source.database = source.database ?? m.databaseName;
      source.schema = source.schema ?? m.schemaName;
      source.resolvedAssetType = m.assetType;
      source.knownColumns = m.columnsJson ?? [];
      source.resolutionStatus = 'resolved';
      return;
    }
  }

  if (uniqueConnIds.length > 1) {
    source.resolutionStatus = 'ambiguous';
    return;
  }

  // Fallback: offer available SQL Server connections as candidates without guessing
  const sqlConns = connections.filter((c) => c.type === 'sqlserver' || c.role === 'source' || c.role === 'both');
  if (source.candidateConnections.length === 0) {
    source.candidateConnections = sqlConns.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      databaseName: c.databaseName,
      schemaName: c.defaultSchema || 'dbo',
    }));
  }
  source.resolutionStatus = 'unresolved';
}

export function analyzeSqlView(
  rawSql: string,
  options?: {
    connections?: CatalogConnectionContext[];
    assets?: CatalogAssetContext[];
    overrides?: SourceResolutionOverride[];
  },
): SqlAnalysisResult {
  const emptyResult = (error: string): SqlAnalysisResult => ({
    ok: false,
    error,
    originalSql: rawSql,
    viewHeader: null,
    ctes: [],
    sources: [],
    joins: [],
    filters: [],
    projections: [],
    columnRoles: {
      selected: [], join: [], filter: [], groupBy: [],
      aggregationInputs: [], orderBy: [], calculated: [], windowInputs: [], output: [],
    },
    groupBy: [],
    orderBy: [],
    topClause: null,
    offsetFetchClause: null,
    hasDistinct: false,
    setOperations: [],
    pivotOperations: [],
    derivedTables: [],
    lineage: [],
    compatibility: [],
    summary: {
      totalSources: 0, resolvedSources: 0, unresolvedSources: 0, ambiguousSources: 0,
      referencedColumnsCount: 0, joinsCount: 0, filtersCount: 0, calculatedExpressionsCount: 0,
      aggregationsCount: 0, windowFunctionsCount: 0, ctesCount: 0, recursiveCtesCount: 0,
      unionsCount: 0, setOpsCount: 0, subqueriesCount: 0, pivotsCount: 0, appliesCount: 0,
      fullySupportedCount: 0, partiallySupportedCount: 0, unsupportedCount: 0,
      pipelineStatus: 'blocked',
    },
    warnings: [],
  });

  if (!rawSql || !rawSql.trim()) {
    return emptyResult('SQL definition is empty.');
  }

  let cleaned = stripComments(rawSql).trim().replace(/;+\s*$/, '');
  if (!cleaned) {
    return emptyResult('SQL definition contains only comments.');
  }

  // Strip optional CREATE [OR ALTER] VIEW ... AS header
  let viewHeader: SqlAnalysisResult['viewHeader'] = null;
  const viewMatch = cleaned.match(
    /^CREATE\s+(?:OR\s+ALTER\s+)?VIEW\s+((?:\[[^\]]+\]|"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(?:\s*\.\s*(?:\[[^\]]+\]|"[^"]+"|[A-Za-z_][A-Za-z0-9_]*)){0,2})(?:\s+WITH\s+[A-Z_,\s]+)?\s+AS\s+/i,
  );
  if (viewMatch) {
    const parts = splitQualifiedName(viewMatch[1].replace(/\s*\.\s*/g, '.'));
    viewHeader = { database: parts.database, schema: parts.schema, viewName: parts.name };
    cleaned = cleaned.slice(viewMatch[0].length).trim();
  }

  // Security validation: reject mutating/administrative statements outside strings
  const upperNoStrings = stripStringLiterals(cleaned).toUpperCase();
  const forbidden = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|MERGE|EXEC|EXECUTE|XP_CMDSHELL|SP_EXECUTESQL|OPENROWSET|OPENDATASOURCE|GRANT|REVOKE|CREATE\s+TABLE|CREATE\s+PROC)\b/;
  if (forbidden.test(upperNoStrings)) {
    const match = upperNoStrings.match(forbidden);
    return emptyResult(`Rejected non-read-only SQL keyword "${match?.[1] ?? 'DDL/DML'}". Provide a SELECT or CREATE VIEW statement.`);
  }

  if (!/^(WITH|SELECT|\()\b/i.test(cleaned)) {
    return emptyResult('Only read-only SELECT statements, CTEs (WITH ...), or CREATE VIEW definitions are supported.');
  }

  const warnings: string[] = [];
  const { ctes: rawCtes, rest } = extractCtes(cleaned);
  const cteNames = new Set(rawCtes.map((c) => c.name.toLowerCase()));

  const allBlocks: ParsedQueryBlock[] = [];
  const ctes: SqlCteDef[] = [];
  const setOperations: SqlAnalysisResult['setOperations'] = [];
  const pivotOperations: SqlAnalysisResult['pivotOperations'] = [];
  const derivedTables: SqlAnalysisResult['derivedTables'] = [];

  // Parse each CTE
  for (const cte of rawCtes) {
    const { branches, ops } = splitTopLevelSetOps(cte.body);
    const isRecursive = new RegExp(`\\bFROM\\s+${cte.name}\\b|\\bJOIN\\s+${cte.name}\\b`, 'i').test(cte.body);
    if (isRecursive) {
      warnings.push(`CTE "${cte.name}" is recursive. Declarative ETL DAG engines cannot execute unbounded recursion directly.`);
    }
    const cteJoins: SqlJoinDef[] = [];
    const cteFilters: SqlFilterDef[] = [];
    const cteSources: string[] = [];
    const cteProjs: SqlProjectedColumn[] = [];
    let cteGroupBy: string[] = [];
    let cteHaving: SqlFilterDef | null = null;
    let cteOrderBy: string[] = [];
    let cteDistinct = false;

    for (const op of ops) {
      setOperations.push({ type: op, branchCount: branches.length });
    }

    branches.forEach((br, bi) => {
      const scope = branches.length > 1 ? `${cte.name}#${bi + 1}` : cte.name;
      const parsed = parseSingleSelectBlock(br, scope, cteNames);
      if (!parsed) return;
      allBlocks.push(parsed);
      cteSources.push(...parsed.sources.map((s) => s.rawName));
      cteJoins.push(...parsed.joins);
      if (parsed.whereFilter) cteFilters.push(parsed.whereFilter);
      if (parsed.havingFilter) {
        cteFilters.push(parsed.havingFilter);
        cteHaving = parsed.havingFilter;
      }
      if (bi === 0) {
        cteProjs.push(...parsed.projections);
        cteGroupBy = parsed.groupBy;
        cteOrderBy = parsed.orderBy;
      }
      if (parsed.hasDistinct) cteDistinct = true;
      pivotOperations.push(...parsed.pivots);
      derivedTables.push(...parsed.derivedTables);
    });

    ctes.push({
      name: cte.name,
      rawSql: cte.body,
      isRecursive,
      sourceObjects: Array.from(new Set(cteSources)),
      joins: cteJoins,
      filters: cteFilters,
      projections: cteProjs,
      groupBy: cteGroupBy,
      having: cteHaving,
      hasDistinct: cteDistinct,
      unionBranches: branches.length,
      orderBy: cteOrderBy,
    });
  }

  // Parse main query (including UNION / INTERSECT / EXCEPT)
  const { branches: mainBranches, ops: mainOps } = splitTopLevelSetOps(rest);
  for (const op of mainOps) {
    setOperations.push({ type: op, branchCount: mainBranches.length });
  }

  const mainBlocks: ParsedQueryBlock[] = [];
  mainBranches.forEach((br, bi) => {
    const scope = mainBranches.length > 1 ? `main#${bi + 1}` : 'main';
    const parsed = parseSingleSelectBlock(br, scope, cteNames);
    if (!parsed) return;
    mainBlocks.push(parsed);
    allBlocks.push(parsed);
    pivotOperations.push(...parsed.pivots);
    derivedTables.push(...parsed.derivedTables);
  });

  // Recursively parse derived tables so their inner physical tables & joins are discovered
  const processedDerived = new Set<string>();
  const derivedQueue = [...derivedTables];
  while (derivedQueue.length > 0) {
    const dt = derivedQueue.shift()!;
    if (processedDerived.has(dt.id)) continue;
    processedDerived.add(dt.id);
    const { branches, ops: dtOps } = splitTopLevelSetOps(dt.rawSql);
    for (const op of dtOps) {
      setOperations.push({ type: op, branchCount: branches.length });
    }
    branches.forEach((br, bi) => {
      const parsed = parseSingleSelectBlock(br, `${dt.id}${branches.length > 1 ? `#${bi + 1}` : ''}`, cteNames);
      if (!parsed) return;
      allBlocks.push(parsed);
      pivotOperations.push(...parsed.pivots);
      for (const nested of parsed.derivedTables) {
        derivedTables.push(nested);
        derivedQueue.push(nested);
      }
    });
  }

  if (mainBlocks.length === 0 && allBlocks.length === 0) {
    return emptyResult('Could not parse a valid SELECT query structure from the provided SQL.');
  }

  // Aggregate unique source objects across all blocks
  const sourceMap = new Map<string, SqlSourceObjectRef>();
  for (const block of allBlocks) {
    for (const s of block.sources) {
      if (s.kind !== 'table_or_view') continue;
      const key = s.rawName.toLowerCase();
      let ref = sourceMap.get(key);
      if (!ref) {
        const parts = splitQualifiedName(s.rawName);
        ref = {
          id: `src_${sourceMap.size + 1}`,
          rawName: s.rawName,
          database: parts.database,
          schema: parts.schema,
          objectName: parts.name,
          alias: s.alias,
          kind: s.kind,
          referencedColumns: [],
          usages: [],
          resolvedConnectionId: null,
          resolvedConnectionName: null,
          resolvedConnectionType: null,
          resolvedAssetType: null,
          resolutionStatus: 'unresolved',
          candidateConnections: [],
          knownColumns: [],
        };
        sourceMap.set(key, ref);
      }
      if (!ref.usages.includes(s.usage)) ref.usages.push(s.usage);
    }
  }

  // Collect referenced columns per source & role
  const roles = {
    selected: new Set<string>(),
    join: new Set<string>(),
    filter: new Set<string>(),
    groupBy: new Set<string>(),
    aggregationInputs: new Set<string>(),
    orderBy: new Set<string>(),
    calculated: new Set<string>(),
    windowInputs: new Set<string>(),
    output: new Set<string>(),
  };

  const addRefToSource = (resolvedObj: string | null, column: string) => {
    if (!column || column === '*') return;
    if (resolvedObj) {
      const ref = sourceMap.get(resolvedObj.toLowerCase());
      if (ref && !ref.referencedColumns.includes(column)) {
        ref.referencedColumns.push(column);
      }
    }
  };

  const allJoins = allBlocks.flatMap((b) => b.joins);
  const allFilters: SqlFilterDef[] = [];
  for (const block of allBlocks) {
    if (block.whereFilter) allFilters.push(block.whereFilter);
    if (block.havingFilter) allFilters.push(block.havingFilter);

    for (const p of block.projections) {
      for (const r of p.sourceRefs) {
        const label = r.resolvedObject ? `${r.resolvedObject}.${r.column}` : r.column;
        roles.selected.add(label);
        addRefToSource(r.resolvedObject, r.column);
        if (p.categories.includes('aggregation')) roles.aggregationInputs.add(label);
        if (p.categories.includes('calculated') || p.categories.includes('conditional')) roles.calculated.add(label);
        if (p.categories.includes('window')) roles.windowInputs.add(label);
      }
    }
    for (const j of block.joins) {
      for (const c of j.conditions) {
        const lObj = c.leftTableOrAlias ? block.aliasMap.get(c.leftTableOrAlias.toLowerCase()) ?? null : null;
        const rObj = c.rightTableOrAlias ? block.aliasMap.get(c.rightTableOrAlias.toLowerCase()) ?? null : null;
        roles.join.add(lObj ? `${lObj}.${c.leftColumn}` : c.leftExpression);
        roles.join.add(rObj ? `${rObj}.${c.rightColumn}` : c.rightExpression);
        addRefToSource(lObj, c.leftColumn);
        addRefToSource(rObj, c.rightColumn);
      }
    }
    if (block.whereFilter) {
      for (const col of block.whereFilter.referencedColumns) {
        roles.filter.add(col);
        const dotIdx = col.lastIndexOf('.');
        if (dotIdx > 0) addRefToSource(col.slice(0, dotIdx), col.slice(dotIdx + 1));
      }
    }
    for (const g of block.groupBy) {
      roles.groupBy.add(g);
      const refs = extractColumnRefsFromExpr(g, block.aliasMap);
      for (const r of refs) addRefToSource(r.resolvedObject, r.column);
    }
    for (const o of block.orderBy) {
      roles.orderBy.add(o);
      const refs = extractColumnRefsFromExpr(o, block.aliasMap);
      for (const r of refs) addRefToSource(r.resolvedObject, r.column);
    }
  }

  const primaryMain = mainBlocks[0] ?? allBlocks[0];
  const outputProjections = primaryMain.projections;
  for (const p of outputProjections) roles.output.add(p.outputName);

  // Resolve sources against actual Meridian connections & catalog
  const sources = Array.from(sourceMap.values());
  const conns = options?.connections ?? [];
  const assets = options?.assets ?? [];
  const overrides = options?.overrides ?? [];
  for (const s of sources) {
    resolveAgainstCatalog(s, conns, assets, overrides);
  }

  // Build column-level lineage
  const cteProjMap = new Map<string, Map<string, SqlProjectedColumn>>();
  for (const cte of ctes) {
    const pm = new Map<string, SqlProjectedColumn>();
    for (const p of cte.projections) pm.set(p.outputName.toLowerCase(), p);
    cteProjMap.set(cte.name.toLowerCase(), pm);
  }

  const traceBackToPhysical = (
    proj: SqlProjectedColumn,
    visited = new Set<string>(),
  ): { physicalSources: string[]; physicalCols: string[] } => {
    const physicalSources = new Set<string>();
    const physicalCols = new Set<string>();
    for (const ref of proj.sourceRefs) {
      const objName = ref.resolvedObject ?? ref.tableOrAlias ?? '';
      const cteMap = cteProjMap.get(objName.toLowerCase());
      if (cteMap) {
        const inner = cteMap.get(ref.column.toLowerCase());
        const key = `${objName.toLowerCase()}.${ref.column.toLowerCase()}`;
        if (inner && !visited.has(key)) {
          visited.add(key);
          const traced = traceBackToPhysical(inner, visited);
          traced.physicalSources.forEach((s) => physicalSources.add(s));
          traced.physicalCols.forEach((c) => physicalCols.add(c));
          continue;
        }
      }
      if (objName && !objName.startsWith('derived:')) {
        physicalSources.add(objName);
        physicalCols.add(`${objName}.${ref.column}`);
      } else {
        physicalCols.add(ref.column);
      }
    }
    return { physicalSources: Array.from(physicalSources), physicalCols: Array.from(physicalCols) };
  };

  const lineage: ColumnLineageEntry[] = outputProjections.map((p) => {
    const traced = traceBackToPhysical(p);
    const joinDeps = allJoins
      .filter((j) =>
        traced.physicalSources.some(
          (ps) => j.leftInput.toLowerCase().includes(ps.toLowerCase()) || j.rightInput.toLowerCase() === ps.toLowerCase(),
        ),
      )
      .map((j) => `${j.joinType} ${j.rightInput}`);
    const aliasChanged =
      p.sourceRefs.length === 1 &&
      p.sourceRefs[0].column.toLowerCase() !== p.outputName.toLowerCase();
    const steps: string[] = [
      ...traced.physicalCols,
      ...p.operations.filter((op) => op !== 'DIRECT'),
      p.outputName,
    ];
    return {
      outputColumn: p.outputName,
      sourceObjects: traced.physicalSources,
      sourceColumns: traced.physicalCols,
      joinDependencies: Array.from(new Set(joinDeps)).slice(0, 6),
      operations: p.operations,
      expression: p.rawExpression,
      aliasChanged,
      dataTypeHint: p.dataTypeHint,
      steps: Array.from(new Set(steps)),
    };
  });

  // Compatibility assessment against actual Meridian components
  const compatibility: SqlCompatibilityItem[] = [];

  for (const s of sources) {
    compatibility.push({
      operation: `FROM ${s.rawName}`,
      category: 'source',
      detail: `Read source object "${s.rawName}"`,
      scope: 'global',
      status: s.resolutionStatus === 'resolved' ? 'fully_supported' : 'partially_supported',
      mappedComponentId: s.resolvedConnectionType ? `src_${s.resolvedConnectionType}` : 'src_sqlserver',
      ...(s.resolutionStatus !== 'resolved'
        ? { reason: s.resolutionStatus === 'ambiguous' ? 'Multiple connections match this table name.' : 'Object not yet mapped to an authorized Meridian connection.' }
        : {}),
    });
  }

  for (const j of allJoins) {
    compatibility.push({
      operation: `${j.joinType} ${j.rightInput}`,
      category: 'join',
      detail: j.rawOnClause ? `ON ${j.rawOnClause}` : 'No ON predicate',
      scope: j.scope,
      status:
        j.supported === 'full'
          ? 'fully_supported'
          : j.supported === 'partial'
            ? 'partially_supported'
            : 'unsupported',
      mappedComponentId: j.supported === 'unsupported' ? 'code_sql' : 'tr_join',
      ...(j.note ? { reason: j.note } : {}),
    });
  }

  for (const f of allFilters) {
    compatibility.push({
      operation: `${f.clause} filter`,
      category: 'filter',
      detail: f.rawExpression.slice(0, 140),
      scope: f.scope,
      status: f.supported === 'full' ? 'fully_supported' : 'partially_supported',
      mappedComponentId: f.supported === 'full' ? 'tr_filter_rows' : 'code_sql',
      ...(f.hasSubquery ? { reason: 'Subquery predicate inside filter requires DuckDB/SQL evaluation.' } : {}),
    });
  }

  const allProjs = allBlocks.flatMap((b) => b.projections);
  const calcCount = allProjs.filter((p) =>
    p.categories.some((c) => ['calculated', 'conditional', 'null_handling', 'string_fn', 'date_fn', 'cast'].includes(c)),
  ).length;
  const aggCount = allProjs.filter((p) => p.categories.includes('aggregation')).length;
  const winCount = allProjs.filter((p) => p.categories.includes('window')).length;

  for (const p of allProjs) {
    if (p.categories.includes('conditional')) {
      compatibility.push({
        operation: `CASE/IIF → ${p.outputName}`,
        category: 'expression',
        detail: p.rawExpression.slice(0, 120),
        scope: p.scope,
        status: 'fully_supported',
        mappedComponentId: 'tr_conditional',
      });
    } else if (p.categories.includes('cast')) {
      compatibility.push({
        operation: `CAST/CONVERT → ${p.outputName}`,
        category: 'cast',
        detail: p.rawExpression.slice(0, 120),
        scope: p.scope,
        status: 'fully_supported',
        mappedComponentId: 'tr_cast_types',
      });
    } else if (p.categories.includes('null_handling')) {
      compatibility.push({
        operation: `COALESCE/ISNULL → ${p.outputName}`,
        category: 'expression',
        detail: p.rawExpression.slice(0, 120),
        scope: p.scope,
        status: 'fully_supported',
        mappedComponentId: 'tr_fill_nulls',
      });
    } else if (p.categories.includes('calculated')) {
      compatibility.push({
        operation: `Calculated → ${p.outputName}`,
        category: 'expression',
        detail: p.rawExpression.slice(0, 120),
        scope: p.scope,
        status: 'fully_supported',
        mappedComponentId: 'tr_calc_column',
      });
    }
    if (p.categories.includes('aggregation')) {
      compatibility.push({
        operation: `${p.aggFn ?? 'AGG'} → ${p.outputName}`,
        category: 'aggregation',
        detail: p.rawExpression.slice(0, 120),
        scope: p.scope,
        status: 'fully_supported',
        mappedComponentId: 'tr_aggregate',
      });
    }
    if (p.categories.includes('window')) {
      compatibility.push({
        operation: `Window ${p.windowSpec?.fn ?? ''} → ${p.outputName}`,
        category: 'window',
        detail: p.rawExpression.slice(0, 120),
        scope: p.scope,
        status: 'fully_supported',
        mappedComponentId: 'tr_window',
      });
    }
  }

  for (const cte of ctes) {
    compatibility.push({
      operation: `CTE ${cte.name}`,
      category: 'cte',
      detail: cte.isRecursive ? 'Recursive CTE self-reference' : `${cte.sourceObjects.length} source(s), ${cte.joins.length} join(s)`,
      scope: cte.name,
      status: cte.isRecursive ? 'unsupported' : 'fully_supported',
      mappedComponentId: cte.isRecursive ? 'code_sql' : null,
      ...(cte.isRecursive ? { reason: 'Recursive CTEs cannot be unrolled into a finite DAG without bounded iteration.' } : {}),
    });
  }

  for (const setOp of setOperations) {
    const isUnion = setOp.type === 'UNION' || setOp.type === 'UNION ALL';
    compatibility.push({
      operation: setOp.type,
      category: 'set_op',
      detail: `${setOp.branchCount} branches combined`,
      scope: 'global',
      status: isUnion ? 'fully_supported' : 'unsupported',
      mappedComponentId: isUnion ? 'tr_union' : 'code_sql',
      ...(!isUnion ? { reason: `${setOp.type} requires an isolated SQL Transformation node; native Meridian Union supports UNION/UNION ALL.` } : {}),
    });
  }

  for (const pv of pivotOperations) {
    compatibility.push({
      operation: pv.type,
      category: 'reshape',
      detail: pv.raw.slice(0, 120),
      scope: pv.scope,
      status: 'partially_supported',
      mappedComponentId: pv.type === 'PIVOT' ? 'tr_pivot' : 'tr_unpivot',
      reason: `T-SQL ${pv.type} syntax requires manual verification of pivot column & aggregation mapping.`,
    });
  }

  if (primaryMain.hasDistinct) {
    compatibility.push({
      operation: 'DISTINCT',
      category: 'dedup',
      detail: 'Eliminate duplicate rows from output stream',
      scope: primaryMain.scope,
      status: 'fully_supported',
      mappedComponentId: 'tr_drop_duplicates',
    });
  }
  if (primaryMain.orderBy.length > 0) {
    compatibility.push({
      operation: 'ORDER BY',
      category: 'sort',
      detail: primaryMain.orderBy.join(', '),
      scope: primaryMain.scope,
      status: 'fully_supported',
      mappedComponentId: 'tr_sort',
    });
  }
  if (primaryMain.topClause || primaryMain.offsetFetchClause) {
    compatibility.push({
      operation: primaryMain.topClause ? `TOP (${primaryMain.topClause})` : 'OFFSET / FETCH',
      category: 'limit',
      detail: [primaryMain.topClause, primaryMain.offsetFetchClause].filter(Boolean).join(' '),
      scope: primaryMain.scope,
      status: 'partially_supported',
      mappedComponentId: 'code_sql',
      reason: 'Row-limiting TOP/OFFSET-FETCH clause should be verified in target extraction or SQL step.',
    });
  }

  // Unsupported T-SQL extensions check
  if (/\bFOR\s+XML\b|\bFOR\s+JSON\b/i.test(upperNoStrings)) {
    compatibility.push({
      operation: 'FOR XML / FOR JSON',
      category: 'tsql_ext',
      detail: 'T-SQL serialization clause detected',
      scope: 'global',
      status: 'unsupported',
      mappedComponentId: 'code_sql',
      reason: 'FOR XML / FOR JSON serialization has no declarative equivalent in Polars DAG nodes.',
    });
    warnings.push('Detected FOR XML / FOR JSON serialization clause which is unsupported natively.');
  }
  if (/\bOPENJSON\b/i.test(upperNoStrings)) {
    compatibility.push({
      operation: 'OPENJSON',
      category: 'tsql_ext',
      detail: 'T-SQL JSON table-valued function',
      scope: 'global',
      status: 'unsupported',
      mappedComponentId: 'code_sql',
      reason: 'OPENJSON table-valued parsing must be isolated in a SQL or Python transformation step.',
    });
    warnings.push('Detected OPENJSON which requires manual isolated transformation.');
  }

  const fullySupportedCount = compatibility.filter((c) => c.status === 'fully_supported').length;
  const partiallySupportedCount = compatibility.filter((c) => c.status === 'partially_supported').length;
  const unsupportedCount = compatibility.filter((c) => c.status === 'unsupported').length;
  const resolvedSources = sources.filter((s) => s.resolutionStatus === 'resolved').length;
  const unresolvedSources = sources.filter((s) => s.resolutionStatus === 'unresolved').length;
  const ambiguousSources = sources.filter((s) => s.resolutionStatus === 'ambiguous').length;
  const recursiveCtesCount = ctes.filter((c) => c.isRecursive).length;
  const appliesCount = allJoins.filter((j) => j.joinType === 'CROSS APPLY' || j.joinType === 'OUTER APPLY').length;

  const pipelineStatus: SqlAnalysisSummary['pipelineStatus'] =
    unsupportedCount > 0 || partiallySupportedCount > 0 || unresolvedSources > 0 || ambiguousSources > 0
      ? 'requires_review'
      : 'ready';

  return {
    ok: true,
    originalSql: rawSql,
    viewHeader,
    ctes,
    sources,
    joins: allJoins,
    filters: allFilters,
    projections: outputProjections,
    columnRoles: {
      selected: Array.from(roles.selected),
      join: Array.from(roles.join),
      filter: Array.from(roles.filter),
      groupBy: Array.from(roles.groupBy),
      aggregationInputs: Array.from(roles.aggregationInputs),
      orderBy: Array.from(roles.orderBy),
      calculated: Array.from(roles.calculated),
      windowInputs: Array.from(roles.windowInputs),
      output: Array.from(roles.output),
    },
    groupBy: primaryMain.groupBy,
    orderBy: primaryMain.orderBy,
    topClause: primaryMain.topClause,
    offsetFetchClause: primaryMain.offsetFetchClause,
    hasDistinct: primaryMain.hasDistinct,
    setOperations,
    pivotOperations,
    derivedTables,
    lineage,
    compatibility,
    summary: {
      totalSources: sources.length,
      resolvedSources,
      unresolvedSources,
      ambiguousSources,
      referencedColumnsCount: sources.reduce((acc, s) => acc + s.referencedColumns.length, 0),
      joinsCount: allJoins.length,
      filtersCount: allFilters.length,
      calculatedExpressionsCount: calcCount,
      aggregationsCount: aggCount,
      windowFunctionsCount: winCount,
      ctesCount: ctes.length,
      recursiveCtesCount,
      unionsCount: setOperations.filter((s) => s.type === 'UNION' || s.type === 'UNION ALL').length,
      setOpsCount: setOperations.length,
      subqueriesCount: derivedTables.length,
      pivotsCount: pivotOperations.length,
      appliesCount,
      fullySupportedCount,
      partiallySupportedCount,
      unsupportedCount,
      pipelineStatus,
    },
    warnings,
  };
}
