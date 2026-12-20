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
