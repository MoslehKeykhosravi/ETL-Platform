export type QuarantineStatus =
  | 'pending'
  | 'investigating'
  | 'corrected'
  | 'ready_for_reprocessing'
  | 'reprocessing'
  | 'resolved'
  | 'failed_again'
  | 'ignored';

export type ErrorClassification =
  | 'row_level'
  | 'component_level'
  | 'pipeline_level'
  | 'infrastructure';

export type RejectionPolicy =
  | 'continue_and_quarantine'
  | 'stop_above_threshold'
  | 'stop_on_critical'
  | 'continue_with_warnings'
  | 'reject_all_schema_mismatch';

export interface ExpectedFieldRule {
  column: string;
  expectedType: 'BIGINT' | 'INT' | 'DECIMAL' | 'FLOAT' | 'DATETIME' | 'DATE' | 'VARCHAR' | 'BOOLEAN';
  nullable?: boolean;
  min?: number;
  max?: number;
  regex?: string;
}

export interface RowValidationError {
  column: string;
  errorCode: string;
  expectedType: string;
  actualValue: unknown;
  actualType: string;
  rule: string;
  message: string;
  severity: 'error' | 'warning' | 'info';
}

export interface QuarantinedRowCandidate {
  rowIndex: number;
  businessKey: string;
  originalPayload: Record<string, unknown>;
  originalDataTypes: Record<string, string>;
  expectedDataTypes: Record<string, string>;
  errors: RowValidationError[];
}

export interface BatchQualitySummary {
  classification: ErrorClassification;
  policyApplied: RejectionPolicy;
  executionStatus: 'succeeded' | 'partially_succeeded' | 'failed';
  sourceRowsExtracted: number;
  rowsValidatedOk: number;
  rowsRejected: number;
  rowsQuarantined: number;
  shouldAbort: boolean;
  abortReason: string | null;
  quarantinedRows: QuarantinedRowCandidate[];
  validRows: Record<string, unknown>[];
}

function detectJsType(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return 'BOOLEAN';
  if (typeof value === 'number') return Number.isInteger(value) ? 'INTEGER' : 'FLOAT';
  if (typeof value === 'string') return 'VARCHAR';
  return typeof value;
}

