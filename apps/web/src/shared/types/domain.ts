import type { ServiceHealthItem } from './api';

export interface SessionUserDto {
  id: number;
  uid: string;
  email: string;
  role: string;
  memberTenantIds: number[];
}

export interface DashboardSummaryDto {
  totalTenants: number;
  activePipelines: number;
  totalPipelines: number;
  healthyConnections: number;
  totalConnections: number;
  executions24h: number;
  succeeded24h: number;
  failed24h: number;
  rowsLoaded24h: number;
  qualityRulesEnabled: number;
  openSchemaChanges: number;
  avgFreshnessMinutes: number | null;
  infrastructure: ServiceHealthItem[];
}

export interface TenantDto {
  id: number;
  code: string;
  name: string;
  industry: string;
  status: 'active' | 'inactive' | 'suspended';
  timezone: string;
  language: 'en' | 'fa';
  storageQuotaGb: number;
  maxConcurrentPipelines: number;
  retentionDays: number;
  environment: string;
  createdAt: string;
}

export interface UserDto {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface ConnectionDto {
  id: number;
  tenantId: number;
  code: string;
  name: string;
  type: string;
  role: string;
  host: string;
  port: number;
  databaseName: string;
  defaultSchema: string;
  authType: string;
  username: string;
  sslEnabled: boolean;
  environment: string;
  owner: string;
  status: string;
  lastTestedAt: string | null;
  latencyMs: number | null;
  createdAt: string;
}

export interface PipelineDto {
  id: number;
  tenantId: number;
  code: string;
  name: string;
  description: string;
  pipelineType: string;
  environment: string;
  status: string;
  sourceTable: string;
  destinationTable: string;
  extractionStrategy: string;
  watermarkColumn: string | null;
  primaryKeyColumn: string | null;
  loadStrategy: string;
  batchSize: number;
  parallelism: number;
  scheduleCron: string | null;
  currentVersion: number;
  lastExecutionStatus: string | null;
  lastExecutedAt: string | null;
  updatedAt: string;
}

export interface PipelineVersionDto {
  id: number;
  pipelineId: number;
  tenantId: number;
  versionNumber: number;
  lifecycleState: string;
  changeSummary: string;
  publishedBy: string | null;
  publishedAt: string | null;
  createdAt: string;
}

export interface ExecutionDto {
  id: number;
  executionCode: string;
  tenantId: number;
  pipelineId: number;
  triggerType: string;
  triggerUser: string;
  status: string;
  currentStage: string;
  rowsExtracted: number;
  rowsLoaded: number;
  rowsRejected: number;
  durationMs: number | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface WorkerDto {
  workerId: string;
  hostname: string;
  version: string;
  queue: string;
  activeJobs: number;
  cpuPercent: number;
  memoryMb: number;
  capabilities: string[];
  lastHeartbeatAt: string;
}

export interface QualityRuleDto {
  id: number;
  tenantId: number;
  pipelineId: number | null;
  name: string;
  dimension: string;
  ruleType: string;
  targetTable: string;
  targetColumn: string | null;
  expression: string;
  failureAction: string;
  enabled: boolean;
  lastStatus: string;
  createdAt: string;
}

export interface MetadataAssetDto {
  id: number;
  tenantId: number;
  connectionId: number;
  databaseName: string;
  schemaName: string;
  tableName: string;
  assetType: string;
  rowCountEstimate: number;
  sensitivity: string;
  owner: string;
  domain: string;
  qualityStatus: string;
  lastSyncedAt: string;
}

export interface SchemaChangeDto {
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
  severity: string;
  resolutionStatus: 'open' | 'approved' | 'blocked';
  detectedAt: string;
}

export interface LogEntryDto {
  id: number;
  timestamp: string;
  tenantId: number | null;
  serviceName: string;
  moduleName: string;
  logLevel: string;
  eventCode: string;
  message: string;
}

export interface AuditLogDto {
  id: number;
  timestamp: string;
  tenantId: number | null;
  actorEmail: string;
  action: string;
  resourceType: string;
  resourceId: string;
  summary: string;
}

export interface SettingDto {
  id: number;
  settingKey: string;
  category: string;
  valueJson: Record<string, unknown>;
  updatedBy: string;
  updatedAt: string;
}
