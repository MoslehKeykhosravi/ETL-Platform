import type { ExtractionStrategy, LoadStrategy } from '../types/platform.ts';

export type DiffStatus = 'added' | 'removed' | 'changed' | 'unchanged';
export type DiffImpact = 'compatible' | 'warning' | 'breaking';

export interface VersionDiffEntry {
  field: string;
  label: string;
  status: DiffStatus;
  impact: DiffImpact;
  before: unknown;
  after: unknown;
}

export interface VersionDiffSummary {
  totalFields: number;
  changed: number;
  added: number;
  removed: number;
  unchanged: number;
  breaking: number;
  warning: number;
  compatible: number;
}

const FIELD_LABELS: Record<string, string> = {
  code: 'Pipeline Code',
  name: 'Pipeline Name',
  description: 'Description',
  pipelineType: 'Pipeline Type',
  environment: 'Environment',
  owner: 'Owner',
  tags: 'Tags',
  sourceConnectionId: 'Source Connection ID',
  sourceTable: 'Source Table',
  destinationConnectionId: 'Destination Connection ID',
  destinationTable: 'Destination Table',
  extractionStrategy: 'Extraction Strategy',
  watermarkColumn: 'Watermark Column',
  primaryKeyColumn: 'Primary Key Column',
  partitionColumn: 'Partition Column',
  loadStrategy: 'Load Strategy',
  overlapMinutes: 'Overlap Lookback (min)',
  batchSize: 'Batch Size',
  parallelism: 'Parallelism',
  scheduleCron: 'Schedule Cron',
  transforms: 'Transform Steps',
};

const BREAKING_FIELDS = new Set([
  'sourceTable',
  'destinationTable',
  'extractionStrategy',
  'loadStrategy',
  'primaryKeyColumn',
  'sourceConnectionId',
  'destinationConnectionId',
]);

const WARNING_FIELDS = new Set([
  'watermarkColumn',
  'partitionColumn',
  'overlapMinutes',
  'scheduleCron',
  'transforms',
  'environment',
]);

function stableStringify(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) {
    return JSON.stringify(value.map((item) => (item && typeof item === 'object' ? sortObject(item as Record<string, unknown>) : item)));
  }
  return JSON.stringify(sortObject(value as Record<string, unknown>));
}

function sortObject(obj: Record<string, unknown>): Record<string, unknown> {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    sorted[key] =
      val && typeof val === 'object' && !Array.isArray(val)
        ? sortObject(val as Record<string, unknown>)
        : val;
  }
  return sorted;
}

function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

export function classifyFieldImpact(field: string, status: DiffStatus): DiffImpact {
  if (status === 'unchanged') return 'compatible';
  if (BREAKING_FIELDS.has(field)) return 'breaking';
  if (WARNING_FIELDS.has(field)) return 'warning';
  return 'compatible';
}

export function diffPipelineVersions(
  baseDefinition: Record<string, unknown> | null | undefined,
  targetDefinition: Record<string, unknown> | null | undefined,
): VersionDiffEntry[] {
  const left = baseDefinition ?? {};
  const right = targetDefinition ?? {};
  const keys = Array.from(new Set([...Object.keys(left), ...Object.keys(right)])).sort((a, b) => {
    const aBreaking = BREAKING_FIELDS.has(a) ? 0 : WARNING_FIELDS.has(a) ? 1 : 2;
    const bBreaking = BREAKING_FIELDS.has(b) ? 0 : WARNING_FIELDS.has(b) ? 1 : 2;
    if (aBreaking !== bBreaking) return aBreaking - bBreaking;
    return a.localeCompare(b);
  });

  return keys.map((field) => {
    const before = left[field];
    const after = right[field];
    const leftEmpty = isEmptyValue(before);
    const rightEmpty = isEmptyValue(after);

    let status: DiffStatus;
    if (leftEmpty && rightEmpty) {
      status = 'unchanged';
    } else if (leftEmpty && !rightEmpty) {
      status = 'added';
    } else if (!leftEmpty && rightEmpty) {
      status = 'removed';
    } else if (stableStringify(before) === stableStringify(after)) {
      status = 'unchanged';
    } else {
      status = 'changed';
    }

    return {
      field,
      label: FIELD_LABELS[field] ?? field,
      status,
      impact: classifyFieldImpact(field, status),
      before: before ?? null,
      after: after ?? null,
    };
  });
}