export function validateFieldValue(
  value: unknown,
  rule: ExpectedFieldRule,
): RowValidationError | null {
  const actualType = detectJsType(value);
  if (value === null || value === undefined || value === '') {
    if (rule.nullable === false) {
      return {
        column: rule.column,
        errorCode: 'NULL_CONSTRAINT_VIOLATION',
        expectedType: rule.expectedType,
        actualValue: value ?? null,
        actualType,
        rule: `NOT NULL (${rule.column})`,
        message: `Column "${rule.column}" is required and cannot be null or empty.`,
        severity: 'error',
      };
    }
    return null;
  }

  const str = String(value).trim();

  switch (rule.expectedType) {
    case 'BIGINT':
    case 'INT': {
      if (!/^-?\d+$/.test(str)) {
        return {
          column: rule.column,
          errorCode: 'INVALID_INTEGER_CAST',
          expectedType: rule.expectedType,
          actualValue: value,
          actualType,
          rule: `TYPE(${rule.column}) = ${rule.expectedType}`,
          message: `Cannot cast "${str}" to ${rule.expectedType}.`,
          severity: 'error',
        };
      }
      const num = Number(str);
      if (rule.min !== undefined && num < rule.min) {
        return {
          column: rule.column,
          errorCode: 'RANGE_BELOW_MIN',
          expectedType: rule.expectedType,
          actualValue: value,
          actualType,
          rule: `${rule.column} >= ${rule.min}`,
          message: `Value ${num} is below minimum ${rule.min}.`,
          severity: 'error',
        };
      }
      if (rule.max !== undefined && num > rule.max) {
        return {
          column: rule.column,
          errorCode: 'RANGE_ABOVE_MAX',
          expectedType: rule.expectedType,
          actualValue: value,
          actualType,
          rule: `${rule.column} <= ${rule.max}`,
          message: `Value ${num} exceeds maximum ${rule.max}.`,
          severity: 'error',
        };
      }
      return null;
    }
    case 'DECIMAL':
    case 'FLOAT': {
      if (!/^-?\d+(\.\d{1,10})?$/.test(str)) {
        return {
          column: rule.column,
          errorCode: 'INVALID_DECIMAL_CAST',
          expectedType: rule.expectedType,
          actualValue: value,
          actualType,
          rule: `TYPE(${rule.column}) = ${rule.expectedType}`,
          message: `Cannot parse "${str}" as ${rule.expectedType}.`,
          severity: 'error',
        };
      }
      const num = Number(str);
      if (rule.min !== undefined && num < rule.min) {
        return {
          column: rule.column,
          errorCode: 'RANGE_BELOW_MIN',
          expectedType: rule.expectedType,
          actualValue: value,
          actualType,
          rule: `${rule.column} >= ${rule.min}`,
          message: `Amount ${num} is below minimum ${rule.min}.`,
          severity: 'error',
        };
      }
      if (rule.max !== undefined && num > rule.max) {
        return {
          column: rule.column,
          errorCode: 'RANGE_ABOVE_MAX',
          expectedType: rule.expectedType,
          actualValue: value,
          actualType,
          rule: `${rule.column} <= ${rule.max}`,
          message: `Amount ${num} exceeds maximum ${rule.max}.`,
          severity: 'error',
        };
      }
      return null;
    }
    case 'DATETIME':
    case 'DATE': {
      const parsed = Date.parse(str);
      if (Number.isNaN(parsed) || !/^\d{4}-\d{2}-\d{2}/.test(str)) {
        return {
          column: rule.column,
          errorCode: 'INVALID_DATETIME_CAST',
          expectedType: rule.expectedType,
          actualValue: value,
          actualType,
          rule: `TYPE(${rule.column}) = ${rule.expectedType}`,
          message: `"${str}" is not a valid ISO ${rule.expectedType}.`,
          severity: 'error',
        };
      }
      const month = Number.parseInt(str.slice(5, 7), 10);
      const day = Number.parseInt(str.slice(8, 10), 10);
      if (month < 1 || month > 12 || day < 1 || day > 31) {
        return {
          column: rule.column,
          errorCode: 'INVALID_CALENDAR_DATE',
          expectedType: rule.expectedType,
          actualValue: value,
          actualType,
          rule: `VALID_DATE(${rule.column})`,
          message: `"${str}" contains an impossible calendar date.`,
          severity: 'error',
        };
      }
      return null;
    }
    case 'BOOLEAN': {
      if (!['true', 'false', '0', '1', 'yes', 'no'].includes(str.toLowerCase())) {
        return {
          column: rule.column,
          errorCode: 'INVALID_BOOLEAN_CAST',
          expectedType: rule.expectedType,
          actualValue: value,
          actualType,
          rule: `TYPE(${rule.column}) = BOOLEAN`,
          message: `Cannot parse "${str}" as BOOLEAN.`,
          severity: 'error',
        };
      }
      return null;
    }
    case 'VARCHAR': {
      if (rule.regex) {
        try {
          const rx = new RegExp(rule.regex);
          if (!rx.test(str)) {
            return {
              column: rule.column,
              errorCode: 'REGEX_MISMATCH',
              expectedType: rule.expectedType,
              actualValue: value,
              actualType,
              rule: `${rule.column} MATCHES /${rule.regex}/`,
              message: `"${str}" failed pattern validation.`,
              severity: 'error',
            };
          }
        } catch {
          return null;
        }
      }
      return null;
    }
  }
}

