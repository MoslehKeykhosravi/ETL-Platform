from datetime import datetime
from typing import Any, Literal, Optional
from pydantic import BaseModel, Field

ExtractionStrategy = Literal[
    "full",
    "watermark",
    "composite_watermark",
    "key_range",
    "time_window",
    "cdc",
    "snapshot",
]

LoadStrategy = Literal[
    "append",
    "truncate_reload",
    "replace",
    "upsert",
    "merge",
    "partition_replace",
    "time_window_replace",
    "scd1",
    "scd2",
]


class TransformStepSpec(BaseModel):
    op: Literal[
        "select",
        "rename",
        "cast",
        "trim",
        "upper",
        "lower",
        "deduplicate",
        "not_null_filter",
        "range_filter",
        "drop_columns",
    ]
    columns: list[str] = Field(default_factory=list)
    mapping: dict[str, str] = Field(default_factory=dict)
    subset: list[str] = Field(default_factory=list)
    keep: Literal["first", "last"] = "last"
    column: Optional[str] = None
    min_value: Optional[float] = None
    max_value: Optional[float] = None


class ExecutionSubmitRequest(BaseModel):
    executionCode: str = Field(..., min_length=3, max_length=64)
    tenantId: int = Field(..., gt=0)
    pipelineId: int = Field(..., gt=0)
    pipelineVersionNumber: int = Field(..., gt=0)
    extractionStrategy: ExtractionStrategy
    loadStrategy: LoadStrategy
    sourceTable: str
    destinationTable: str
    sourceConnectionUriEnv: Optional[str] = None
    destinationConnectionEnvPrefix: Optional[str] = None
    watermarkColumn: Optional[str] = None
    primaryKeyColumn: Optional[str] = None
    partitionColumn: Optional[str] = None
    watermarkBefore: Optional[str] = None
    watermarkEnd: Optional[str] = None
    keyRangeStart: Optional[int] = None
    keyRangeEnd: Optional[int] = None
    customQuery: Optional[str] = None
    batchSize: int = Field(default=50000, ge=1000, le=1000000)
    parallelism: int = Field(default=2, ge=1, le=32)
    windowStart: Optional[str] = None
    windowEnd: Optional[str] = None
    overlapMinutes: int = Field(default=15, ge=0, le=1440)
    transforms: list[TransformStepSpec] = Field(default_factory=list)
    dryRun: bool = False
    resumeFromCheckpoint: bool = True
    callbackUrl: Optional[str] = None
    traceId: Optional[str] = None


class ExecutionMetricsPayload(BaseModel):
    sourceRowCount: int = 0
    extractedRowCount: int = 0
    stagedRowCount: int = 0
    transformedRowCount: int = 0
    insertedRowCount: int = 0
    updatedRowCount: int = 0
    deletedRowCount: int = 0
    rejectedRowCount: int = 0
    parquetFileCount: int = 0
    parquetTotalBytes: int = 0
    durationMs: int = 0
    rowsPerSecond: float = 0.0
    adaptiveBatchSizeUsed: int = 0


class ReconciliationSummary(BaseModel):
    passed: bool
    sourceCount: int
    extractedCount: int
    loadedCount: int
    rejectedCount: int
    discrepancy: int
    checksumsMatched: bool = True
    notes: list[str] = Field(default_factory=list)


class ExecutionStatusResponse(BaseModel):
    executionCode: str
    workerId: str
    status: str
    stage: str
    retryNumber: int = 0
    rowsExtracted: int = 0
    rowsLoaded: int = 0
    rowsRejected: int = 0
    watermarkBefore: Optional[str] = None
    watermarkAfter: Optional[str] = None
    errorCode: Optional[str] = None
    errorMessage: Optional[str] = None
    metrics: Optional[ExecutionMetricsPayload] = None
    reconciliation: Optional[ReconciliationSummary] = None
    checkpointStages: list[str] = Field(default_factory=list)
    updatedAt: datetime


