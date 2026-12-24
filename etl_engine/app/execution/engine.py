from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from ..config import EngineSettings
from ..connectors.base import BaseConnector, RowCountCapability, WriteLoaderCapability
from ..exceptions import (
    DependencyUnavailableError,
    EtlError,
    ExecutionCancelledError,
    ReconciliationError,
)
from ..extraction.strategies import build_extraction_plan, compute_adaptive_batch_size
from ..quality.reconciliation import ReconciliationReport, can_commit_watermark, reconcile_counts
from ..security_envelopes import redact_secrets
from ..storage.parquet_store import ParquetBatchWriter, cleanup_execution_storage
from ..transformation.dag_node_executor import (
    execute_dag_transform_node,
    execute_dag_transform_node_streaming,
)
from ..transformation.polars_runner import TransformStep, apply_transforms, validate_transform_steps
from .callback_client import emit_execution_event
from .checkpoints import CheckpointStore, ExecutionCheckpoint, ExecutionLock, determine_resume_stage
from .dag_executor import DagNode, execute_dag, parse_dag_dict
from .retry import run_with_retry
from .state_store import PersistentExecutionStateStore


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


@dataclass(frozen=True)
class ExecutionSpec:
    execution_code: str
    tenant_id: int
    pipeline_id: int
    pipeline_version_number: int
    extraction_strategy: str
    load_strategy: str
    source_table: str
    destination_table: str
    source_connection_uri_env: str | None = None
    destination_connection_env_prefix: str | None = None
    watermark_column: str | None = None
    primary_key_column: str | None = None
    partition_column: str | None = None
    watermark_before: str | None = None
    watermark_end: str | None = None
    key_range_start: int | None = None
    key_range_end: int | None = None
    custom_query: str | None = None
    batch_size: int = 50000
    parallelism: int = 2
    window_start: str | None = None
    window_end: str | None = None
    overlap_minutes: int = 15
    transforms: list[TransformStep] = field(default_factory=list)
    dry_run: bool = False
    resume_from_checkpoint: bool = True
    tolerance_rows: int = 0
    cleanup_on_success: bool = False
    callback_url: str | None = None
    callback_token: str | None = None
    trace_id: str | None = None
    dag: dict[str, Any] | None = None
    # In-memory only: never persisted to state store or emitted in logs/callbacks.
    source_credentials: dict[str, Any] | None = None
    destination_credentials: dict[str, Any] | None = None
    lease_token: str | None = None
    lease_generation: int | None = None
    max_in_memory_rows: int = 250000


@dataclass
class StructuredLogEvent:
    timestamp: str
    execution_code: str
    level: str
    event_code: str
    message: str
    batch_number: int | None = None
    rows_processed: int | None = None
    duration_ms: int | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class ExecutionState:
    execution_code: str
    worker_id: str
    status: str
    stage: str
    retry_number: int = 0
    rows_extracted: int = 0
    rows_loaded: int = 0
    rows_rejected: int = 0
    watermark_before: str | None = None
    watermark_after: str | None = None
    error_code: str | None = None
    error_message: str | None = None
    metrics: dict[str, Any] = field(default_factory=dict)
    reconciliation: ReconciliationReport | None = None
    checkpoint_stages: list[str] = field(default_factory=list)
    updated_at: str = field(default_factory=_utc_now_iso)


def _batch_row_count(batch: Any) -> int:
    if batch is None:
        return 0
    if hasattr(batch, "num_rows"):
        return int(batch.num_rows)
    return len(batch)


def _extract_batch_max_watermark(batch: Any, column: str | None) -> Any | None:
    if not column or batch is None:
        return None
    if isinstance(batch, list):
        values = [row.get(column) for row in batch if isinstance(row, dict) and row.get(column) is not None]
        return max(values, key=str) if values else None
    if hasattr(batch, "column") and hasattr(batch, "column_names") and column in batch.column_names:
        col_values = [v for v in batch.column(column).to_pylist() if v is not None]
        return max(col_values, key=str) if col_values else None
    return None


