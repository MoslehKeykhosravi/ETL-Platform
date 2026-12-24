from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException

from .config import EngineSettings
from .connectors.clickhouse import ClickHouseConfig, ClickHouseLoader
from .connectors.sqlserver_adbc import (
    SqlServerAdbcConfig,
    SqlServerAdbcConnector,
    build_sqlserver_adbc_uri,
)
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
from .execution.queue_consumer import ControlPlaneQueueClient, DurableQueueConsumer
from .observability import verify_worker_bearer
from .security_envelopes import EnvelopeError, decrypt_credential_envelope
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
    from .exceptions import PermanentConfigurationError

    if spec.source_credentials is not None:
        creds = spec.source_credentials
        host = str(creds.get("host") or "").strip()
        if not host:
            raise PermanentConfigurationError(
                f"Source tenant credentials for execution '{spec.execution_code}' are missing 'host'."
            )
        port = int(creds.get("port") or 1433)
        database = str(creds.get("databaseName") or creds.get("database") or "").strip()
        username = str(creds.get("username") or "").strip()
        password = str(creds.get("password") or "")
        ssl_enabled = bool(creds.get("sslEnabled", True))
        timeout = int(creds.get("timeoutSeconds") or settings.query_timeout_seconds)
        direct_uri = build_sqlserver_adbc_uri(
            host=host,
            port=port,
            database=database,
            username=username,
            password=password,
            ssl_enabled=ssl_enabled,
            timeout_seconds=timeout,
        )
        return SqlServerAdbcConnector(
            SqlServerAdbcConfig(
                uri_env="",
                direct_uri=direct_uri,
                query_timeout_seconds=timeout,
            )
        )

    if not spec.source_connection_uri_env:
        raise PermanentConfigurationError(
            f"Missing tenant source credentials for execution '{spec.execution_code}'. "
            "Refusing to fall back to global environment credentials."
        )

    return SqlServerAdbcConnector(
        SqlServerAdbcConfig(
            uri_env=spec.source_connection_uri_env,
            query_timeout_seconds=settings.query_timeout_seconds,
        )
    )


def _build_destination_loader(spec: ExecutionSpec) -> ClickHouseLoader:
    from .exceptions import PermanentConfigurationError

    if spec.destination_credentials is not None:
        return ClickHouseLoader(
            ClickHouseConfig(
                env_prefix="",
                override_params=spec.destination_credentials,
            )
        )

    if not spec.destination_connection_env_prefix:
        raise PermanentConfigurationError(
            f"Missing tenant destination credentials for execution '{spec.execution_code}'. "
            "Refusing to fall back to global environment credentials."
        )

    return ClickHouseLoader(ClickHouseConfig(env_prefix=spec.destination_connection_env_prefix))


engine = ExecutionEngine(
    settings,
    source_connector_factory=_build_source_connector,
    destination_loader_factory=_build_destination_loader,
    require_pyarrow=True,
)

_recovered_on_boot: list[str] = []
_queue_consumer: DurableQueueConsumer | None = None


def _envelope_secret() -> str | None:
    if settings.credential_envelope_key:
        return settings.credential_envelope_key
    if settings.env == "production":
        return None
    return settings.worker_api_token


def _decrypt_optional_envelope(
    envelope: dict[str, Any] | None,
    *,
    expected_tenant_id: int,
    expected_purpose: str,
    expected_subject: str,
) -> dict[str, Any] | None:
    if not envelope:
        return None
    secret = _envelope_secret()
    if not secret:
        raise HTTPException(
            status_code=503,
            detail="CREDENTIAL_ENVELOPE_KEY must be configured in production to decrypt credential envelopes.",
        )
    try:
        return decrypt_credential_envelope(
            envelope,
            expected_tenant_id=expected_tenant_id,
            expected_purpose=expected_purpose,
            expected_subject=expected_subject,
            master_secret=secret,
            previous_master_secrets=settings.credential_envelope_previous_keys,
        )
    except EnvelopeError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid credential envelope: {exc}") from exc


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    global _queue_consumer, _recovered_on_boot
    _recovered_on_boot = engine.recover_interrupted_executions()
    if (
        settings.queue_consumer_enabled
        and settings.control_plane_url
        and settings.worker_api_token
    ):
        client = ControlPlaneQueueClient(
            settings.control_plane_url,
            settings.worker_api_token,
            worker_id=settings.worker_id,
        )
        _queue_consumer = DurableQueueConsumer(
            client,
            engine,
            worker_id=settings.worker_id,
            worker_api_token=settings.worker_api_token,
            envelope_master_secret=_envelope_secret(),
            envelope_previous_secrets=settings.credential_envelope_previous_keys,
            lease_seconds=settings.queue_lease_seconds,
            poll_interval_seconds=settings.queue_poll_interval_seconds,
        )
        _queue_consumer.start()
    try:
        yield
    finally:
        if _queue_consumer is not None:
            _queue_consumer.stop()
            _queue_consumer = None


