import type {
  DestinationLoadMode,
  IncrementalStrategy,
  PluginDescriptorDTO,
  PromotionPreflightResult,
  SchemaChangeClassification,
  SchemaChangeItem,
  SchemaColumnSpec,
} from '../../shared/types/phase11.ts';

// ---------------------------------------------------------------------------
// 11.1 Incremental Extraction Engine
// ---------------------------------------------------------------------------

export interface OverlapWindowResult {
  effectiveStart: string;
  overlapMinutes: number;
  safeToAdvance: boolean;
  reason: string;
}

export function computeIncrementalOverlapWindow(params: {
  lastCommittedWatermark: string;
  overlapMinutes: number;
  stagedAndVerified: boolean;
  candidateWatermark?: string;
}): OverlapWindowResult {
  const parsed = Date.parse(params.lastCommittedWatermark);
  if (Number.isNaN(parsed)) {
    return {
      effectiveStart: params.lastCommittedWatermark,
      overlapMinutes: Math.max(0, params.overlapMinutes),
      safeToAdvance: false,
      reason: 'Watermark is not an ISO-8601 timestamp; using raw cursor value.',
    };
  }
  const overlapMs = Math.max(0, params.overlapMinutes) * 60_000;
  const effectiveStart = new Date(parsed - overlapMs).toISOString();
  const candidateParsed = params.candidateWatermark ? Date.parse(params.candidateWatermark) : NaN;
  const monotonic = Number.isNaN(candidateParsed) || candidateParsed >= parsed;
  const safeToAdvance = params.stagedAndVerified && monotonic;
  return {
    effectiveStart,
    overlapMinutes: Math.max(0, params.overlapMinutes),
    safeToAdvance,
    reason: !params.stagedAndVerified
      ? 'Watermark held back until staging validation and destination commit finish.'
      : !monotonic
        ? 'Refusing backward watermark regression.'
        : 'Safe to commit watermark.',
  };
}

export function deduplicateOverlapRows<T extends Record<string, unknown>>(
  rows: T[],
  keyColumns: string[],
  watermarkColumn?: string,
): { rows: T[]; deduplicatedCount: number } {
  if (keyColumns.length === 0) {
    return { rows: [...rows], deduplicatedCount: 0 };
  }
  const winners = new Map<string, T>();
  let deduplicatedCount = 0;

  for (const row of rows) {
    const key = keyColumns.map((col) => String(row[col] ?? '')).join('\u0000');
    const existing = winners.get(key);
    if (!existing) {
      winners.set(key, row);
      continue;
    }
    deduplicatedCount += 1;
    if (!watermarkColumn) {
      winners.set(key, row);
      continue;
    }
    const prevWm = String(existing[watermarkColumn] ?? '');
    const nextWm = String(row[watermarkColumn] ?? '');
    if (nextWm >= prevWm) {
      winners.set(key, row);
    }
  }

  return { rows: Array.from(winners.values()), deduplicatedCount };
}

export const SUPPORTED_INCREMENTAL_STRATEGIES: IncrementalStrategy[] = [
  'full',
  'watermark',
  'composite_watermark',
  'keyset_pagination',
  'date_range',
  'historical_reload',
  'snapshot',
  'custom_sql',
];

// ---------------------------------------------------------------------------
// 11.2 Schema Evolution Management
// ---------------------------------------------------------------------------

const CLASSIFICATION_RANK: Record<SchemaChangeClassification, number> = {
  compatible: 0,
  requires_mapping: 1,
  requires_approval: 2,
  potentially_destructive: 3,
  incompatible: 4,
};

function tokenizeName(name: string): Set<string> {
  const normalized = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return new Set(normalized);
}

