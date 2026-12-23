import { DEFAULT_ROLES, type PermissionAction } from './permissions.ts';
export type { PermissionAction } from './permissions.ts';
import type { ExtractionStrategy, LoadStrategy, UserRole } from '../../shared/types/platform';

export interface StrategyDocumentation {
  strategy: ExtractionStrategy;
  label: string;
  requiresWatermark: boolean;
  detectsDeletes: boolean;
  recoveryBehavior: string;
  limitation: string;
}

export const EXTRACTION_STRATEGIES: Record<ExtractionStrategy, StrategyDocumentation> = {
  full: {
    strategy: 'full',
    label: 'Full Extraction',
    requiresWatermark: false,
    detectsDeletes: true,
    recoveryBehavior: 'Safe atomic swap via Parquet landing & staging replacement.',
    limitation: 'High source load on large tables; schedule off-peak.',
  },
  watermark: {
    strategy: 'watermark',
    label: 'Watermark Incremental',
    requiresWatermark: true,
    detectsDeletes: false,
    recoveryBehavior: 'Re-reads overlapping lookback window; commits watermark only after load reconciliation.',
    limitation: 'Does not detect hard deletes in the source table.',
  },
  composite_watermark: {
    strategy: 'composite_watermark',
    label: 'Composite Watermark',
    requiresWatermark: true,
    detectsDeletes: false,
    recoveryBehavior: 'Uses (updated_at, primary_key) tie-breaker to prevent skipped rows on identical timestamps.',
    limitation: 'Requires stable primary key and monotonic update timestamp; misses hard deletes.',
  },
  key_range: {
    strategy: 'key_range',
    label: 'Primary-Key Range',
    requiresWatermark: false,
    detectsDeletes: false,
    recoveryBehavior: 'Resumes from the last committed key-range checkpoint chunk.',
    limitation: 'Sparse or non-numeric keys can cause uneven partition skew.',
  },
  time_window: {
    strategy: 'time_window',
    label: 'Time-Window Reload',
    requiresWatermark: true,
    detectsDeletes: true,
    recoveryBehavior: 'Replaces target partition/window atomically after staging validation.',
    limitation: 'Changes outside the active window require an explicit historical backfill.',
  },
  cdc: {
    strategy: 'cdc',
    label: 'Change Data Capture (CDC)',
    requiresWatermark: false,
    detectsDeletes: true,
    recoveryBehavior: 'Replays from last committed LSN/offset checkpoint idempotently.',
    limitation: 'Requires source database CDC/log retention to be enabled.',
  },
  snapshot: {
    strategy: 'snapshot',
    label: 'Snapshot Comparison',
    requiresWatermark: false,
    detectsDeletes: true,
    recoveryBehavior: 'Compares latest Parquet snapshot hash against prior snapshot manifest.',
    limitation: 'Higher landing storage footprint per execution.',
  },
};

export function defaultStrategiesForPipelineType(pipelineType: string): {
  extractionStrategy: ExtractionStrategy;
  loadStrategy: LoadStrategy;
} {
  switch (pipelineType) {
    case 'cdc':
      return { extractionStrategy: 'cdc', loadStrategy: 'upsert' };
    case 'snapshot':
      return { extractionStrategy: 'snapshot', loadStrategy: 'replace' };
    case 'full':
    case 'file':
    case 'api':
    case 'transformation':
    case 'validation':
      return { extractionStrategy: 'full', loadStrategy: 'replace' };
    case 'replication':
      return { extractionStrategy: 'full', loadStrategy: 'upsert' };
    case 'incremental':
    default:
      return { extractionStrategy: 'watermark', loadStrategy: 'upsert' };
  }
}

export function validateStrategyConfiguration(params: {
  extractionStrategy: ExtractionStrategy;
  watermarkColumn?: string | null;
  primaryKeyColumn?: string | null;
  loadStrategy: LoadStrategy;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const doc = EXTRACTION_STRATEGIES[params.extractionStrategy];

  if (doc.requiresWatermark && !params.watermarkColumn?.trim()) {
    errors.push(`${doc.label} requires a watermark column.`);
  }
  if (params.extractionStrategy === 'composite_watermark' && !params.primaryKeyColumn?.trim()) {
    errors.push('Composite watermark requires both a watermark column and a primary key column.');
  }
  if (
    (params.loadStrategy === 'upsert' || params.loadStrategy === 'merge' || params.loadStrategy === 'scd2') &&
    !params.primaryKeyColumn?.trim()
  ) {
    errors.push(`Load strategy "${params.loadStrategy}" requires a primary key column.`);
  }

  return { valid: errors.length === 0, errors };
}

export type SchemaChangeType =
  | 'column_added'
  | 'column_removed'
  | 'type_changed'
  | 'nullability_changed'
  | 'pk_changed'
  | 'table_added'
  | 'table_removed';

export function classifySchemaChangeSeverity(
  changeType: SchemaChangeType,
  isNullable = true,
): 'compatible' | 'warning' | 'breaking' {
  switch (changeType) {
    case 'table_added':
      return 'compatible';
    case 'column_added':
      return isNullable ? 'compatible' : 'warning';
    case 'nullability_changed':
      return isNullable ? 'compatible' : 'warning';
    case 'type_changed':
      return 'warning';
    case 'column_removed':
    case 'pk_changed':
    case 'table_removed':
      return 'breaking';
  }
}

export function canCommitWatermark(params: {
  executionStatus: string;
  reconciled: boolean;
  previousWatermark: string | null;
  nextWatermark: string | null;
}): { allowed: boolean; reason: string } {
  if (params.executionStatus !== 'succeeded') {
    return { allowed: false, reason: 'Watermark can only advance after execution succeeds.' };
  }
  if (!params.reconciled) {
    return { allowed: false, reason: 'Source/destination row reconciliation must pass before committing.' };
  }
  if (!params.nextWatermark) {
    return { allowed: false, reason: 'Next watermark value is empty.' };
  }
  if (params.previousWatermark && params.nextWatermark < params.previousWatermark) {
    return { allowed: false, reason: 'Refusing backward watermark regression.' };
  }
  return { allowed: true, reason: 'Safe to commit watermark.' };
}

/** Default policy for offline domain checks. Live requests use middleware/access. */
export function hasPermission(role: UserRole, action: PermissionAction): boolean {
  const definition = DEFAULT_ROLES.find(r => r.id === role);
  return !!definition && (action === 'workspace:read' || definition.permissions.includes(action));
}