app = FastAPI(
    title="Meridian — Python ETL Engine API",
    version="0.3.0",
    lifespan=_lifespan,
)


def _verify_worker_token(authorization: Optional[str] = Header(default=None)) -> None:
    allowed, status_code, detail = verify_worker_bearer(
        settings.worker_api_token,
        authorization,
        env=settings.env,
    )
    if not allowed:
        raise HTTPException(status_code=status_code, detail=detail)


def _overlay_credentials_from_dag(
    dag: dict[str, Any] | None,
    source_credentials: dict[str, Any] | None,
    destination_credentials: dict[str, Any] | None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    if not dag:
        return source_credentials, destination_credentials
    source = dict(source_credentials) if source_credentials else None
    dest = dict(destination_credentials) if destination_credentials else None
    for raw in dag.get("nodes") or []:
        if not isinstance(raw, dict):
            continue
        config = raw.get("config") if isinstance(raw.get("config"), dict) else {}
        component_id = str(raw.get("componentId") or "").strip().lower()
        database = str(config.get("database") or "").strip()
        if not database:
            continue
        if source is not None and (component_id.startswith("src_") or str(raw.get("category") or "").lower() in {"source", "sources"}):
            if not str(source.get("databaseName") or source.get("database") or "").strip():
                source["databaseName"] = database
                source["database"] = database
        if dest is not None and component_id in {"dst_clickhouse", "clickhouse"}:
            dest["databaseName"] = database
            dest["database"] = database
    return source, dest


def _to_spec(
    req: ExecutionSubmitRequest,
    *,
    dag: dict[str, Any] | None = None,
    source_credentials: dict[str, Any] | None = None,
    destination_credentials: dict[str, Any] | None = None,
) -> ExecutionSpec:
    source_credentials, destination_credentials = _overlay_credentials_from_dag(
        dag, source_credentials, destination_credentials
    )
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
        dag=dag,
        source_credentials=source_credentials,
        destination_credentials=destination_credentials,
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
        "version": "0.3.0",
        "status": "ok",
        "env": settings.env,
        "worker_id": settings.worker_id,
        "engine": "polars+pyarrow+adbc+clickhouse",
        "auth_required": bool(settings.worker_api_token) or settings.env == "production",
        "otel_configured": bool(os.getenv("OTEL_EXPORTER_OTLP_ENDPOINT")),
        "parquet_storage_root": settings.parquet_storage_root,
        "queue_consumer_enabled": _queue_consumer is not None,
        "recovered_interrupted_on_boot": len(_recovered_on_boot),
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
    dag_dict = (
        {"nodes": req.dag.nodes, "edges": req.dag.edges, "executionPlan": req.dag.executionPlan}
        if req.dag and req.dag.nodes
        else None
    )
    if dag_dict is not None:
        try:
            plan_dag_execution(dag_dict["nodes"], dag_dict["edges"])
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid pipeline DAG: {exc}") from exc

    source_creds = _decrypt_optional_envelope(
        req.sourceCredentialEnvelope,
        expected_tenant_id=req.tenantId,
        expected_purpose="execution",
        expected_subject=req.executionCode,
    )
    dest_creds = _decrypt_optional_envelope(
        req.destinationCredentialEnvelope,
        expected_tenant_id=req.tenantId,
        expected_purpose="execution",
        expected_subject=req.executionCode,
    )
    spec = _to_spec(
        req,
        dag=dag_dict,
        source_credentials=source_creds,
        destination_credentials=dest_creds,
    )
    background_tasks.add_task(engine.execute, spec)
    queued = ExecutionStatusResponse(
        executionCode=req.executionCode,
        workerId=settings.worker_id,
        status="queued",
        stage="dag_scheduled_on_worker" if dag_dict else "scheduled_on_worker",
        watermarkBefore=req.watermarkBefore,
        updatedAt=datetime.now(timezone.utc),
    )
    return {
        "worker_id": settings.worker_id,
        "schemaVersion": req.schemaVersion,
        "dagMode": bool(dag_dict),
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
    password: str | None = None
    if req.credentialEnvelope and req.tenantId:
        creds = _decrypt_optional_envelope(
            req.credentialEnvelope,
            expected_tenant_id=req.tenantId,
            expected_purpose="connection_test",
            expected_subject=str(req.credentialEnvelope.get("subject") or ""),
        )
        raw_pw = (creds or {}).get("password")
        password = str(raw_pw) if raw_pw is not None else None
    return test_connection_service(
        connector_type=req.connectorType,
        host=req.host,
        port=req.port,
        database_name=req.databaseName,
        username=req.username,
        password=password,
        ssl_enabled=req.sslEnabled,
        timeout_seconds=req.timeoutSeconds,
    )


def _open_sqlserver_discovery_connector(payload: dict[str, Any]) -> SqlServerAdbcConnector:
    import os

    connector_type = str(payload.get("connectorType") or "").lower()
    if connector_type != "sqlserver":
        raise HTTPException(
            status_code=400,
            detail=f"Automatic object discovery is currently supported for SQL Server connections (received '{connector_type}').",
        )
    host = str(payload.get("host") or "").strip()
    port = int(payload.get("port") or 1433)
    database = str(payload.get("databaseName") or "master").strip() or "master"
    username = str(payload.get("username") or "").strip()
    password = str(payload.get("password") or "")
    timeout = max(5, min(int(payload.get("timeoutSeconds") or 30), 120))
    ssl_enabled = bool(payload.get("sslEnabled", True))

    if not host:
        raise HTTPException(status_code=400, detail="Connection host is required.")

    uri = build_sqlserver_adbc_uri(
        host=host,
        port=port,
        database=database,
        username=username,
        password=password,
        ssl_enabled=ssl_enabled,
        timeout_seconds=timeout,
    )

    class _InlineEnvGetter:
        def __call__(self, key: str) -> str | None:
            if key == "__INLINE_DISCOVERY_URI__":
                return uri
            return os.getenv(key)

    return SqlServerAdbcConnector(
        SqlServerAdbcConfig(uri_env="__INLINE_DISCOVERY_URI__", query_timeout_seconds=timeout),
        env_getter=_InlineEnvGetter(),
    )


@app.post("/v2/connections/discover/databases", dependencies=[Depends(_verify_worker_token)])
def v2_discover_databases(payload: dict[str, Any]):
    connector = _open_sqlserver_discovery_connector(payload)
    try:
        with connector:
            databases = connector.discover_databases()
        return {"databases": databases}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/v2/connections/discover/schemas", dependencies=[Depends(_verify_worker_token)])
def v2_discover_schemas(payload: dict[str, Any]):
    connector = _open_sqlserver_discovery_connector(payload)
    database = str(payload.get("databaseName") or "").strip()
    if not database:
        raise HTTPException(status_code=400, detail="databaseName is required.")
    try:
        with connector:
            schemas = connector.discover_schemas(database=database)
        return {"schemas": schemas}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/v2/connections/discover/objects", dependencies=[Depends(_verify_worker_token)])
def v2_discover_objects(payload: dict[str, Any]):
    connector = _open_sqlserver_discovery_connector(payload)
    database = str(payload.get("databaseName") or "").strip()
    if not database:
        raise HTTPException(status_code=400, detail="databaseName is required.")
    object_type = str(payload.get("objectType") or "all").lower()
    search = str(payload.get("search") or "")
    try:
        with connector:
            objects = connector.discover_objects(database=database, object_type=object_type, search=search)
        return {"objects": objects}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/v2/connections/discover/columns", dependencies=[Depends(_verify_worker_token)])
def v2_discover_columns(payload: dict[str, Any]):
    connector = _open_sqlserver_discovery_connector(payload)
    database = str(payload.get("databaseName") or "").strip()
    schema = str(payload.get("schema") or "dbo").strip()
    table = str(payload.get("table") or "").strip()
    if not database or not table:
        raise HTTPException(status_code=400, detail="databaseName and table are required.")
    try:
        with connector:
            cols = connector.discover_columns(database=database, schema=schema, table=table)
            pks = set(connector.get_primary_keys(database=database, schema=schema, table=table))
        return {
            "columns": [
                {
                    "name": c["name"],
                    "dataType": c["data_type"],
                    "nullable": bool(c["nullable"]),
                    "primaryKey": c["name"] in pks,
                    "ordinalPosition": int(c["ordinal_position"]),
                }
                for c in cols
            ]
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/v2/connections/preview", dependencies=[Depends(_verify_worker_token)])
def v2_preview_connection(payload: dict[str, Any]):
    connector = _open_sqlserver_discovery_connector(payload)
    database = str(payload.get("databaseName") or "master").strip()
    schema = str(payload.get("schema") or "dbo").strip()
    table = str(payload.get("table") or "").strip()
    columns = payload.get("columns") if isinstance(payload.get("columns"), list) else []
    custom_sql = str(payload.get("customSql") or "")
    limit = int(payload.get("limit") or 25)
    try:
        with connector:
            result = connector.preview_rows(
                database=database,
                schema=schema,
                table=table,
                columns=[str(c) for c in columns],
                custom_sql=custom_sql,
                limit=limit,
            )
        return result
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/v2/connections/discover/parameters", dependencies=[Depends(_verify_worker_token)])
def v2_discover_parameters(payload: dict[str, Any]):
    connector = _open_sqlserver_discovery_connector(payload)
    database = str(payload.get("databaseName") or "").strip()
    schema = str(payload.get("schema") or "dbo").strip()
    procedure = str(payload.get("procedure") or "").strip()
    if not database or not procedure:
        raise HTTPException(status_code=400, detail="databaseName and procedure are required.")
    try:
        with connector:
            parameters = connector.discover_procedure_parameters(
                database=database,
                schema=schema,
                procedure=procedure,
            )
        return {"parameters": parameters}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/v2/connections/execute/procedure", dependencies=[Depends(_verify_worker_token)])
def v2_execute_procedure(payload: dict[str, Any]):
    connector = _open_sqlserver_discovery_connector(payload)
    database = str(payload.get("databaseName") or "").strip()
    schema = str(payload.get("schema") or "dbo").strip()
    procedure = str(payload.get("procedure") or "").strip()
    parameters = payload.get("parameters") if isinstance(payload.get("parameters"), list) else []
    limit = int(payload.get("limit") or 50)
    if not database or not procedure:
        raise HTTPException(status_code=400, detail="databaseName and procedure are required.")
    try:
        with connector:
            return connector.execute_stored_procedure(
                database=database,
                schema=schema,
                procedure=procedure,
                parameters=parameters,
                limit=limit,
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/v2/quarantine/reprocess", dependencies=[Depends(_verify_worker_token)])
def v2_quarantine_reprocess(req: QuarantineReprocessV2Request):
    dest_creds = _decrypt_optional_envelope(
        req.destinationCredentialEnvelope,
        expected_tenant_id=req.tenantId,
        expected_purpose="quarantine_reprocess",
        expected_subject=f"quarantine:{req.quarantinedRecordId}",
    )
    return reprocess_quarantine_service(
        quarantined_record_id=req.quarantinedRecordId,
        tenant_id=req.tenantId,
        pipeline_id=req.pipelineId,
        destination_table=req.destinationTable,
        business_key=req.businessKey,
        strategy=req.strategy,
        idempotency_key=req.idempotencyKey,
        corrected_payload=req.correctedPayload,
        destination_credentials=dest_creds,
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
        dag=prev_spec.dag,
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