function jaccardSimilarity(a: string, b: string): number {
  const ta = tokenizeName(a);
  const tb = tokenizeName(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let intersection = 0;
  for (const tok of ta) {
    if (tb.has(tok)) intersection += 1;
  }
  const union = new Set([...ta, ...tb]).size;
  return union === 0 ? 0 : intersection / union;
}

function normalizeTypeFamily(rawType: string): string {
  const t = rawType.toLowerCase().replace(/\(.*\)/, '').trim();
  if (['int', 'integer', 'bigint', 'smallint', 'tinyint', 'int64', 'int32'].includes(t)) return 'int';
  if (['decimal', 'numeric', 'float', 'double', 'real', 'float64', 'number'].includes(t)) return 'decimal';
  if (['varchar', 'nvarchar', 'char', 'nchar', 'text', 'string', 'utf8'].includes(t)) return 'string';
  if (['date', 'datetime', 'datetime2', 'timestamp', 'timestamptz'].includes(t)) return 'datetime';
  if (['bool', 'boolean', 'bit'].includes(t)) return 'boolean';
  return t;
}

export function compareSchemas(
  sourceColumns: SchemaColumnSpec[],
  targetColumns: SchemaColumnSpec[],
): {
  classification: SchemaChangeClassification;
  changes: SchemaChangeItem[];
  safeAutoApply: boolean;
} {
  const srcMap = new Map(sourceColumns.map((c) => [c.name, c]));
  const dstMap = new Map(targetColumns.map((c) => [c.name, c]));
  const changes: SchemaChangeItem[] = [];

  const added = sourceColumns.filter((c) => !dstMap.has(c.name));
  const removed = targetColumns.filter((c) => !srcMap.has(c.name));

  // Detect rename candidates before classifying pure add/remove.
  const matchedAdded = new Set<string>();
  const matchedRemoved = new Set<string>();
  for (const addCol of added) {
    let best: { col: SchemaColumnSpec; score: number } | null = null;
    for (const remCol of removed) {
      if (matchedRemoved.has(remCol.name)) continue;
      if (normalizeTypeFamily(addCol.dataType) !== normalizeTypeFamily(remCol.dataType)) continue;
      const score = jaccardSimilarity(addCol.name, remCol.name);
      if (score >= 0.33 && (!best || score > best.score)) {
        best = { col: remCol, score };
      }
    }
    if (best) {
      matchedAdded.add(addCol.name);
      matchedRemoved.add(best.col.name);
      changes.push({
        kind: 'renamed_candidate',
        column: addCol.name,
        previousColumn: best.col.name,
        before: `${best.col.name} (${best.col.dataType})`,
        after: `${addCol.name} (${addCol.dataType})`,
        classification: 'requires_mapping',
        detail: `Possible rename detected (${best.col.name} -> ${addCol.name}). Configure explicit mapping; destination column will not be dropped.`,
        destructive: false,
      });
    }
  }

  for (const addCol of added) {
    if (matchedAdded.has(addCol.name)) continue;
    changes.push({
      kind: 'added',
      column: addCol.name,
      after: `${addCol.dataType}${addCol.nullable ? ' NULL' : ' NOT NULL'}`,
      classification: addCol.nullable ? 'compatible' : 'requires_approval',
      detail: addCol.nullable
        ? `New nullable column ${addCol.name} can be added non-destructively.`
        : `New NOT NULL column ${addCol.name} requires a default or approval before loading.`,
      destructive: false,
    });
  }

  for (const remCol of removed) {
    if (matchedRemoved.has(remCol.name)) continue;
    changes.push({
      kind: 'removed',
      column: remCol.name,
      before: `${remCol.dataType}${remCol.nullable ? ' NULL' : ' NOT NULL'}`,
      classification: 'potentially_destructive',
      detail: `Column ${remCol.name} is absent in source. Destination column is preserved (never auto-dropped).`,
      destructive: true,
    });
  }

  for (const src of sourceColumns) {
    const dst = dstMap.get(src.name);
    if (!dst) continue;

    if (normalizeTypeFamily(src.dataType) !== normalizeTypeFamily(dst.dataType)) {
      changes.push({
        kind: 'type_changed',
        column: src.name,
        before: dst.dataType,
        after: src.dataType,
        classification: 'incompatible',
        detail: `Type family changed from ${dst.dataType} to ${src.dataType}.`,
        destructive: true,
      });
    } else if (src.dataType.toLowerCase() !== dst.dataType.toLowerCase()) {
      changes.push({
        kind: 'type_changed',
        column: src.name,
        before: dst.dataType,
        after: src.dataType,
        classification: 'requires_approval',
        detail: `Type specification changed from ${dst.dataType} to ${src.dataType}.`,
        destructive: false,
      });
    }

    if (src.nullable !== dst.nullable) {
      const tightening = dst.nullable && !src.nullable;
      changes.push({
        kind: 'nullability_changed',
        column: src.name,
        before: dst.nullable ? 'NULL' : 'NOT NULL',
        after: src.nullable ? 'NULL' : 'NOT NULL',
        classification: tightening ? 'requires_approval' : 'compatible',
        detail: tightening
          ? `Column ${src.name} tightened from NULL to NOT NULL.`
          : `Column ${src.name} relaxed from NOT NULL to NULL.`,
        destructive: false,
      });
    }

    if ((src.precision ?? null) !== (dst.precision ?? null) || (src.scale ?? null) !== (dst.scale ?? null)) {
      const narrowing =
        (src.precision ?? Infinity) < (dst.precision ?? 0) ||
        (src.scale ?? Infinity) < (dst.scale ?? 0);
      changes.push({
        kind: 'precision_scale_changed',
        column: src.name,
        before: `(${dst.precision ?? '-'},${dst.scale ?? '-'})`,
        after: `(${src.precision ?? '-'},${src.scale ?? '-'})`,
        classification: narrowing ? 'potentially_destructive' : 'compatible',
        detail: `Numeric precision/scale changed for ${src.name}.`,
        destructive: narrowing,
      });
    }

    if ((src.maxLength ?? null) !== (dst.maxLength ?? null)) {
      const shrinking =
        src.maxLength != null && dst.maxLength != null && src.maxLength < dst.maxLength;
      changes.push({
        kind: 'length_changed',
        column: src.name,
        before: String(dst.maxLength ?? 'unbounded'),
        after: String(src.maxLength ?? 'unbounded'),
        classification: shrinking ? 'potentially_destructive' : 'compatible',
        detail: `String length changed for ${src.name}.`,
        destructive: shrinking,
      });
    }

    if (Boolean(src.primaryKey) !== Boolean(dst.primaryKey)) {
      changes.push({
        kind: 'primary_key_changed',
        column: src.name,
        before: dst.primaryKey ? 'PK' : 'non-PK',
        after: src.primaryKey ? 'PK' : 'non-PK',
        classification: 'incompatible',
        detail: `Primary key membership changed on ${src.name}.`,
        destructive: true,
      });
    }
  }

  let worst: SchemaChangeClassification = 'compatible';
  for (const item of changes) {
    if (CLASSIFICATION_RANK[item.classification] > CLASSIFICATION_RANK[worst]) {
      worst = item.classification;
    }
  }

  return {
    classification: worst,
    changes,
    safeAutoApply: worst === 'compatible',
  };
}

// ---------------------------------------------------------------------------
// 11.4 & 11.5 Resource Management, Backpressure & Idempotency
// ---------------------------------------------------------------------------

export function evaluateBackpressure(params: {
  queueDepth: number;
  maxQueueDepth: number;
  memoryUsedMb: number;
  memoryLimitMb: number;
  configuredBatchSize: number;
}): {
  throttle: boolean;
  recommendedBatchSize: number;
  reason: string;
} {
  const memRatio = params.memoryLimitMb > 0 ? params.memoryUsedMb / params.memoryLimitMb : 0;
  const queueRatio = params.maxQueueDepth > 0 ? params.queueDepth / params.maxQueueDepth : 0;

  if (memRatio >= 0.85 || queueRatio >= 0.9) {
    return {
      throttle: true,
      recommendedBatchSize: Math.max(500, Math.floor(params.configuredBatchSize * 0.25)),
      reason:
        memRatio >= 0.85
          ? `Memory utilization at ${Math.round(memRatio * 100)}% exceeds 85% safety watermark; reducing batch size.`
          : `Queue depth (${params.queueDepth}/${params.maxQueueDepth}) near saturation; pausing upstream fetch.`,
    };
  }
  if (memRatio >= 0.7 || queueRatio >= 0.7) {
    return {
      throttle: true,
      recommendedBatchSize: Math.max(1000, Math.floor(params.configuredBatchSize * 0.5)),
      reason: 'Moderate backpressure detected; halving batch size to keep memory bounded.',
    };
  }
  return {
    throttle: false,
    recommendedBatchSize: params.configuredBatchSize,
    reason: 'Worker utilization healthy; running at configured batch size.',
  };
}

export function getDestinationIdempotencyRule(mode: DestinationLoadMode): {
  retrySafe: boolean;
  requiresStaging: boolean;
  strategy: string;
  keyRequirement: string;
} {
  switch (mode) {
    case 'upsert':
    case 'merge':
      return {
        retrySafe: true,
        requiresStaging: true,
        strategy: 'stage -> validate -> transactional MERGE -> verify -> commit checkpoint',
        keyRequirement: 'Requires primary or composite business key.',
      };
    case 'replace':
    case 'truncate_reload':
      return {
        retrySafe: true,
        requiresStaging: true,
        strategy: 'stage -> validate -> atomic table swap/reload -> verify -> commit checkpoint',
        keyRequirement: 'No row key required; swaps only after full staged validation.',
      };
    case 'partition_replace':
      return {
        retrySafe: true,
        requiresStaging: true,
        strategy: 'stage partition -> validate -> swap partition -> verify -> commit checkpoint',
        keyRequirement: 'Requires partition column / window identifier.',
      };
    case 'append':
    default:
      return {
        retrySafe: false,
        requiresStaging: true,
        strategy: 'stage -> deduplicate by idempotency key -> insert -> verify',
        keyRequirement: 'Retries require an idempotency key to prevent duplicate inserts.',
      };
  }
}

// ---------------------------------------------------------------------------
// 11.9 Observability Anomaly Detection
// ---------------------------------------------------------------------------

export function evaluateVolumeAnomaly(params: {
  datasetName: string;
  currentRowCount: number;
  historicalRowCounts: number[];
  dropThresholdPct?: number;
  spikeThresholdPct?: number;
  severityOnAnomaly?: 'info' | 'warning' | 'critical';
}): {
  anomalyFlag: boolean;
  baselineRowCount: number | null;
  deviationPct: number;
  severity: 'info' | 'warning' | 'critical';
  reason: string;
} {
  const valid = params.historicalRowCounts.filter((n) => Number.isFinite(n) && n >= 0);
  if (valid.length === 0) {
    return {
      anomalyFlag: false,
      baselineRowCount: null,
      deviationPct: 0,
      severity: 'info',
      reason: 'Insufficient historical runs to establish baseline.',
    };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  if (median === 0) {
    return {
      anomalyFlag: params.currentRowCount > 0,
      baselineRowCount: 0,
      deviationPct: 0,
      severity: 'info',
      reason: 'Historical baseline is 0 rows.',
    };
  }

  const deviationPct = Math.round(((params.currentRowCount - median) / median) * 1000) / 10;
  const dropThreshold = params.dropThresholdPct ?? 50;
  const spikeThreshold = params.spikeThresholdPct ?? 200;

  if (deviationPct <= -dropThreshold) {
    return {
      anomalyFlag: true,
      baselineRowCount: median,
      deviationPct,
      severity: params.severityOnAnomaly ?? 'warning',
      reason: `${params.datasetName} extracted ${params.currentRowCount.toLocaleString()} rows vs. ${median.toLocaleString()} median baseline (${deviationPct}% change). Flagged for review without auto-failing.`,
    };
  }
  if (deviationPct >= spikeThreshold) {
    return {
      anomalyFlag: true,
      baselineRowCount: median,
      deviationPct,
      severity: params.severityOnAnomaly ?? 'warning',
      reason: `${params.datasetName} extracted ${params.currentRowCount.toLocaleString()} rows vs. ${median.toLocaleString()} median baseline (+${deviationPct}% spike).`,
    };
  }

  return {
    anomalyFlag: false,
    baselineRowCount: median,
    deviationPct,
    severity: 'info',
    reason: `Row volume within normal band (${deviationPct}% vs. ${median.toLocaleString()} median).`,
  };
}

// ---------------------------------------------------------------------------
// 11.10 Plugin Compatibility Check
// ---------------------------------------------------------------------------

function parseSemver(v: string): [number, number, number] {
  const parts = v.split('.').map((p) => Number.parseInt(p, 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function validatePluginCompatibility(
  plugin: PluginDescriptorDTO,
  engineVersion = '1.2.0',
): { compatible: boolean; warnings: string[]; errors: string[] } {
  const warnings: string[] = [];
  const errors: string[] = [];

  if (!plugin.componentId.trim() || !plugin.version.trim()) {
    errors.push('Plugin must declare componentId and semantic version.');
  }
  const [reqMaj, reqMin, reqPat] = parseSemver(plugin.minEngineVersion);
  const [curMaj, curMin, curPat] = parseSemver(engineVersion);
  const engineTooOld =
    curMaj < reqMaj ||
    (curMaj === reqMaj && curMin < reqMin) ||
    (curMaj === reqMaj && curMin === reqMin && curPat < reqPat);

  if (engineTooOld) {
    errors.push(`Plugin ${plugin.componentId} requires engine >= ${plugin.minEngineVersion} (running ${engineVersion}).`);
  }
  if (plugin.deprecated) {
    warnings.push(plugin.deprecationMessage || `Plugin ${plugin.componentId}@${plugin.version} is deprecated.`);
  }
  return { compatible: errors.length === 0, warnings, errors };
}

// ---------------------------------------------------------------------------
// 11.12 Environment Promotion Preflight Guard
// ---------------------------------------------------------------------------

export function runPromotionPreflight(params: {
  fromEnvironment: string;
  toEnvironment: string;
  pipelineVersion: number;
  isPublishedImmutable: boolean;
  referencedConnectionIds: number[];
  targetConnectionMappings: Record<string, number>;
  containsInlineSecrets: boolean;
}): PromotionPreflightResult {
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (!params.isPublishedImmutable) {
    blockers.push('Only immutable published pipeline versions can be promoted.');
  }
  if (params.containsInlineSecrets) {
    blockers.push('Pipeline definition contains inline secret fields; remove secrets before promotion.');
  }
  const requiredConnectionMappings = params.referencedConnectionIds.map((id) => {
    const mapped = Boolean(params.targetConnectionMappings[String(id)]);
    if (!mapped && params.toEnvironment === 'production') {
      blockers.push(`Connection #${id} requires an explicit ${params.toEnvironment} connection mapping.`);
    } else if (!mapped) {
      warnings.push(`Connection #${id} is not yet mapped for ${params.toEnvironment}.`);
    }
    return { connectionId: id, role: 'endpoint', mapped };
  });

  if (params.fromEnvironment === params.toEnvironment) {
    blockers.push('Source and target environments must be different.');
  }

  return {
    allowed: blockers.length === 0,
    fromEnvironment: params.fromEnvironment,
    toEnvironment: params.toEnvironment,
    pipelineVersion: params.pipelineVersion,
    immutableVersionVerified: params.isPublishedImmutable,
    secretsExcluded: !params.containsInlineSecrets,
    requiredConnectionMappings,
    warnings,
    blockers,
  };
}
