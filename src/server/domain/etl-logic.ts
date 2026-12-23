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

export type PermissionAction =
  | 'workspace:read'
  | 'tenant:manage'
  | 'user:manage'
  | 'connection:write'
  | 'connection:test'
  | 'pipeline:write'
  | 'pipeline:publish'
  | 'execution:trigger'
  | 'execution:cancel'
  | 'quality:write'
  | 'audit:read'
  | 'settings:manage';

const ROLE_PERMISSIONS: Record<UserRole, PermissionAction[]> = {
  platform_admin: [
    'workspace:read',
    'tenant:manage',
    'user:manage',
    'connection:write',
    'connection:test',
    'pipeline:write',
    'pipeline:publish',
    'execution:trigger',
    'execution:cancel',
    'quality:write',
    'audit:read',
    'settings:manage',
  ],
  tenant_admin: [
    'workspace:read',
    'user:manage',
    'connection:write',
    'connection:test',
    'pipeline:write',
    'pipeline:publish',
    'execution:trigger',
    'execution:cancel',
    'quality:write',
    'audit:read',
  ],
  data_engineer: [
    'workspace:read',
    'connection:write',
    'connection:test',
    'pipeline:write',
    'pipeline:publish',
    'execution:trigger',
    'execution:cancel',
    'quality:write',
  ],
  operator: ['workspace:read', 'connection:test', 'execution:trigger', 'execution:cancel'],
  data_analyst: ['workspace:read'],
  data_steward: ['workspace:read', 'quality:write', 'audit:read'],
  auditor: ['workspace:read', 'audit:read'],
};

export function hasPermission(role: UserRole, action: PermissionAction): boolean {
  return ROLE_PERMISSIONS[role]?.includes(action) ?? false;
}
