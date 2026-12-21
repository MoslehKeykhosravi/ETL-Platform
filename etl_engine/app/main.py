from __future__ import annotations

import hmac
from datetime import datetime, timezone
from typing import Optional

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException

from .config import EngineSettings
from .connectors.clickhouse import ClickHouseConfig, ClickHouseLoader
from .connectors.sqlserver_adbc import SqlServerAdbcConfig, SqlServerAdbcConnector
from .contracts import (
    BenchmarkRunRequest,
    ConnectionTestV2Request,
    ContractValidateRequest,
    DagPlanRequest,
    ExecutionLogRecord,
    ExecutionMetricsPayload,
    ExecutionStatusResponse,
    ExecutionSubmitRequest,
    ExecutionSubmitV2Request,
    HistoricalReloadRequest,
    QuarantineReprocessV2Request,
    ReconciliationSummary,
    SchemaDiffRequest,
)
from .execution.engine import ExecutionEngine, ExecutionSpec, ExecutionState
from .observability import verify_worker_bearer
from .transformation.polars_runner import TransformStep
from .worker_services import (
    diff_schemas_service,
    get_runtime_info_service,
    plan_dag_execution,
    reprocess_quarantine_service,
    run_benchmark_service,
    test_connection_service,
    validate_contract_service,
)

settings = EngineSettings.from_env()


def _build_source_connector(spec: ExecutionSpec) -> SqlServerAdbcConnector:
    uri_env = spec.source_connection_uri_env or "SOURCE_SQLSERVER_ADBC_URI"
    return SqlServerAdbcConnector(
        SqlServerAdbcConfig(
            uri_env=uri_env,
            query_timeout_seconds=settings.query_timeout_seconds,
        )
    )


def _build_destination_loader(spec: ExecutionSpec) -> ClickHouseLoader:
    env_prefix = spec.destination_connection_env_prefix or "CLICKHOUSE"
    return ClickHouseLoader(ClickHouseConfig(env_prefix=env_prefix))


engine = ExecutionEngine(
    settings,
    source_connector_factory=_build_source_connector,
    destination_loader_factory=_build_destination_loader,
    require_pyarrow=True,
)

app = FastAPI(
    title="Meridian DataOps — Python ETL Engine API",
    version="0.2.0",
)


def _verify_worker_token(authorization: Optional[str] = Header(default=None)) -> None:
    allowed, status_code, detail = verify_worker_bearer(
        settings.worker_api_token,
        authorization,
        env=settings.env,
    )
    if not allowed:
        raise HTTPException(status_code=status_code, detail=detail)


def _to_spec(req: ExecutionSubmitRequest) -> ExecutionSpec:
    return ExecutionSpec(
        execution_code=req.executionCode,
        tenant_id=req.tenantId,
        pipeline_id=req.pipelineId,
        pipeline_version_number=req.pipelineVersionNumber,
        extraction_strategy=req.extractionStrategy,
        load_strategy=req.loadStrategy,
        source_table=req.sourceTable,
        destination_table=req.destinationTable,
        source_connection_uri_env=req.sourceConnectionUriEnv,
        destination_connection_env_prefix=req.destinationConnectionEnvPrefix,
        watermark_column=req.watermarkColumn,
        primary_key_column=req.primaryKeyColumn,
        partition_column=req.partitionColumn,
        watermark_before=req.watermarkBefore,
        watermark_end=req.watermarkEnd,
        key_range_start=req.keyRangeStart,
        key_range_end=req.keyRangeEnd,
        custom_query=req.customQuery,
        batch_size=req.batchSize,
        parallelism=req.parallelism,
        window_start=req.windowStart,
        window_end=req.windowEnd,
        overlap_minutes=req.overlapMinutes,
        transforms=[
            TransformStep(
                op=step.op,
                columns=step.columns,
                mapping=step.mapping,
                subset=step.subset,
                keep=step.keep,
                column=step.column,
                min_value=step.min_value,
                max_value=step.max_value,
            )
            for step in req.transforms
        ],
        dry_run=req.dryRun,
        resume_from_checkpoint=req.resumeFromCheckpoint,
        callback_url=getattr(req, "callbackUrl", None),
        callback_token=settings.worker_api_token,
        trace_id=getattr(req, "traceId", None),
    )