class ExecutionLogRecord(BaseModel):
    timestamp: datetime
    executionCode: str
    level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]
    eventCode: str
    message: str
    batchNumber: Optional[int] = None
    rowsProcessed: Optional[int] = None
    durationMs: Optional[int] = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class HistoricalReloadRequest(BaseModel):
    windowStart: str
    windowEnd: str
    partitionColumn: Optional[str] = None
    replaceExistingWindow: bool = True


class WorkerDagSnapshot(BaseModel):
    nodes: list[dict[str, Any]] = Field(default_factory=list)
    edges: list[dict[str, Any]] = Field(default_factory=list)
    executionPlan: dict[str, Any] = Field(default_factory=dict)


class WorkerLimits(BaseModel):
    maxWorkers: int = Field(default=4, ge=1, le=64)
    memoryLimitMb: int = Field(default=4096, ge=128)
    maxBatchSize: int = Field(default=100000, ge=100)
    executionTimeoutSeconds: int = Field(default=3600, ge=30)
    backpressureQueueMax: int = Field(default=16, ge=1, le=256)


class ExecutionSubmitV2Request(ExecutionSubmitRequest):
    schemaVersion: Literal["2.0"] = "2.0"
    dag: Optional[WorkerDagSnapshot] = None
    limits: Optional[WorkerLimits] = None
    callbackUrl: Optional[str] = None
    traceId: Optional[str] = None
    sourceCredentialEnvelope: Optional[dict[str, Any]] = None
    destinationCredentialEnvelope: Optional[dict[str, Any]] = None


class DagPlanRequest(BaseModel):
    nodes: list[dict[str, Any]] = Field(default_factory=list)
    edges: list[dict[str, Any]] = Field(default_factory=list)


class SchemaDiffRequest(BaseModel):
    sourceColumns: list[dict[str, Any]] = Field(default_factory=list)
    targetColumns: list[dict[str, Any]] = Field(default_factory=list)


class ContractValidateRequest(BaseModel):
    requiredColumns: list[dict[str, Any]] = Field(default_factory=list)
    observedColumns: list[dict[str, Any]] = Field(default_factory=list)
    rowCount: int = Field(default=0, ge=0)
    minRowCount: int = Field(default=0, ge=0)
    enforcementMode: Literal["warn", "block_pipeline"] = "block_pipeline"


class BenchmarkRunRequest(BaseModel):
    suiteName: str = Field(default="worker_micro_benchmark", min_length=1, max_length=120)
    rowCount: int = Field(default=1000, ge=1, le=50000)
    batchSize: int = Field(default=500, ge=1, le=50000)
    compression: str = Field(default="zstd", min_length=1, max_length=24)


class ConnectionTestV2Request(BaseModel):
    connectorType: str = Field(..., min_length=1, max_length=64)
    host: str = Field(..., min_length=1, max_length=255)
    port: int = Field(..., ge=1, le=65535)
    databaseName: Optional[str] = None
    username: Optional[str] = None
    sslEnabled: bool = False
    timeoutSeconds: int = Field(default=8, ge=1, le=30)
    tenantId: Optional[int] = Field(default=None, gt=0)
    credentialEnvelope: Optional[dict[str, Any]] = None


class QuarantineReprocessV2Request(BaseModel):
    quarantinedRecordId: int = Field(..., gt=0)
    tenantId: int = Field(..., gt=0)
    pipelineId: int = Field(..., gt=0)
    destinationTable: str = Field(..., min_length=1, max_length=255)
    businessKey: str = Field(default="", max_length=255)
    strategy: Literal["insert", "upsert_merge", "blocked"] = "blocked"
    idempotencyKey: str = Field(..., min_length=1, max_length=255)
    correctedPayload: dict[str, Any] = Field(default_factory=dict)
    destinationCredentialEnvelope: Optional[dict[str, Any]] = None