export function summarizeVersionDiff(entries: VersionDiffEntry[]): VersionDiffSummary {
  const summary: VersionDiffSummary = {
    totalFields: entries.length,
    changed: 0,
    added: 0,
    removed: 0,
    unchanged: 0,
    breaking: 0,
    warning: 0,
    compatible: 0,
  };

  for (const entry of entries) {
    summary[entry.status] += 1;
    if (entry.status !== 'unchanged') {
      summary[entry.impact] += 1;
    }
  }
  return summary;
}

export type BackfillGranularity = 'single' | 'daily' | 'weekly' | 'monthly';

export interface BackfillWindowChunk {
  index: number;
  windowStart: string;
  windowEnd: string;
  partitionKey: string;
}

const MAX_BACKFILL_CHUNKS = 60;

function toUtcIso(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function formatPartitionKey(date: Date, granularity: BackfillGranularity): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  if (granularity === 'monthly') return `${y}${m}`;
  return `${y}${m}${d}`;
}

export function buildBackfillWindows(params: {
  windowStart: string;
  windowEnd: string;
  granularity: BackfillGranularity;
}): { valid: boolean; error?: string; chunks: BackfillWindowChunk[] } {
  const start = new Date(params.windowStart);
  const end = new Date(params.windowEnd);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { valid: false, error: 'Enter valid ISO start and end dates.', chunks: [] };
  }
  if (start.getTime() >= end.getTime()) {
    return { valid: false, error: 'Window start must be strictly earlier than window end.', chunks: [] };
  }

  if (params.granularity === 'single') {
    return {
      valid: true,
      chunks: [
        {
          index: 1,
          windowStart: toUtcIso(start),
          windowEnd: toUtcIso(end),
          partitionKey: formatPartitionKey(start, 'monthly'),
        },
      ],
    };
  }

  const chunks: BackfillWindowChunk[] = [];
  let cursor = new Date(start.getTime());
  while (cursor.getTime() < end.getTime()) {
    if (chunks.length >= MAX_BACKFILL_CHUNKS) {
      return {
        valid: false,
        error: `Selected range exceeds the ${MAX_BACKFILL_CHUNKS}-window limit. Choose a coarser granularity (weekly or monthly) or narrow the date range.`,
        chunks: [],
      };
    }

    const next = new Date(cursor.getTime());
    if (params.granularity === 'daily') {
      next.setUTCDate(next.getUTCDate() + 1);
    } else if (params.granularity === 'weekly') {
      next.setUTCDate(next.getUTCDate() + 7);
    } else {
      next.setUTCMonth(next.getUTCMonth() + 1);
      next.setUTCDate(1);
      if (next.getTime() <= cursor.getTime()) {
        next.setUTCMonth(next.getUTCMonth() + 1);
      }
    }

    const boundedEnd = next.getTime() > end.getTime() ? end : next;
    chunks.push({
      index: chunks.length + 1,
      windowStart: toUtcIso(cursor),
      windowEnd: toUtcIso(boundedEnd),
      partitionKey: formatPartitionKey(cursor, params.granularity),
    });
    cursor = boundedEnd;
  }

  return { valid: true, chunks };
}

export interface PipelineTemplate {
  id: string;
  name: string;
  category: 'Incremental' | 'Warehouse Fact' | 'Master Data' | 'Compliance / CDC' | 'Lakehouse';
  summary: string;
  extractionStrategy: ExtractionStrategy;
  loadStrategy: LoadStrategy;
  pipelineType:
    | 'full'
    | 'incremental'
    | 'cdc'
    | 'snapshot'
    | 'file'
    | 'api'
    | 'transformation'
    | 'validation'
    | 'replication';
  watermarkColumn: string;
  primaryKeyColumn: string;
  batchSize: number;
  parallelism: number;
  scheduleCron: string;
  tags: string[];
  sourceHint: string;
  destinationHint: string;
  operationalNote: string;
}