def _to_status_response(state: ExecutionState) -> ExecutionStatusResponse:
    metrics = ExecutionMetricsPayload(**state.metrics) if state.metrics else None
    recon = None
    if state.reconciliation is not None:
        recon = ReconciliationSummary(
            passed=state.reconciliation.passed,
            sourceCount=state.reconciliation.source_count,
            extractedCount=state.reconciliation.extracted_count,
            loadedCount=state.reconciliation.loaded_count,
            rejectedCount=state.reconciliation.rejected_count,
            discrepancy=state.reconciliation.discrepancy,
            checksumsMatched=state.reconciliation.checksums_matched,
            notes=state.reconciliation.notes,
        )
    return ExecutionStatusResponse(
        executionCode=state.execution_code,
        workerId=state.worker_id,
        status=state.status,
        stage=state.stage,
        retryNumber=state.retry_number,
        rowsExtracted=state.rows_extracted,
        rowsLoaded=state.rows_loaded,
        rowsRejected=state.rows_rejected,
        watermarkBefore=state.watermark_before,
        watermarkAfter=state.watermark_after,
        errorCode=state.error_code,
        errorMessage=state.error_message,
        metrics=metrics,
        reconciliation=recon,
        checkpointStages=state.checkpoint_stages,
        updatedAt=datetime.fromisoformat(state.updated_at.replace("Z", "+00:00")),
    )