class ExecutionEngine:
    """Orchestrates a single tenant-isolated ETL execution with checkpoints, reconciliation, and recovery."""

    def __init__(
        self,
        settings: EngineSettings,
        *,
        source_connector_factory: Callable[[ExecutionSpec], BaseConnector] | None = None,
        destination_loader_factory: Callable[[ExecutionSpec], WriteLoaderCapability] | None = None,
        sleep_fn: Callable[[float], None] = time.sleep,
        require_pyarrow: bool = False,
    ) -> None:
        self._settings = settings
        self._source_factory = source_connector_factory
        self._dest_factory = destination_loader_factory
        self._sleep_fn = sleep_fn
        self._require_pyarrow = require_pyarrow
        self._checkpoints = CheckpointStore(settings.checkpoint_dir)
        self._state_store = PersistentExecutionStateStore(settings.checkpoint_dir)
        self._lock = threading.Lock()
        self._states: dict[str, ExecutionState] = {}
        self._specs: dict[str, ExecutionSpec] = {}
        self._logs: dict[str, list[StructuredLogEvent]] = {}
        self._cancel_flags: set[str] = set()
        self._node_runner: Callable[[DagNode, dict[str, Any], ExecutionSpec], dict[str, Any]] | None = None

    def set_dag_node_runner(
        self,
        runner: Callable[[DagNode, dict[str, Any], ExecutionSpec], dict[str, Any]] | None,
    ) -> None:
        self._node_runner = runner

    def recover_interrupted_executions(self) -> list[str]:
        """Recover orphaned active states left behind by a prior worker crash/restart."""
        return self._state_store.recover_interrupted_states(self._settings.worker_id)

    def _state_to_dict(self, state: ExecutionState) -> dict[str, Any]:
        recon_dict = None
        if state.reconciliation is not None:
            recon_dict = {
                "passed": state.reconciliation.passed,
                "source_count": state.reconciliation.source_count,
                "extracted_count": state.reconciliation.extracted_count,
                "loaded_count": state.reconciliation.loaded_count,
                "rejected_count": state.reconciliation.rejected_count,
                "discrepancy": state.reconciliation.discrepancy,
                "checksums_matched": state.reconciliation.checksums_matched,
                "notes": list(state.reconciliation.notes),
            }
        return {
            "execution_code": state.execution_code,
            "worker_id": state.worker_id,
            "status": state.status,
            "stage": state.stage,
            "retry_number": state.retry_number,
            "rows_extracted": state.rows_extracted,
            "rows_loaded": state.rows_loaded,
            "rows_rejected": state.rows_rejected,
            "watermark_before": state.watermark_before,
            "watermark_after": state.watermark_after,
            "error_code": state.error_code,
            "error_message": state.error_message,
            "metrics": dict(state.metrics),
            "reconciliation": recon_dict,
            "checkpoint_stages": list(state.checkpoint_stages),
            "updated_at": state.updated_at,
        }

    def _state_from_dict(self, data: dict[str, Any]) -> ExecutionState:
        recon_raw = data.get("reconciliation")
        recon = None
        if isinstance(recon_raw, dict):
            recon = ReconciliationReport(
                passed=bool(recon_raw.get("passed", False)),
                source_count=int(recon_raw.get("source_count", 0)),
                extracted_count=int(recon_raw.get("extracted_count", 0)),
                loaded_count=int(recon_raw.get("loaded_count", 0)),
                rejected_count=int(recon_raw.get("rejected_count", 0)),
                discrepancy=int(recon_raw.get("discrepancy", 0)),
                checksums_matched=bool(recon_raw.get("checksums_matched", True)),
                notes=[str(n) for n in recon_raw.get("notes", [])],
            )
        return ExecutionState(
            execution_code=str(data["execution_code"]),
            worker_id=str(data.get("worker_id") or self._settings.worker_id),
            status=str(data.get("status") or "failed"),
            stage=str(data.get("stage") or "unknown"),
            retry_number=int(data.get("retry_number", 0)),
            rows_extracted=int(data.get("rows_extracted", 0)),
            rows_loaded=int(data.get("rows_loaded", 0)),
            rows_rejected=int(data.get("rows_rejected", 0)),
            watermark_before=data.get("watermark_before"),
            watermark_after=data.get("watermark_after"),
            error_code=data.get("error_code"),
            error_message=data.get("error_message"),
            metrics=dict(data.get("metrics") or {}),
            reconciliation=recon,
            checkpoint_stages=[str(s) for s in data.get("checkpoint_stages", [])],
            updated_at=str(data.get("updated_at") or _utc_now_iso()),
        )

    def _spec_to_safe_dict(self, spec: ExecutionSpec) -> dict[str, Any]:
        return {
            "execution_code": spec.execution_code,
            "tenant_id": spec.tenant_id,
            "pipeline_id": spec.pipeline_id,
            "pipeline_version_number": spec.pipeline_version_number,
            "extraction_strategy": spec.extraction_strategy,
            "load_strategy": spec.load_strategy,
            "source_table": spec.source_table,
            "destination_table": spec.destination_table,
            "source_connection_uri_env": spec.source_connection_uri_env,
            "destination_connection_env_prefix": spec.destination_connection_env_prefix,
            "watermark_column": spec.watermark_column,
            "primary_key_column": spec.primary_key_column,
            "partition_column": spec.partition_column,
            "watermark_before": spec.watermark_before,
            "watermark_end": spec.watermark_end,
            "key_range_start": spec.key_range_start,
            "key_range_end": spec.key_range_end,
            "custom_query": spec.custom_query,
            "batch_size": spec.batch_size,
            "parallelism": spec.parallelism,
            "window_start": spec.window_start,
            "window_end": spec.window_end,
            "overlap_minutes": spec.overlap_minutes,
            "dry_run": spec.dry_run,
            "resume_from_checkpoint": spec.resume_from_checkpoint,
            "tolerance_rows": spec.tolerance_rows,
            "cleanup_on_success": spec.cleanup_on_success,
            "callback_url": spec.callback_url,
            "trace_id": spec.trace_id,
            "dag": spec.dag,
        }

    def _emit_log(
        self,
        execution_code: str,
        level: str,
        event_code: str,
        message: str,
        *,
        batch_number: int | None = None,
        rows_processed: int | None = None,
        duration_ms: int | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        safe_meta = redact_secrets(metadata or {})
        event = StructuredLogEvent(
            timestamp=_utc_now_iso(),
            execution_code=execution_code,
            level=level,
            event_code=event_code,
            message=message,
            batch_number=batch_number,
            rows_processed=rows_processed,
            duration_ms=duration_ms,
            metadata=safe_meta,
        )
        with self._lock:
            self._logs.setdefault(execution_code, []).append(event)
            spec = self._specs.get(execution_code)
        try:
            self._state_store.append_log(
                execution_code,
                {
                    "timestamp": event.timestamp,
                    "execution_code": event.execution_code,
                    "level": event.level,
                    "event_code": event.event_code,
                    "message": event.message,
                    "batch_number": event.batch_number,
                    "rows_processed": event.rows_processed,
                    "duration_ms": event.duration_ms,
                    "metadata": safe_meta,
                },
            )
        except Exception:
            pass
        if spec and spec.callback_url:
            cb_payload: dict[str, Any] = {
                "workerId": self._settings.worker_id,
                "traceId": spec.trace_id,
                "pipelineVersion": spec.pipeline_version_number,
                "log": {
                    "level": level,
                    "eventCode": event_code,
                    "message": message,
                    "batchNumber": batch_number,
                    "rowsProcessed": rows_processed,
                    "durationMs": duration_ms,
                    "metadata": safe_meta,
                },
            }
            if spec.lease_token:
                cb_payload["leaseToken"] = spec.lease_token
            if spec.lease_generation is not None:
                cb_payload["leaseGeneration"] = spec.lease_generation
            emit_execution_event(
                spec.callback_url,
                spec.callback_token or self._settings.worker_api_token,
                cb_payload,
                trace_id=spec.trace_id,
            )

    def _set_state(self, state: ExecutionState) -> None:
        state.updated_at = _utc_now_iso()
        with self._lock:
            self._states[state.execution_code] = state
            spec = self._specs.get(state.execution_code)
        try:
            self._state_store.save_state(state.execution_code, self._state_to_dict(state))
        except Exception:
            pass
        if spec and spec.callback_url:
            cb_payload: dict[str, Any] = {
                "workerId": state.worker_id,
                "status": state.status,
                "stage": state.stage,
                "rowsExtracted": state.rows_extracted,
                "rowsLoaded": state.rows_loaded,
                "rowsRejected": state.rows_rejected,
                "errorMessage": state.error_message,
                "traceId": spec.trace_id,
                "pipelineVersion": spec.pipeline_version_number,
            }
            if spec.lease_token:
                cb_payload["leaseToken"] = spec.lease_token
            if spec.lease_generation is not None:
                cb_payload["leaseGeneration"] = spec.lease_generation
            emit_execution_event(
                spec.callback_url,
                spec.callback_token or self._settings.worker_api_token,
                cb_payload,
                trace_id=spec.trace_id,
            )

    def _check_cancelled(self, execution_code: str) -> None:
        with self._lock:
            if execution_code in self._cancel_flags:
                raise ExecutionCancelledError(
                    f"Execution '{execution_code}' was cancelled by the control plane."
                )

    def request_cancel(self, execution_code: str) -> ExecutionState | None:
        with self._lock:
            self._cancel_flags.add(execution_code)
            state = self._states.get(execution_code)
            if state and state.status in ("queued", "running", "retrying"):
                state.status = "cancelling"
                state.stage = "cancellation_requested"
                state.updated_at = _utc_now_iso()
        if state is None:
            state = self.get_state(execution_code)
        else:
            try:
                self._state_store.save_state(execution_code, self._state_to_dict(state))
            except Exception:
                pass
        self._emit_log(execution_code, "WARNING", "CANCEL_REQUESTED", "Cancellation flag recorded.")
        return state

    def get_state(self, execution_code: str) -> ExecutionState | None:
        with self._lock:
            cached = self._states.get(execution_code)
            if cached is not None:
                return cached
        persisted = self._state_store.load_state(execution_code)
        if persisted is None:
            return None
        state = self._state_from_dict(persisted)
        with self._lock:
            self._states[execution_code] = state
        return state

    def get_spec(self, execution_code: str) -> ExecutionSpec | None:
        with self._lock:
            cached = self._specs.get(execution_code)
            if cached is not None:
                return cached
        persisted = self._state_store.load_spec(execution_code)
        if persisted is None:
            return None
        spec = ExecutionSpec(
            execution_code=str(persisted["execution_code"]),
            tenant_id=int(persisted["tenant_id"]),
            pipeline_id=int(persisted["pipeline_id"]),
            pipeline_version_number=int(persisted.get("pipeline_version_number", 1)),
            extraction_strategy=str(persisted.get("extraction_strategy", "full")),
            load_strategy=str(persisted.get("load_strategy", "append")),
            source_table=str(persisted.get("source_table", "")),
            destination_table=str(persisted.get("destination_table", "")),
            source_connection_uri_env=persisted.get("source_connection_uri_env"),
            destination_connection_env_prefix=persisted.get("destination_connection_env_prefix"),
            watermark_column=persisted.get("watermark_column"),
            primary_key_column=persisted.get("primary_key_column"),
            partition_column=persisted.get("partition_column"),
            watermark_before=persisted.get("watermark_before"),
            watermark_end=persisted.get("watermark_end"),
            key_range_start=persisted.get("key_range_start"),
            key_range_end=persisted.get("key_range_end"),
            custom_query=persisted.get("custom_query"),
            batch_size=int(persisted.get("batch_size", 50000)),
            parallelism=int(persisted.get("parallelism", 2)),
            window_start=persisted.get("window_start"),
            window_end=persisted.get("window_end"),
            overlap_minutes=int(persisted.get("overlap_minutes", 15)),
            dry_run=bool(persisted.get("dry_run", False)),
            resume_from_checkpoint=bool(persisted.get("resume_from_checkpoint", True)),
            tolerance_rows=int(persisted.get("tolerance_rows", 0)),
            cleanup_on_success=bool(persisted.get("cleanup_on_success", False)),
            callback_url=persisted.get("callback_url"),
            callback_token=self._settings.worker_api_token,
            trace_id=persisted.get("trace_id"),
            dag=persisted.get("dag") if isinstance(persisted.get("dag"), dict) else None,
        )
        with self._lock:
            self._specs[execution_code] = spec
        return spec

    def get_logs(self, execution_code: str) -> list[StructuredLogEvent]:
        with self._lock:
            cached = self._logs.get(execution_code)
            if cached:
                return list(cached)
        rows = self._state_store.load_logs(execution_code)
        events = [
            StructuredLogEvent(
                timestamp=str(r.get("timestamp") or _utc_now_iso()),
                execution_code=str(r.get("execution_code") or execution_code),
                level=str(r.get("level") or "INFO"),
                event_code=str(r.get("event_code") or "LOG"),
                message=str(r.get("message") or ""),
                batch_number=r.get("batch_number"),
                rows_processed=r.get("rows_processed"),
                duration_ms=r.get("duration_ms"),
                metadata=dict(r.get("metadata") or {}),
            )
            for r in rows
        ]
        if events:
            with self._lock:
                self._logs[execution_code] = events
        return events

    def _emit_node_callback(
        self,
        spec: ExecutionSpec,
        node: DagNode,
        status: str,
        payload: dict[str, Any],
    ) -> None:
        if not spec.callback_url:
            return
        cb_payload: dict[str, Any] = {
            "workerId": self._settings.worker_id,
            "traceId": spec.trace_id,
            "pipelineVersion": spec.pipeline_version_number,
            "nodeEvent": {
                "nodeId": node.id,
                "componentId": node.component_id,
                "nodeLabel": node.label,
                "category": node.category,
                "status": status,
                "inputRows": int(payload.get("input_rows", 0)),
                "outputRows": int(payload.get("output_rows", 0)),
                "rejectedRows": int(payload.get("rejected_rows", 0)),
                "durationMs": int(payload.get("duration_ms", 0))
                if payload.get("duration_ms") is not None
                else None,
                "errorMessage": str(payload["error"])[:2000] if payload.get("error") else None,
            },
        }
        if spec.lease_token:
            cb_payload["leaseToken"] = spec.lease_token
        if spec.lease_generation is not None:
            cb_payload["leaseGeneration"] = spec.lease_generation
        emit_execution_event(
            spec.callback_url,
            spec.callback_token or self._settings.worker_api_token,
            cb_payload,
            trace_id=spec.trace_id,
        )

    def _execute_dag_spec(
        self,
        spec: ExecutionSpec,
        state: ExecutionState,
        started_monotonic: float,
    ) -> ExecutionState:
        assert spec.dag is not None
        nodes, edges = parse_dag_dict(spec.dag)
        if not nodes:
            raise ValueError("DAG specification contains no executable nodes.")

        state.stage = "executing_dag"
        self._set_state(state)

        def _default_node_runner(node: DagNode, upstream_outputs: dict[str, Any]) -> dict[str, Any]:
            if self._node_runner is not None:
                return self._node_runner(node, upstream_outputs, spec)

            upstream_rows = sum(int(out.get("output_rows", 0)) for out in upstream_outputs.values())
            if spec.dry_run:
                return {
                    "status": "succeeded",
                    "input_rows": upstream_rows,
                    "output_rows": upstream_rows,
                    "rejected_rows": 0,
                    "dry_run": True,
                }

            # Real connector execution requires source/destination factories and/or credentials.
            if node.category in ("source", "extract", "ingestion"):
                if self._source_factory is None:
                    raise DependencyUnavailableError(
                        f"Source node '{node.id}' ({node.component_id}) cannot execute: source connector factory not configured."
                    )
                conn = self._source_factory(spec)
                conn.connect()
                try:
                    table = str(node.config.get("table") or spec.source_table).strip()
                    schema = str(node.config.get("schema") or "").strip()
                    database = str(node.config.get("database") or "").strip()
                    if schema and table and "." not in table:
                        table = f"{schema}.{table}"
                    if database and table.count(".") == 1:
                        table = f"{database}.{table}"
                    raw_columns = node.config.get("columns") or node.config.get("selectedColumns")
                    columns: list[str] | None
                    if isinstance(raw_columns, str):
                        columns = [part.strip() for part in raw_columns.split(",") if part.strip()]
                    elif isinstance(raw_columns, list):
                        columns = [str(part).strip() for part in raw_columns if str(part).strip()]
                    else:
                        columns = None
                    plan = build_extraction_plan(
                        strategy=str(
                            node.config.get("extractionStrategy")
                            or node.config.get("extractionMode")
                            or spec.extraction_strategy
                        ),
                        source_table=table,
                        watermark_column=node.config.get("watermarkColumn") or spec.watermark_column,
                        primary_key_column=node.config.get("primaryKeyColumn") or spec.primary_key_column,
                        partition_column=node.config.get("partitionColumn") or spec.partition_column,
                        watermark_before=spec.watermark_before,
                        watermark_end=spec.watermark_end,
                        custom_query=node.config.get("customQuery") or spec.custom_query,
                        columns=columns,
                    )
                    batches: list[Any] = []
                    total_rows = 0
                    staged_writer: ParquetBatchWriter | None = None
                    staged_layer = f"dag_{node.id}"
                    for batch in conn.stream_batches(plan.query, spec.batch_size, plan.params):
                        self._check_cancelled(spec.execution_code)
                        batch_count = _batch_row_count(batch)
                        if batch_count == 0:
                            continue
                        total_rows += batch_count
                        if total_rows > spec.max_in_memory_rows and staged_writer is None:
                            staged_writer = ParquetBatchWriter(
                                storage_root=self._settings.parquet_storage_root,
                                tenant_id=spec.tenant_id,
                                pipeline_id=spec.pipeline_id,
                                execution_code=spec.execution_code,
                                compression=self._settings.parquet_compression,
                                max_file_mb=self._settings.parquet_max_file_mb,
                                require_pyarrow=self._require_pyarrow,
                            )
                            for prev_batch in batches:
                                staged_writer.write_batch(staged_layer, prev_batch)
                            batches.clear()
                        if staged_writer is not None:
                            staged_writer.write_batch(staged_layer, batch)
                        else:
                            batches.append(batch)
                    if staged_writer is not None:
                        return {
                            "status": "succeeded",
                            "input_rows": total_rows,
                            "output_rows": total_rows,
                            "rejected_rows": 0,
                            "staged_writer": staged_writer,
                            "staged_layer": staged_layer,
                        }
                    rows: list[Any] = []
                    for batch in batches:
                        if hasattr(batch, "to_pylist"):
                            rows.extend(batch.to_pylist())
                        elif isinstance(batch, list):
                            rows.extend(batch)
                    return {
                        "status": "succeeded",
                        "input_rows": len(rows),
                        "output_rows": len(rows),
                        "rejected_rows": 0,
                        "rows": rows,
                    }
                finally:
                    try:
                        conn.disconnect()
                    except Exception:
                        pass

            if node.category in ("destination", "load", "sink", "output"):
                if node.component_id in ("dst_parquet", "parquet") or node.component_id.endswith("parquet"):
                    combined_rows: list[Any] = []
                    staged_writer = next(
                        (
                            out.get("staged_writer")
                            for out in upstream_outputs.values()
                            if out.get("staged_writer") is not None
                        ),
                        None,
                    )
                    staged_layer = next(
                        (
                            out.get("staged_layer")
                            for out in upstream_outputs.values()
                            if out.get("staged_layer")
                        ),
                        None,
                    )
                    if staged_writer is not None and staged_layer:
                        input_count = sum(int(out.get("output_rows", 0)) for out in upstream_outputs.values())
                        writer = ParquetBatchWriter(
                            storage_root=self._settings.parquet_storage_root,
                            tenant_id=spec.tenant_id,
                            pipeline_id=spec.pipeline_id,
                            execution_code=spec.execution_code,
                            compression=str(node.config.get("compression") or self._settings.parquet_compression),
                            max_file_mb=int(node.config.get("maxFileSizeMb") or self._settings.parquet_max_file_mb),
                            require_pyarrow=self._require_pyarrow,
                        )
                        for staged_batch in staged_writer.iter_layer_batches(staged_layer):
                            self._check_cancelled(spec.execution_code)
                            writer.write_batch("transformed", staged_batch)
                        return {
                            "status": "succeeded",
                            "input_rows": input_count,
                            "output_rows": input_count,
                            "rejected_rows": 0,
                            "staged_writer": staged_writer,
                            "staged_layer": staged_layer,
                        }
                    for out in upstream_outputs.values():
                        parent_rows = out.get("rows")
                        if isinstance(parent_rows, list):
                            combined_rows.extend(parent_rows)
                    writer = ParquetBatchWriter(
                        storage_root=self._settings.parquet_storage_root,
                        tenant_id=spec.tenant_id,
                        pipeline_id=spec.pipeline_id,
                        execution_code=spec.execution_code,
                        compression=str(node.config.get("compression") or self._settings.parquet_compression),
                        max_file_mb=int(node.config.get("maxFileSizeMb") or self._settings.parquet_max_file_mb),
                        require_pyarrow=self._require_pyarrow,
                    )
                    if combined_rows:
                        writer.write_batch("transformed", combined_rows)
                    return {
                        "status": "succeeded",
                        "input_rows": len(combined_rows),
                        "output_rows": len(combined_rows),
                        "rejected_rows": 0,
                        "rows": combined_rows,
                    }

                if self._dest_factory is None:
                    raise DependencyUnavailableError(
                        f"Destination node '{node.id}' ({node.component_id}) cannot execute: destination loader factory not configured."
                    )
                staged_sources = [
                    (out["staged_writer"], out["staged_layer"])
                    for out in upstream_outputs.values()
                    if out.get("staged_writer") is not None and out.get("staged_layer")
                ]
                dest = self._dest_factory(spec)
                dest.connect()
                try:
                    dest_table = str(node.config.get("table") or spec.destination_table)
                    if staged_sources:
                        def _iter_staged():
                            for sw, layer in staged_sources:
                                for staged_batch in sw.iter_layer_batches(layer):
                                    self._check_cancelled(spec.execution_code)
                                    yield staged_batch
                        input_count = sum(int(out.get("output_rows", 0)) for out in upstream_outputs.values())
                        batch_iterable: Any = _iter_staged()
                    else:
                        combined_rows: list[Any] = []
                        for out in upstream_outputs.values():
                            parent_rows = out.get("rows")
                            if isinstance(parent_rows, list):
                                combined_rows.extend(parent_rows)
                        input_count = len(combined_rows)
                        chunk_size = max(1, min(spec.batch_size, 50000))
                        def _iter_chunked():
                            for i in range(0, len(combined_rows), chunk_size):
                                self._check_cancelled(spec.execution_code)
                                yield combined_rows[i : i + chunk_size]
                        batch_iterable = _iter_chunked() if combined_rows else []

                    summary = dest.load_batches(
                        dest_table,
                        batch_iterable,
                        strategy=str(node.config.get("loadStrategy") or spec.load_strategy),
                        execution_code=spec.execution_code,
                        partition_column=node.config.get("partitionColumn") or spec.partition_column,
                        window_start=spec.window_start,
                        window_end=spec.window_end,
                        key_columns=[spec.primary_key_column] if spec.primary_key_column else None,
                    )
                    loaded = int(summary.get("rows_loaded", 0))
                    return {
                        "status": "succeeded",
                        "input_rows": input_count,
                        "output_rows": loaded,
                        "rejected_rows": 0,
                    }
                finally:
                    try:
                        dest.disconnect()
                    except Exception:
                        pass

            # Transform / join / union / quality / branch node: execute strictly from node.config.
            # When any upstream output is Parquet/NDJSON-staged, stream batches via disk layers
            # instead of rejecting or materializing unbounded rows in memory.
            upstream_list = list(upstream_outputs.values())
            staged_upstream_writer = next(
                (out.get("staged_writer") for out in upstream_list if out.get("staged_writer") is not None),
                None,
            )
            if staged_upstream_writer is not None:
                stream_res = execute_dag_transform_node_streaming(
                    node_id=node.id,
                    component_id=node.component_id,
                    config=node.config,
                    upstream_sources=upstream_list,
                    output_writer=staged_upstream_writer,
                    chunk_size=max(1, min(spec.batch_size, 50000)),
                    max_in_memory_rows=spec.max_in_memory_rows,
                    check_cancelled=lambda: self._check_cancelled(spec.execution_code),
                )
                return {
                    "status": "partially_succeeded" if stream_res.rejected_count > 0 else "succeeded",
                    "input_rows": stream_res.input_rows,
                    "output_rows": stream_res.output_rows,
                    "rejected_rows": stream_res.rejected_count,
                    "staged_writer": stream_res.staged_writer,
                    "staged_layer": stream_res.staged_layer,
                }

            upstream_batches: list[list[dict[str, Any]]] = []
            for out in upstream_list:
                parent_rows = out.get("rows")
                if isinstance(parent_rows, list):
                    upstream_batches.append(parent_rows)

            t_node_result = execute_dag_transform_node(
                node_id=node.id,
                component_id=node.component_id,
                config=node.config,
                upstream_batches=upstream_batches,
            )
            return {
                "status": "partially_succeeded" if t_node_result.rejected_count > 0 else "succeeded",
                "input_rows": t_node_result.input_rows,
                "output_rows": t_node_result.output_rows,
                "rejected_rows": t_node_result.rejected_count,
                "rows": t_node_result.rows,
            }

        def _is_cancelled() -> bool:
            with self._lock:
                return spec.execution_code in self._cancel_flags

        def _on_node_event(node: DagNode, status: str, payload: dict[str, Any]) -> None:
            self._emit_log(
                spec.execution_code,
                "ERROR" if status == "failed" else ("WARNING" if status in ("cancelled", "skipped_upstream_failed") else "INFO"),
                f"DAG_NODE_{status.upper()}",
                f"Node '{node.id}' ({node.label}) -> {status}.",
                rows_processed=int(payload.get("output_rows", 0)) if payload.get("output_rows") is not None else None,
                duration_ms=int(payload.get("duration_ms", 0)) if payload.get("duration_ms") is not None else None,
                metadata={"node_id": node.id, "component_id": node.component_id, "category": node.category},
            )
            self._emit_node_callback(spec, node, status, payload)

        dag_result = execute_dag(
            nodes,
            edges,
            _default_node_runner,
            is_cancelled=_is_cancelled,
            on_node_event=_on_node_event,
        )

        duration_ms = max(1, int((time.monotonic() - started_monotonic) * 1000))
        node_results = dag_result.get("node_results", {})
        node_statuses = dag_result.get("node_statuses", {})
        total_extracted = sum(
            int(res.get("output_rows", 0))
            for n in nodes
            if n.category in ("source", "extract", "ingestion")
            for res in [node_results.get(n.id) or {}]
        )
        total_loaded = sum(
            int(res.get("output_rows", 0))
            for n in nodes
            if n.category in ("destination", "load", "sink", "output")
            for res in [node_results.get(n.id) or {}]
        )
        total_rejected = sum(int((res or {}).get("rejected_rows", 0)) for res in node_results.values())

        state.rows_extracted = total_extracted
        state.rows_loaded = total_loaded
        state.rows_rejected = total_rejected
        state.status = str(dag_result.get("status", "failed"))
        state.stage = "dag_completed" if state.status in ("succeeded", "partially_succeeded") else f"dag_{state.status}"
        if state.status == "failed":
            failed_id = dag_result.get("failed_node")
            err = (node_results.get(failed_id) or {}).get("error") if failed_id else "DAG node failed."
            state.error_code = "DAG_NODE_FAILED"
            state.error_message = str(err)
        elif state.status == "cancelled":
            state.error_code = "EXECUTION_CANCELLED"
            state.error_message = f"Execution '{spec.execution_code}' was cancelled."

        state.metrics = {
            "sourceRowCount": total_extracted,
            "extractedRowCount": total_extracted,
            "stagedRowCount": total_extracted,
            "transformedRowCount": max(0, total_extracted - total_rejected),
            "insertedRowCount": total_loaded,
            "rejectedRowCount": total_rejected,
            "durationMs": duration_ms,
            "rowsPerSecond": round(total_extracted / (duration_ms / 1000.0), 2),
            "dagStageCount": int(dag_result.get("stage_count", 0)),
            "dagStagesExecuted": int(dag_result.get("stages_executed", 0)),
            "dagNodeStatuses": node_statuses,
        }
        self._set_state(state)
        return state

    def execute(self, spec: ExecutionSpec, *, retry_number: int = 0) -> ExecutionState:
        started_monotonic = time.monotonic()
        with self._lock:
            self._specs[spec.execution_code] = spec
            self._cancel_flags.discard(spec.execution_code)
        try:
            self._state_store.save_spec(spec.execution_code, self._spec_to_safe_dict(spec))
        except Exception:
            pass

        state = ExecutionState(
            execution_code=spec.execution_code,
            worker_id=self._settings.worker_id,
            status="running",
            stage="validating",
            retry_number=retry_number,
            watermark_before=spec.watermark_before,
        )
        self._set_state(state)
        self._emit_log(
            spec.execution_code,
            "INFO",
            "EXECUTION_STARTED",
            f"Starting {spec.extraction_strategy} -> {spec.load_strategy} run for pipeline #{spec.pipeline_id}.",
            metadata={"tenant_id": spec.tenant_id, "dry_run": spec.dry_run, "retry_number": retry_number},
        )

        # If a real DAG snapshot with nodes is present, validate and execute the actual DAG graph.
        if isinstance(spec.dag, dict) and spec.dag.get("nodes"):
            try:
                return self._execute_dag_spec(spec, state, started_monotonic)
            except ExecutionCancelledError as exc:
                state.status = "cancelled"
                state.stage = "cancelled"
                state.error_code = exc.error_code
                state.error_message = str(exc)
                state.watermark_after = spec.watermark_before
                self._set_state(state)
                self._emit_log(spec.execution_code, "WARNING", exc.error_code, str(exc))
                return state
            except Exception as exc:
                state.status = "failed"
                state.stage = "dag_failed"
                state.error_code = "DAG_VALIDATION_OR_EXECUTION_ERROR"
                state.error_message = str(exc)
                state.watermark_after = spec.watermark_before
                self._set_state(state)
                self._emit_log(spec.execution_code, "ERROR", state.error_code, str(exc))
                return state

        try:
            # 1. Validate declarative metadata before locking or opening external connections.
            validate_transform_steps(spec.transforms)
            plan = build_extraction_plan(
                strategy=spec.extraction_strategy,
                source_table=spec.source_table,
                watermark_column=spec.watermark_column,
                primary_key_column=spec.primary_key_column,
                partition_column=spec.partition_column,
                watermark_before=spec.watermark_before,
                watermark_end=spec.watermark_end,
                key_range_start=spec.key_range_start,
                key_range_end=spec.key_range_end,
                window_start=spec.window_start,
                window_end=spec.window_end,
                overlap_minutes=spec.overlap_minutes,
                custom_query=spec.custom_query,
            )
            adaptive_batch_size = compute_adaptive_batch_size(
                spec.batch_size,
                memory_budget_mb=self._settings.memory_budget_mb,
                min_batch_size=self._settings.min_batch_size,
                max_batch_size=self._settings.max_batch_size,
            )

            with ExecutionLock(
                self._settings.checkpoint_dir,
                spec.tenant_id,
                spec.pipeline_id,
                spec.execution_code,
                worker_id=self._settings.worker_id,
            ):
                checkpoint = (
                    self._checkpoints.load(spec.tenant_id, spec.pipeline_id, spec.execution_code)
                    if spec.resume_from_checkpoint
                    else None
                )
                if checkpoint is None:
                    checkpoint = ExecutionCheckpoint(
                        execution_code=spec.execution_code,
                        tenant_id=spec.tenant_id,
                        pipeline_id=spec.pipeline_id,
                        watermark_before=spec.watermark_before,
                    )
                checkpoint.mark_stage("validated")
                self._checkpoints.save(checkpoint)
                state.checkpoint_stages = list(checkpoint.completed_stages)

                resume_stage = determine_resume_stage(checkpoint)
                self._emit_log(
                    spec.execution_code,
                    "INFO",
                    "PLAN_VALIDATED",
                    f"Extraction plan validated; next stage='{resume_stage}', adaptive_batch_size={adaptive_batch_size}.",
                )

                if spec.dry_run:
                    duration_ms = int((time.monotonic() - started_monotonic) * 1000)
                    state.status = "succeeded"
                    state.stage = "dry_run_validated"
                    state.metrics = {
                        "adaptiveBatchSizeUsed": adaptive_batch_size,
                        "durationMs": duration_ms,
                    }
                    self._set_state(state)
                    self._emit_log(
                        spec.execution_code,
                        "INFO",
                        "DRY_RUN_COMPLETED",
                        "Dry-run validation succeeded without connecting to external systems.",
                        duration_ms=duration_ms,
                    )
                    return state

                if self._source_factory is None or self._dest_factory is None:
                    raise DependencyUnavailableError(
                        "Source and destination connector factories are not configured on this worker. "
                        "Configure SQL Server ADBC and ClickHouse connection environment variables."
                    )

                source_conn = self._source_factory(spec)
                dest_loader = self._dest_factory(spec)
                writer = ParquetBatchWriter(
                    storage_root=self._settings.parquet_storage_root,
                    tenant_id=spec.tenant_id,
                    pipeline_id=spec.pipeline_id,
                    execution_code=spec.execution_code,
                    compression=self._settings.parquet_compression,
                    max_file_mb=self._settings.parquet_max_file_mb,
                    require_pyarrow=self._require_pyarrow,
                )

                source_row_count: int | None = None
                watermark_candidate: Any | None = checkpoint.watermark_candidate
                extracted_rows = 0
                transformed_rows = 0
                rejected_rows = 0
                batch_number = 0

                try:
                    self._check_cancelled(spec.execution_code)
                    run_with_retry(
                        source_conn.connect,
                        max_retries=self._settings.max_retries,
                        base_delay_ms=self._settings.retry_base_delay_ms,
                        max_delay_ms=self._settings.retry_max_delay_ms,
                        sleep_fn=self._sleep_fn,
                        on_retry=lambda att, err, delay: self._emit_log(
                            spec.execution_code,
                            "WARNING",
                            "CONNECT_RETRY",
                            f"Source connect retry #{att} after {delay}ms: {err}",
                        ),
                    )
                    if isinstance(source_conn, RowCountCapability) and not spec.custom_query:
                        try:
                            source_row_count = source_conn.count_query_rows(
                                plan.count_where_sql,
                                spec.source_table,
                                plan.count_params,
                            )
                        except Exception:
                            source_row_count = None

                    # Derive watermark_candidate strictly from extracted batches to avoid
                    # advancing past concurrent writes that arrived after the query snapshot.

                    # 2. Extract -> landing Parquet -> transform -> quarantine rejected rows
                    state.stage = "extracting"
                    self._set_state(state)
                    for raw_batch in source_conn.stream_batches(plan.query, adaptive_batch_size, plan.params):
                        self._check_cancelled(spec.execution_code)
                        batch_number += 1
                        row_count = _batch_row_count(raw_batch)
                        if row_count == 0:
                            continue
                        extracted_rows += row_count
                        writer.write_batch("landing", raw_batch)

                        if spec.watermark_column:
                            batch_wm = _extract_batch_max_watermark(raw_batch, spec.watermark_column)
                            if batch_wm is not None and (
                                watermark_candidate is None or str(batch_wm) > str(watermark_candidate)
                            ):
                                watermark_candidate = str(batch_wm)

                        t_result = apply_transforms(raw_batch, spec.transforms)
                        transformed_rows += t_result.valid_rows
                        rejected_rows += t_result.rejected_rows
                        if t_result.valid_rows > 0:
                            writer.write_batch("transformed", t_result.valid_batch)
                        if t_result.rejected_rows > 0 and t_result.rejected_batch is not None:
                            writer.write_batch("rejected", t_result.rejected_batch)

                        checkpoint.last_completed_batch = batch_number
                        checkpoint.rows_extracted = extracted_rows
                        checkpoint.rows_transformed = transformed_rows
                        checkpoint.rows_rejected = rejected_rows
                        checkpoint.watermark_candidate = (
                            str(watermark_candidate) if watermark_candidate is not None else None
                        )
                        self._checkpoints.save(checkpoint)
                        self._emit_log(
                            spec.execution_code,
                            "INFO",
                            "BATCH_PROCESSED",
                            f"Batch #{batch_number}: extracted={row_count}, valid={t_result.valid_rows}, rejected={t_result.rejected_rows}.",
                            batch_number=batch_number,
                            rows_processed=row_count,
                        )

                    manifest_path = writer.finalize_manifest()
                    checkpoint.manifest_path = str(manifest_path)
                    checkpoint.mark_stage("extracted")
                    checkpoint.mark_stage("transformed")
                    self._checkpoints.save(checkpoint)
                    state.rows_extracted = extracted_rows
                    state.rows_rejected = rejected_rows
                    state.checkpoint_stages = list(checkpoint.completed_stages)

                    # 3. Load into destination analytical warehouse (ClickHouse)
                    self._check_cancelled(spec.execution_code)
                    state.stage = "loading"
                    self._set_state(state)

                    def _do_load() -> dict[str, Any]:
                        dest_loader.connect()
                        return dest_loader.load_batches(
                            spec.destination_table,
                            writer.iter_layer_batches("transformed"),
                            strategy=spec.load_strategy,
                            execution_code=spec.execution_code,
                            partition_column=spec.partition_column,
                            window_start=spec.window_start,
                            window_end=spec.window_end,
                            key_columns=[spec.primary_key_column] if spec.primary_key_column else None,
                        )

                    load_summary = run_with_retry(
                        _do_load,
                        max_retries=self._settings.max_retries,
                        base_delay_ms=self._settings.retry_base_delay_ms,
                        max_delay_ms=self._settings.retry_max_delay_ms,
                        sleep_fn=self._sleep_fn,
                        on_retry=lambda att, err, delay: self._emit_log(
                            spec.execution_code,
                            "WARNING",
                            "LOAD_RETRY",
                            f"ClickHouse load retry #{att} after {delay}ms: {err}",
                        ),
                    )
                    loaded_rows = int(load_summary.get("rows_loaded", 0))
                    checkpoint.rows_loaded = loaded_rows
                    checkpoint.mark_stage("loaded")
                    self._checkpoints.save(checkpoint)
                    state.rows_loaded = loaded_rows

                    # 4. Reconcile counts before approving watermark advancement
                    state.stage = "reconciling"
                    self._set_state(state)
                    recon = reconcile_counts(
                        source_count=source_row_count,
                        extracted_count=extracted_rows,
                        loaded_count=loaded_rows,
                        rejected_count=rejected_rows,
                        tolerance_rows=spec.tolerance_rows,
                    )
                    state.reconciliation = recon
                    if not recon.passed:
                        raise ReconciliationError("; ".join(recon.notes))

                    checkpoint.mark_stage("reconciled")

                    # 5. Monotonic watermark commit guard
                    approved, reason = can_commit_watermark(
                        execution_status="succeeded",
                        reconciliation=recon,
                        watermark_before=spec.watermark_before,
                        watermark_candidate=watermark_candidate,
                        rows_extracted=extracted_rows,
                    )
                    if approved:
                        checkpoint.watermark_committed = True
                        checkpoint.mark_stage("watermark_committed")
                        state.watermark_after = str(watermark_candidate)
                        self._emit_log(
                            spec.execution_code,
                            "INFO",
                            "WATERMARK_COMMITTED",
                            f"Committed watermark '{state.watermark_after}'.",
                        )
                    else:
                        state.watermark_after = spec.watermark_before
                        self._emit_log(
                            spec.execution_code,
                            "INFO",
                            "WATERMARK_UNCHANGED",
                            reason,
                        )
                    self._checkpoints.save(checkpoint)

                    duration_ms = max(1, int((time.monotonic() - started_monotonic) * 1000))
                    rps = round(extracted_rows / (duration_ms / 1000.0), 2)
                    state.status = "succeeded"
                    state.stage = "completed"
                    state.checkpoint_stages = list(checkpoint.completed_stages)
                    state.metrics = {
                        "sourceRowCount": recon.source_count,
                        "extractedRowCount": extracted_rows,
                        "stagedRowCount": extracted_rows,
                        "transformedRowCount": transformed_rows,
                        "insertedRowCount": loaded_rows,
                        "updatedRowCount": 0,
                        "deletedRowCount": 0,
                        "rejectedRowCount": rejected_rows,
                        "parquetFileCount": len(writer.manifest.files),
                        "parquetTotalBytes": writer.manifest.total_bytes,
                        "durationMs": duration_ms,
                        "rowsPerSecond": rps,
                        "adaptiveBatchSizeUsed": adaptive_batch_size,
                    }
                    self._set_state(state)

                    if spec.cleanup_on_success:
                        cleanup_execution_storage(
                            self._settings.parquet_storage_root,
                            spec.tenant_id,
                            spec.pipeline_id,
                            spec.execution_code,
                            execution_status="succeeded",
                            keep_manifest=True,
                        )

                    self._emit_log(
                        spec.execution_code,
                        "INFO",
                        "EXECUTION_SUCCEEDED",
                        f"Execution completed: extracted={extracted_rows}, loaded={loaded_rows}, rejected={rejected_rows}.",
                        duration_ms=duration_ms,
                        rows_processed=loaded_rows,
                    )
                    return state
                finally:
                    try:
                        source_conn.disconnect()
                    except Exception:
                        pass
                    try:
                        dest_loader.disconnect()
                    except Exception:
                        pass

        except ExecutionCancelledError as exc:
            state.status = "cancelled"
            state.stage = "cancelled"
            state.error_code = exc.error_code
            state.error_message = str(exc)
            # Watermark is intentionally never committed on cancellation.
            state.watermark_after = spec.watermark_before
            self._set_state(state)
            self._emit_log(spec.execution_code, "WARNING", exc.error_code, str(exc))
            return state
        except EtlError as exc:
            state.status = "failed"
            state.stage = "failed"
            state.error_code = exc.error_code
            state.error_message = str(exc)
            # Preserve Parquet artifacts & checkpoints for forensic debugging/recovery.
            state.watermark_after = spec.watermark_before
            self._set_state(state)
            self._emit_log(spec.execution_code, "ERROR", exc.error_code, str(exc))
            return state
        except Exception as exc:
            state.status = "failed"
            state.stage = "failed"
            state.error_code = "UNEXPECTED_ENGINE_ERROR"
            state.error_message = str(exc)
            state.watermark_after = spec.watermark_before
            self._set_state(state)
            self._emit_log(spec.execution_code, "CRITICAL", "UNEXPECTED_ENGINE_ERROR", str(exc))
            return state
