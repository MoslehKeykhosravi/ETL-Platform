import type {
  ComponentCategory,
  EtlComponentDefinition,
  NodeConfigStatus,
} from '../../server/domain/component-registry.ts';
import type {
  GraphValidationResult,
  PipelineEdgeDef,
  PipelineGraphDef,
  PipelineNodeDef,
} from '../../server/domain/dag-engine.ts';
import type {
  ErrorClassification,
  QuarantineStatus,
  RejectionPolicy,
  RowValidationError,
} from '../../server/domain/quarantine-logic.ts';
import type { ScheduleMode } from '../../server/domain/schedule-logic.ts';

export type {
  ComponentCategory,
  EtlComponentDefinition,
  NodeConfigStatus,
  GraphValidationResult,
  PipelineEdgeDef,
  PipelineGraphDef,
  PipelineNodeDef,
  ErrorClassification,
  QuarantineStatus,
  RejectionPolicy,
  RowValidationError,
  ScheduleMode,
};

export interface RuntimePackageStatusDTO {
  id: string;
  displayName: string;
  group: 'sql_driver' | 'transformation_engine' | 'duckdb_runtime';
  description: string;
  pypiPackage: string;
  relatedPackages: string[];
  installedVersion: string | null;
  latestVersion: string | null;
  installationStatus: 'installed' | 'not_installed' | 'unavailable';
  compatibilityStatus: 'compatible' | 'upgrade_available' | 'attention';
  updateAvailable: boolean;
  releaseDate: string | null;
  releaseSummary: string | null;
  availableVersions: string[];
  officialPackageUrl: string;
  documentationUrl: string;
  compatibilityNote: string;
  supportsRollback: boolean;
  lastCheckedAt: string | null;
  lastCheckError: string | null;
}

export interface RuntimeUpdateHistoryDTO {
  id: number;
  componentId: string;
  packageName: string;
  action: 'check' | 'stage_upgrade' | 'approve_upgrade' | 'rollback' | 'failed';
  fromVersion: string | null;
  toVersion: string | null;
  status: 'succeeded' | 'pending_approval' | 'failed' | 'rolled_back';
  message: string;
  actorEmail: string;
  createdAt: string;
}

export interface RuntimeNotificationDTO {
  id: number;
  componentId: string;
  packageName: string;
  displayName?: string;
  installedVersion: string | null;
  latestVersion: string;
  releaseDate: string | null;
  releaseNotes: string;
  isSecurityUpdate: boolean;
  status: 'unread' | 'reviewed' | 'approved' | 'dismissed';
  createdAt: string;
}

export interface QuarantinedRecordCorrectionDTO {
  id: number;
  quarantinedRecordId: number;
  correctedPayload: Record<string, unknown>;
  changedFields: Array<{ field: string; before: unknown; after: unknown }>;
  note: string;
  actorEmail: string;
  createdAt: string;
}

export interface RecordReprocessingHistoryDTO {
  id: number;
  quarantinedRecordId: number;
  strategy: 'insert' | 'upsert_merge' | 'blocked';
  idempotencyKey: string;
  status: 'succeeded' | 'failed';
  rowsAffected: number;
  message: string;
  actorEmail: string;
  processedAt: string;
}

export interface QuarantinedRecordDTO {
  id: number;
  tenantId: number;
  tenantName?: string;
  pipelineId: number;
  pipelineCode?: string;
  pipelineName?: string;
  pipelineVersion: number;
  executionId: number | null;
  executionCode?: string;
  sourceComponentId: string;
  sourceConnectionId: number | null;
  sourceTable: string;
  destinationTable: string;
  businessKey: string;
  originalPayload: Record<string, unknown>;
  correctedPayload: Record<string, unknown> | null;
  originalDataTypes: Record<string, string>;
  expectedDataTypes: Record<string, string>;
  errors: RowValidationError[];
  errorCode: string;
  errorMessage: string;
  failedRule: string;
  status: QuarantineStatus;
  detectedAt: string;
  updatedAt: string;
  corrections: QuarantinedRecordCorrectionDTO[];
  reprocessingHistory: RecordReprocessingHistoryDTO[];
}

export interface NodeExecutionDTO {
  id: number;
  executionId: number;
  nodeId: string;
  componentId: string;
  nodeLabel: string;
  category: ComponentCategory;
  status: NodeConfigStatus;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  inputRows: number;
  outputRows: number;
  rejectedRows: number;
  throughputRowsPerSec: number | null;
  memoryMb: number | null;
  cpuPercent: number | null;
  retryAttempt: number;
  warningMessage: string | null;
  errorMessage: string | null;
}

export interface PipelineScheduleDTO {
  id: number;
  tenantId: number;
  pipelineId: number;
  pipelineCode?: string;
  pipelineName?: string;
  mode: ScheduleMode;
  enabled: boolean;
  cronExpression: string | null;
  intervalMinutes: number | null;
  runAtTime: string | null;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  oneTimeAt: string | null;
  timezone: string;
  startDate: string | null;
  endDate: string | null;
  retryCount: number;
  retryDelaySeconds: number;
  maxConcurrentRuns: number;
  timeoutSeconds: number;
  catchup: boolean;
  backfillEnabled: boolean;
  airflowDagId: string | null;
  lastSyncedAt: string | null;
  lastRunAt?: string | null;
  lastRunStatus?: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface ExecutionSummaryReportDTO {
  sourceRowsExtracted: number;
  rowsValidatedOk: number;
  rowsRejected: number;
  rowsTransformed: number;
  rowsLoadedStaging: number;
  rowsLoadedDestination: number;
  rowsQuarantined: number;
  rowsReprocessed: number;
  rowsSkipped: number;
  durationMs: number;
}
