export type IncrementalStrategy =
  | 'full'
  | 'watermark'
  | 'composite_watermark'
  | 'keyset_pagination'
  | 'date_range'
  | 'historical_reload'
  | 'snapshot'
  | 'custom_sql';

export type DestinationLoadMode =
  | 'append'
  | 'replace'
  | 'truncate_reload'
  | 'upsert'
  | 'merge'
  | 'partition_replace';

export type SchemaChangeClassification =
  | 'compatible'
  | 'requires_mapping'
  | 'requires_approval'
  | 'potentially_destructive'
  | 'incompatible';

export type SchemaLayer = 'source' | 'intermediate' | 'transform' | 'destination';

export interface SchemaColumnSpec {
  name: string;
  dataType: string;
  nullable: boolean;
  precision?: number | null;
  scale?: number | null;
  maxLength?: number | null;
  primaryKey?: boolean;
}

export interface SchemaChangeItem {
  kind:
    | 'added'
    | 'removed'
    | 'renamed_candidate'
    | 'type_changed'
    | 'nullability_changed'
    | 'precision_scale_changed'
    | 'length_changed'
    | 'primary_key_changed';
  column: string;
  previousColumn?: string;
  before?: string;
  after?: string;
  classification: SchemaChangeClassification;
  detail: string;
  destructive: boolean;
}

export interface SchemaEvolutionDTO {
  id: number;
  tenantId: number;
  connectionId: number | null;
  datasetName: string;
  layer: SchemaLayer;
  schemaVersion: number;
  columns: SchemaColumnSpec[];
  diffSummary: SchemaChangeItem[];
  mappings: Record<string, string>;
  classification: SchemaChangeClassification;
  status: 'pending_review' | 'approved' | 'rejected' | 'applied';
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
}

export interface ExtractionCheckpointDTO {
  id: number;
  tenantId: number;
  pipelineId: number;
  pipelineVersion: number;
  executionId: number | null;
  nodeId: string;
  batchId: string;
  strategy: IncrementalStrategy;
  inputRef: string;
  outputRef: string;
  watermarkBefore: string | null;
  watermarkCurrent: string | null;
  watermarkCommitted: boolean;
  keysetCursor: string | null;
  overlapMinutes: number;
  rowsProcessed: number;
  rowsDeduplicated: number;
  idempotencyKey: string;
  status: 'pending' | 'staged' | 'verified' | 'committed' | 'failed';
  checkpointAt: string;
}

export interface TenantResourceQuotaDTO {
  id: number;
  tenantId: number;
  tenantName?: string;
  maxConcurrentPipelines: number;
  maxConcurrentNodes: number;
  workerCount: number;
  memoryLimitMb: number;
  cpuLimitCores: number;
  tempDiskLimitGb: number;
  maxBatchSize: number;
  maxRetries: number;
  executionTimeoutSeconds: number;
  backpressureQueueMax: number;
  updatedBy: string;
  updatedAt: string;
}

export interface ObservabilityMetricDTO {
  id: number;
  tenantId: number;
  pipelineId: number | null;
  executionId: number | null;
  datasetName: string;
  rowCount: number;
  baselineRowCount: number | null;
  nullPct: number;
  duplicatePct: number;
  rejectionRatePct: number;
  freshnessMinutes: number;
  durationMs: number;
  throughputRowsPerSec: number;
  schemaChangeCount: number;
  minValue: string | null;
  maxValue: string | null;
  anomalyFlag: boolean;
  severity: 'info' | 'warning' | 'critical';
  anomalyReason: string;
  recordedAt: string;
}

export interface BenchmarkRunDTO {
  id: number;
  tenantId: number;
  suiteName: string;
  engineLabel: string;
  driver: string;
  batchSize: number;
  concurrency: number;
  compression: string;
  rowsCount: number;
  extractMs: number;
  transformMs: number;
  loadMs: number;
  totalMs: number;
  rowsPerSec: number;
  mbPerSec: number;
  peakMemoryMb: number;
  cpuPct: number;
  fileSizeKb: number;
  rejectedRows: number;
  notes: string;
  createdBy: string;
  createdAt: string;
}

export interface LineageRecordDTO {
  id: number;
  tenantId: number;
  pipelineId: number;
  pipelineName?: string;
  pipelineVersion: number;
  executionId: number | null;
  sourceConnectionName: string;
  sourceDatabase: string;
  sourceTable: string;
  extractionConfig: Record<string, unknown>;
  transformNodes: string[];
  intermediateDatasets: string[];
  destinationConnectionName: string;
  destinationTable: string;
  qualityStatus: string;
  rowLineagePrefix: string;
  recordedAt: string;
}

export interface PluginDescriptorDTO {
  componentId: string;
  version: string;
  category: 'sources' | 'transformations' | 'data_quality' | 'destinations' | 'utilities';
  displayName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  configSchema: Record<string, unknown>;
  dependencies: string[];
  executionModes: string[];
  resourceHints: Record<string, unknown>;
  minEngineVersion: string;
  deprecated: boolean;
  deprecationMessage: string;
  sourceType: 'builtin' | 'example_plugin' | 'custom';
}

export interface PromotionPreflightResult {
  allowed: boolean;
  fromEnvironment: string;
  toEnvironment: string;
  pipelineVersion: number;
  immutableVersionVerified: boolean;
  secretsExcluded: boolean;
  requiredConnectionMappings: Array<{ connectionId: number; role: string; mapped: boolean }>;
  warnings: string[];
  blockers: string[];
}