export function validateBatchWithQuarantine(params: {
  rows: Record<string, unknown>[];
  rules: ExpectedFieldRule[];
  businessKeyColumn: string;
  policy?: RejectionPolicy;
  maxRejectPercent?: number;
  maxRejectCount?: number;
}): BatchQualitySummary {
  const policy = params.policy ?? 'continue_and_quarantine';
  const expectedMap: Record<string, string> = {};
  for (const r of params.rules) expectedMap[r.column] = r.expectedType;

  const validRows: Record<string, unknown>[] = [];
  const quarantinedRows: QuarantinedRowCandidate[] = [];

  params.rows.forEach((row, idx) => {
    const errors: RowValidationError[] = [];
    for (const rule of params.rules) {
      const err = validateFieldValue(row[rule.column], rule);
      if (err) errors.push(err);
    }

    if (errors.length === 0) {
      validRows.push(row);
    } else {
      const originalDataTypes: Record<string, string> = {};
      for (const [k, v] of Object.entries(row)) {
        originalDataTypes[k] = detectJsType(v);
      }
      const keyVal = row[params.businessKeyColumn];
      quarantinedRows.push({
        rowIndex: idx,
        businessKey: keyVal !== undefined && keyVal !== null && String(keyVal).trim() !== ''
          ? String(keyVal)
          : `ROW_${idx}`,
        originalPayload: { ...row },
        originalDataTypes,
        expectedDataTypes: expectedMap,
        errors,
      });
    }
  });

  const total = params.rows.length;
  const rejected = quarantinedRows.length;
  const rejectPct = total > 0 ? (rejected / total) * 100 : 0;

  let shouldAbort = false;
  let abortReason: string | null = null;

  if (policy === 'stop_above_threshold') {
    if (params.maxRejectPercent !== undefined && rejectPct > params.maxRejectPercent) {
      shouldAbort = true;
      abortReason = `Rejected ratio ${rejectPct.toFixed(2)}% exceeds threshold ${params.maxRejectPercent}%.`;
    } else if (params.maxRejectCount !== undefined && rejected > params.maxRejectCount) {
      shouldAbort = true;
      abortReason = `Rejected count ${rejected} exceeds threshold ${params.maxRejectCount}.`;
    }
  } else if (policy === 'stop_on_critical' && rejected > 0) {
    shouldAbort = true;
    abortReason = `Critical validation policy stopped execution after ${rejected} invalid row(s).`;
  } else if (policy === 'reject_all_schema_mismatch' && total > 0 && rejected === total) {
    shouldAbort = true;
    abortReason = '100% of rows failed validation; schema is incompatible.';
  }

  const executionStatus: 'succeeded' | 'partially_succeeded' | 'failed' = shouldAbort
    ? 'failed'
    : rejected > 0
      ? 'partially_succeeded'
      : 'succeeded';

  return {
    classification: 'row_level',
    policyApplied: policy,
    executionStatus,
    sourceRowsExtracted: total,
    rowsValidatedOk: validRows.length,
    rowsRejected: rejected,
    rowsQuarantined: rejected,
    shouldAbort,
    abortReason,
    quarantinedRows,
    validRows,
  };
}

export function buildCorrectionDiff(
  original: Record<string, unknown>,
  corrected: Record<string, unknown>,
): Array<{ field: string; before: unknown; after: unknown }> {
  const keys = new Set([...Object.keys(original), ...Object.keys(corrected)]);
  const changes: Array<{ field: string; before: unknown; after: unknown }> = [];
  for (const key of keys) {
    const before = original[key];
    const after = corrected[key];
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changes.push({ field: key, before, after });
    }
  }
  return changes;
}

export function planIdempotentReprocessing(params: {
  quarantinedRecordId: number;
  businessKey: string;
  originalPayload: Record<string, unknown>;
  correctedPayload: Record<string, unknown>;
  rules: ExpectedFieldRule[];
  existingDestinationKeys: Set<string>;
}): {
  canReprocess: boolean;
  strategy: 'insert' | 'upsert_merge' | 'blocked';
  idempotencyKey: string;
  validationErrors: RowValidationError[];
  reason: string;
} {
  const errors: RowValidationError[] = [];
  for (const rule of params.rules) {
    const err = validateFieldValue(params.correctedPayload[rule.column], rule);
    if (err) errors.push(err);
  }
  if (errors.length > 0) {
    return {
      canReprocess: false,
      strategy: 'blocked',
      idempotencyKey: `qr:${params.quarantinedRecordId}:${params.businessKey}`,
      validationErrors: errors,
      reason: `Corrected record still fails ${errors.length} validation rule(s).`,
    };
  }

  const alreadyLoaded = params.existingDestinationKeys.has(params.businessKey);
  return {
    canReprocess: true,
    strategy: alreadyLoaded ? 'upsert_merge' : 'insert',
    idempotencyKey: `qr:${params.quarantinedRecordId}:${params.businessKey}`,
    validationErrors: [],
    reason: alreadyLoaded
      ? `Business key "${params.businessKey}" exists in destination; using idempotent upsert/merge to prevent duplicates.`
      : `Validated single record ready for targeted staging insert without full source extraction.`,
  };
}

export function classifyErrorLayer(message: string): ErrorClassification {
  const lower = message.toLowerCase();
  if (
    lower.includes('connection refused') ||
    lower.includes('timeout') ||
    lower.includes('econnrefused') ||
    lower.includes('network') ||
    lower.includes('authentication failed') ||
    lower.includes('login failed')
  ) {
    return 'infrastructure';
  }
  if (lower.includes('cycle') || lower.includes('dag') || lower.includes('pipeline')) {
    return 'pipeline_level';
  }
  if (lower.includes('cast') || lower.includes('null') || lower.includes('range') || lower.includes('regex')) {
    return 'row_level';
  }
  return 'component_level';
}