export const PIPELINE_TEMPLATES: PipelineTemplate[] = [
  {
    id: 'erp-composite-watermark',
    name: 'ERP Composite Watermark Sync',
    category: 'Incremental',
    summary: 'Timestamp + primary key tie-breaker load ideal for SQL Server ERP tables with burst writes.',
    extractionStrategy: 'composite_watermark',
    loadStrategy: 'upsert',
    pipelineType: 'incremental',
    watermarkColumn: 'ModifiedAt',
    primaryKeyColumn: 'RecordID',
    batchSize: 50000,
    parallelism: 4,
    scheduleCron: '0 */2 * * *',
    tags: ['erp', 'incremental', 'tier-1'],
    sourceHint: 'ERP_PROD.dbo.SalesOrders',
    destinationHint: 'analytics_dw.dim_sales_orders',
    operationalNote: 'Uses 15m lookback overlap; pair with periodic reload if hard deletes occur.',
  },
  {
    id: 'fact-monthly-partition',
    name: 'Monthly Fact Partition Replace',
    category: 'Warehouse Fact',
    summary: 'Half-open time-window extraction with atomic ClickHouse REPLACE PARTITION swaps.',
    extractionStrategy: 'time_window',
    loadStrategy: 'partition_replace',
    pipelineType: 'incremental',
    watermarkColumn: 'PostingDate',
    primaryKeyColumn: 'OrderLineID',
    batchSize: 100000,
    parallelism: 6,
    scheduleCron: '15 2 * * *',
    tags: ['fact', 'partition-swap', 'finance'],
    sourceHint: 'ERP_PROD.dbo.FactBatchSales',
    destinationHint: 'analytics_dw.fact_batch_sales',
    operationalNote: 'Zero-downtime partition replacement; ideal for historical backfills.',
  },
  {
    id: 'scd2-master-history',
    name: 'SCD Type 2 Master History',
    category: 'Master Data',
    summary: 'Append-only versioned history tracking valid_from/valid_to changes for regulatory master data.',
    extractionStrategy: 'snapshot',
    loadStrategy: 'scd2',
    pipelineType: 'snapshot',
    watermarkColumn: '',
    primaryKeyColumn: 'EntityID',
    batchSize: 75000,
    parallelism: 4,
    scheduleCron: '0 4 * * *',
    tags: ['scd2', 'master-data', 'gxp'],
    sourceHint: 'ERP_PROD.dbo.ProductMaster',
    destinationHint: 'analytics_dw.dim_product_hist',
    operationalNote: 'Stores full immutable audit lineage in ClickHouse without synchronous row updates.',
  },
  {
    id: 'cdc-delete-aware',
    name: 'CDC Near-Real-Time Replication',
    category: 'Compliance / CDC',
    summary: 'LSN-ordered change-tracking stream capturing inserts, updates, and hard deletes.',
    extractionStrategy: 'cdc',
    loadStrategy: 'merge',
    pipelineType: 'cdc',
    watermarkColumn: '__$start_lsn',
    primaryKeyColumn: 'sample_uuid',
    batchSize: 25000,
    parallelism: 2,
    scheduleCron: '*/15 * * * *',
    tags: ['cdc', 'deletes', 'compliance'],
    sourceHint: 'clinical_ops.public.lab_samples',
    destinationHint: 'analytics_dw.fact_lab_samples',
    operationalNote: 'Requires source database CDC capture tables and adequate log retention.',
  },
  {
    id: 'full-reference-swap',
    name: 'Reference Lookup Full Swap',
    category: 'Master Data',
    summary: 'Atomic staging table reload using ClickHouse EXCHANGE TABLES for small dimension lookups.',
    extractionStrategy: 'full',
    loadStrategy: 'truncate_reload',
    pipelineType: 'full',
    watermarkColumn: '',
    primaryKeyColumn: 'Code',
    batchSize: 25000,
    parallelism: 1,
    scheduleCron: '30 1 * * *',
    tags: ['reference', 'atomic-swap'],
    sourceHint: 'ERP_PROD.dbo.CountryLookup',
    destinationHint: 'analytics_dw.ref_country',
    operationalNote: 'Readers never observe an empty table during reload.',
  },
  {
    id: 'key-range-backfill',
    name: 'High-Volume Key-Range Load',
    category: 'Lakehouse',
    summary: 'Chunked numeric primary-key range extraction for multi-million-row initial migrations.',
    extractionStrategy: 'key_range',
    loadStrategy: 'append',
    pipelineType: 'incremental',
    watermarkColumn: '',
    primaryKeyColumn: 'TransactionID',
    batchSize: 150000,
    parallelism: 8,
    scheduleCron: '',
    tags: ['migration', 'high-volume'],
    sourceHint: 'ARCHIVE_DB.dbo.LedgerEntries',
    destinationHint: 'analytics_dw.fact_ledger_archive',
    operationalNote: 'Best for dense monotonically increasing integer keys.',
  },
];

export function formatDiffValue(value: unknown): string {
  if (value === undefined || value === null || value === '') return '—';
  if (Array.isArray(value)) return value.length === 0 ? '[]' : value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
