export type UserRole =
  | 'platform_admin'
  | 'tenant_admin'
  | 'data_engineer'
  | 'operator'
  | 'data_analyst'
  | 'data_steward'
  | 'auditor';

export type Locale = 'en' | 'fa';
export type ThemeMode = 'light' | 'dark';

export interface TenantDTO {
  id: number;
  code: string;
  name: string;
  industry: string;
  status: 'active' | 'inactive' | 'suspended';
  timezone: string;
  language: string;
  storageQuotaGb: number;
  maxConcurrentPipelines: number;
  retentionDays: number;
  environment: string;
  connectionCount?: number;
  pipelineCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserDTO {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
}

export type ConnectionType =
  | 'sqlserver'
  | 'postgresql'
  | 'mysql'
  | 'oracle'
  | 'mariadb'
  | 'clickhouse'
  | 'duckdb'
  | 'rest_api'
  | 's3'
  | 'parquet'
  | 'csv'
  | 'json'
  | 'excel';

export interface ConnectionDTO {
  id: number;
  tenantId: number;
  tenantName?: string;
  code: string;
  name: string;
  type: ConnectionType;
  role: 'source' | 'destination' | 'both';
  host: string;
  port: number;
  databaseName: string;
  defaultSchema: string;
  description?: string;
  extraParams?: Record<string, string>;
  authType: string;
  username: string;
  hasSecret: boolean;
  secretRefKey: string | null;
  sslEnabled: boolean;
  timeoutSeconds: number;
  poolSize: number;
  environment: string;
  owner: string;
  updatedBy?: string | null;
  dependentPipelineCount?: number;
  status: 'healthy' | 'warning' | 'error' | 'untested' | 'disabled';
  lastTestedAt: string | null;
  lastTestMessage: string | null;
  latencyMs: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface MetadataColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  primaryKey: boolean;
}

export interface MetadataAssetDTO {
  id: number;
  tenantId: number;
  connectionId: number;
  connectionName?: string;
  databaseName: string;
  schemaName: string;
  tableName: string;
  assetType: 'table' | 'view' | 'materialized_view';
  columnsJson: MetadataColumn[];
  rowCountEstimate: number;
  sizeMb: number;
  sensitivity: 'public' | 'internal' | 'confidential' | 'pii' | 'restricted';
  owner: string;
  domain: string;
  qualityStatus: string;
  lastSyncedAt: string;
}

export interface SchemaChangeDTO {
  id: number;
  tenantId: number;
  connectionId: number;
  databaseName: string;
  schemaName: string;
  tableName: string;
  columnName: string | null;
  changeType: string;
  previousDefinition: string | null;
  newDefinition: string | null;
  severity: 'compatible' | 'warning' | 'breaking';
  resolutionStatus: 'open' | 'approved' | 'blocked';
  detectedAt: string;
}

export type ExtractionStrategy =
  | 'full'
  | 'watermark'
  | 'composite_watermark'
  | 'key_range'
  | 'time_window'
  | 'cdc'
  | 'snapshot';

export type LoadStrategy =
  | 'append'
  | 'truncate_reload'
  | 'replace'
  | 'upsert'
  | 'merge'
  | 'partition_replace'
  | 'time_window_replace'
  | 'scd1'
  | 'scd2';

export interface PipelineDTO {
  id: number;
  tenantId: number;
  tenantName?: string;
  code: string;
  name: string;
  description: string;
  pipelineType: string;
  environment: string;
  owner: string;
  tags: string[];
  status: 'draft' | 'validated' | 'published' | 'scheduled' | 'paused' | 'archived';
  sourceConnectionId: number | null;
  sourceConnectionName?: string;
  sourceTable: string;
  destinationConnectionId: number | null;
  destinationConnectionName?: string;
  destinationTable: string;
  extractionStrategy: ExtractionStrategy;
  watermarkColumn: string | null;
  primaryKeyColumn: string | null;
  loadStrategy: LoadStrategy;
  batchSize: number;
  parallelism: number;
  scheduleCron: string | null;
  currentVersion: number;
  lastExecutionStatus: string | null;
  lastExecutedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PipelineVersionDTO {
  id: number;
  pipelineId: number;
  tenantId: number;
  versionNumber: number;
  lifecycleState: 'draft' | 'published' | 'archived';
  changeSummary: string;
  definitionJson: Record<string, unknown>;
  publishedBy: string | null;
  publishedAt: string | null;
  createdAt: string;
}

export interface ExecutionDTO {
  id: number;
  executionCode: string;
  tenantId: number;
  tenantName?: string;
  pipelineId: number;
  pipelineCode?: string;
  pipelineName?: string;
  pipelineVersionId: number | null;
  triggerType: string;
  triggerUser: string;
  workerId: string | null;
  status:
    | 'queued'
    | 'pending'
    | 'running'
    | 'retrying'
    | 'succeeded'
    | 'failed'
    | 'cancelled'
    | 'timed_out'
    | 'skipped'
    | 'partially_succeeded';
  currentStage: string;
  retryNumber: number;
  rowsExtracted: number;
  rowsLoaded: number;
  rowsRejected: number;
  watermarkBefore: string | null;
  watermarkAfter: string | null;
  durationMs: number | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface QualityRuleDTO {
  id: number;
  tenantId: number;
  pipelineId: number | null;
  pipelineCode?: string;
  name: string;
  dimension: string;
  ruleType: string;
  targetTable: string;
  targetColumn: string | null;
  expression: string;
  failureAction: string;
  enabled: boolean;
  lastStatus: string;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface LogEntryDTO {
  id: number;
  timestamp: string;
  tenantId: number | null;
  pipelineId?: number | null;
  executionId?: number | null;
  serviceName?: string;
  moduleName?: string;
  workerId?: string | null;
  logLevel: 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
  eventCode: string;
  message: string;
  batchNumber?: number | null;
  rowsProcessed?: number | null;
  durationMs?: number | null;
  correlationId?: string | null;
  metadata: Record<string, unknown>;
}

export interface AuditLogDTO {
  id: number;
  timestamp: string;
  tenantId: number | null;
  actorEmail: string;
  action: string;
  resourceType: string;
  resourceId: string;
  summary: string;
  metadata: Record<string, unknown>;
}

export interface ServiceHealthItem {
  id: string;
  name: string;
  plane: 'Control Plane' | 'Data Plane' | 'Orchestration' | 'Storage';
  status: 'connected' | 'not_configured' | 'unreachable' | 'degraded';
  detail: string;
  configuredVia: string;
}

export interface DashboardSummaryDTO {
  mode: 'live' | 'preview';
  kpis: {
    totalTenants: number;
    activeTenants: number;
    totalConnections: number;
    healthyConnections: number;
    totalPipelines: number;
    activePipelines: number;
    runningExecutions: number;
    succeededExecutions: number;
    failedExecutions: number;
    queuedExecutions: number;
    recordsExtracted: number;
    recordsLoaded: number;
    recordsRejected: number;
    avgDurationMs: number;
    avgFreshnessMinutes: number;
  };
  infrastructure: ServiceHealthItem[];
  recentExecutions: ExecutionDTO[];
  recentSchemaChanges: SchemaChangeDTO[];
  recentAudit: AuditLogDTO[];
}