@app.get("/health")
def health():
    import os

    return {
        "service": "meridian-etl-engine",
        "version": "0.2.0",
        "status": "ok",
        "env": settings.env,
        "worker_id": settings.worker_id,
        "engine": "polars+pyarrow+adbc+clickhouse",
        "auth_required": bool(settings.worker_api_token) or settings.env == "production",
        "otel_configured": bool(os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT")),
        "parquet_storage_root": settings.parquet_storage_root,
    }


@app.post("/v1/executions", status_code=202, dependencies=[Depends(_verify_worker_token)])
def submit_execution(req: ExecutionSubmitRequest, background_tasks: BackgroundTasks):
    spec = _to_spec(req)
    background_tasks.add_task(engine.execute, spec)
    queued = ExecutionStatusResponse(
        executionCode=req.executionCode,
        workerId=settings.worker_id,
        status="queued",
        stage="scheduled_on_worker",
        watermarkBefore=req.watermarkBefore,
        updatedAt=datetime.now(timezone.utc),
    )
    return {"worker_id": settings.worker_id, "execution": queued}


@app.post("/v2/executions", status_code=202, dependencies=[Depends(_verify_worker_token)])
def submit_execution_v2(req: ExecutionSubmitV2Request, background_tasks: BackgroundTasks):
    spec = _to_spec(req)
    background_tasks.add_task(engine.execute, spec)
    queued = ExecutionStatusResponse(
        executionCode=req.executionCode,
        workerId=settings.worker_id,
        status="queued",
        stage="scheduled_on_worker",
        watermarkBefore=req.watermarkBefore,
        updatedAt=datetime.now(timezone.utc),
    )
    return {
        "worker_id": settings.worker_id,
        "schemaVersion": req.schemaVersion,
        "dagNodeCount": len(req.dag.nodes) if req.dag else 0,
        "traceId": req.traceId,
        "execution": queued,
    }


@app.post("/v2/dag/plan", dependencies=[Depends(_verify_worker_token)])
def v2_plan_dag(req: DagPlanRequest):
    try:
        return plan_dag_execution(req.nodes, req.edges)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/v2/schema/diff", dependencies=[Depends(_verify_worker_token)])
def v2_schema_diff(req: SchemaDiffRequest):
    return diff_schemas_service(req.sourceColumns, req.targetColumns)


@app.post("/v2/contracts/validate", dependencies=[Depends(_verify_worker_token)])
def v2_contracts_validate(req: ContractValidateRequest):
    return validate_contract_service(
        required_columns=req.requiredColumns,
        observed_columns=req.observedColumns,
        row_count=req.rowCount,
        min_row_count=req.minRowCount,
        enforcement_mode=req.enforcementMode,
    )


@app.get("/v2/runtime/info", dependencies=[Depends(_verify_worker_token)])
def v2_runtime_info():
    return get_runtime_info_service()


@app.post("/v2/benchmarks/run", dependencies=[Depends(_verify_worker_token)])
def v2_benchmarks_run(req: BenchmarkRunRequest):
    return run_benchmark_service(
        suite_name=req.suiteName,
        row_count=req.rowCount,
        batch_size=req.batchSize,
        compression=req.compression,
    )


@app.post("/v2/connections/test", dependencies=[Depends(_verify_worker_token)])
def v2_connections_test(req: ConnectionTestV2Request):
    return test_connection_service(
        connector_type=req.connectorType,
        host=req.host,
        port=req.port,
        database_name=req.databaseName,
        username=req.username,
        ssl_enabled=req.sslEnabled,
    )


@app.post("/v2/quarantine/reprocess", dependencies=[Depends(_verify_worker_token)])
def v2_quarantine_reprocess(req: QuarantineReprocessV2Request):
    return reprocess_quarantine_service(
        quarantined_record_id=req.quarantinedRecordId,
        tenant_id=req.tenantId,
        pipeline_id=req.pipelineId,
        destination_table=req.destinationTable,
        business_key=req.businessKey,
        strategy=req.strategy,
        idempotency_key=req.idempotencyKey,
        corrected_payload=req.correctedPayload,
    )


@app.get(
    "/v1/executions/{execution_code}",
    response_model=ExecutionStatusResponse,
    dependencies=[Depends(_verify_worker_token)],
)
def get_execution(execution_code: str):
    state = engine.get_state(execution_code)
    if state is None:
        raise HTTPException(status_code=404, detail="Execution not found on this worker.")
    return _to_status_response(state)


@app.get(
    "/v1/executions/{execution_code}/metrics",
    response_model=ExecutionMetricsPayload,
    dependencies=[Depends(_verify_worker_token)],
)
def get_execution_metrics(execution_code: str):
    state = engine.get_state(execution_code)
    if state is None:
        raise HTTPException(status_code=404, detail="Execution not found on this worker.")
    return ExecutionMetricsPayload(**state.metrics) if state.metrics else ExecutionMetricsPayload()


@app.get(
    "/v1/executions/{execution_code}/logs",
    response_model=list[ExecutionLogRecord],
    dependencies=[Depends(_verify_worker_token)],
)
def get_execution_logs(execution_code: str):
    logs = engine.get_logs(execution_code)
    if not logs and engine.get_state(execution_code) is None:
        raise HTTPException(status_code=404, detail="Execution not found on this worker.")
    return [
        ExecutionLogRecord(
            timestamp=datetime.fromisoformat(evt.timestamp.replace("Z", "+00:00")),
            executionCode=evt.execution_code,
            level=evt.level,  # type: ignore[arg-type]
            eventCode=evt.event_code,
            message=evt.message,
            batchNumber=evt.batch_number,
            rowsProcessed=evt.rows_processed,
            durationMs=evt.duration_ms,
            metadata=evt.metadata,
        )
        for evt in logs
    ]


@app.post(
    "/v1/executions/{execution_code}/cancel",
    response_model=ExecutionStatusResponse,
    dependencies=[Depends(_verify_worker_token)],
)
def cancel_execution(execution_code: str):
    state = engine.request_cancel(execution_code)
    if state is None:
        raise HTTPException(status_code=404, detail="Execution not found on this worker.")
    return _to_status_response(state)


@app.post(
    "/v1/executions/{execution_code}/retry",
    status_code=202,
    dependencies=[Depends(_verify_worker_token)],
)
def retry_execution(execution_code: str, background_tasks: BackgroundTasks):
    spec = engine.get_spec(execution_code)
    prev = engine.get_state(execution_code)
    if spec is None or prev is None:
        raise HTTPException(status_code=404, detail="Execution specification not found for retry.")
    next_retry = prev.retry_number + 1
    background_tasks.add_task(engine.execute, spec, retry_number=next_retry)
    return {
        "worker_id": settings.worker_id,
        "executionCode": execution_code,
        "retryNumber": next_retry,
        "status": "queued",
    }


@app.post(
    "/v1/executions/{execution_code}/reload",
    status_code=202,
    dependencies=[Depends(_verify_worker_token)],
)
def historical_reload(
    execution_code: str,
    reload_req: HistoricalReloadRequest,
    background_tasks: BackgroundTasks,
):
    prev_spec = engine.get_spec(execution_code)
    if prev_spec is None:
        raise HTTPException(status_code=404, detail="Base execution specification not found for historical reload.")
    reload_code = f"{execution_code}-RLD"
    new_spec = ExecutionSpec(
        execution_code=reload_code,
        tenant_id=prev_spec.tenant_id,
        pipeline_id=prev_spec.pipeline_id,
        pipeline_version_number=prev_spec.pipeline_version_number,
        extraction_strategy="time_window",
        load_strategy="time_window_replace" if reload_req.replaceExistingWindow else "append",
        source_table=prev_spec.source_table,
        destination_table=prev_spec.destination_table,
        source_connection_uri_env=prev_spec.source_connection_uri_env,
        destination_connection_env_prefix=prev_spec.destination_connection_env_prefix,
        watermark_column=prev_spec.watermark_column,
        primary_key_column=prev_spec.primary_key_column,
        partition_column=reload_req.partitionColumn or prev_spec.partition_column,
        batch_size=prev_spec.batch_size,
        parallelism=prev_spec.parallelism,
        window_start=reload_req.windowStart,
        window_end=reload_req.windowEnd,
        transforms=prev_spec.transforms,
        resume_from_checkpoint=False,
    )
    background_tasks.add_task(engine.execute, new_spec)
    return {
        "worker_id": settings.worker_id,
        "executionCode": reload_code,
        "windowStart": reload_req.windowStart,
        "windowEnd": reload_req.windowEnd,
        "loadStrategy": new_spec.load_strategy,
        "status": "queued",
    }
