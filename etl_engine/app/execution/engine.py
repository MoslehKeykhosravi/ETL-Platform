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
from ..storage.parquet_store import ParquetBatchWriter, cleanup_execution_storage
from ..transformation.polars_runner import TransformStep, apply_transforms, validate_transform_steps
from .callback_client import emit_execution_event
from .checkpoints import CheckpointStore, ExecutionCheckpoint, ExecutionLock, determine_resume_stage
from .retry import run_with_retry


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
        self._lock = threading.Lock()
        self._states: dict[str, ExecutionState] = {}
        self._specs: dict[str, ExecutionSpec] = {}
        self._logs: dict[str, list[StructuredLogEvent]] = {}
        self._cancel_flags: set[str] = set()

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
        event = StructuredLogEvent(
            timestamp=_utc_now_iso(),
            execution_code=execution_code,
            level=level,
            event_code=event_code,
            message=message,
            batch_number=batch_number,
            rows_processed=rows_processed,
            duration_ms=duration_ms,
            metadata=metadata or {},
        )
        with self._lock:
            self._logs.setdefault(execution_code, []).append(event)
            spec = self._specs.get(execution_code)
        if spec and spec.callback_url:
            emit_execution_event(
                spec.callback_url,
                spec.callback_token or self._settings.worker_api_token,
                {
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
                        "metadata": metadata or {},
                    },
                },
                trace_id=spec.trace_id,
            )

    def _set_state(self, state: ExecutionState) -> None:
        state.updated_at = _utc_now_iso()
        with self._lock:
            self._states[state.execution_code] = state
            spec = self._specs.get(state.execution_code)
        if spec and spec.callback_url:
            emit_execution_event(
                spec.callback_url,
                spec.callback_token or self._settings.worker_api_token,
                {
                    "workerId": state.worker_id,
                    "status": state.status,
                    "stage": state.stage,
                    "rowsExtracted": state.rows_extracted,
                    "rowsLoaded": state.rows_loaded,
                    "rowsRejected": state.rows_rejected,
                    "errorMessage": state.error_message,
                    "traceId": spec.trace_id,
                    "pipelineVersion": spec.pipeline_version_number,
                },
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
        self._emit_log(execution_code, "WARNING", "CANCEL_REQUESTED", "Cancellation flag recorded.")
        return state

    def get_state(self, execution_code: str) -> ExecutionState | None:
        with self._lock:
            return self._states.get(execution_code)

    def get_spec(self, execution_code: str) -> ExecutionSpec | None:
        with self._lock:
            return self._specs.get(execution_code)

    def get_logs(self, execution_code: str) -> list[StructuredLogEvent]:
        with self._lock:
            return list(self._logs.get(execution_code, []))

    def execute(self, spec: ExecutionSpec, *, retry_number: int = 0) -> ExecutionState:
        started_monotonic = time.monotonic()
        with self._lock:
            self._specs[spec.execution_code] = spec
            self._cancel_flags.discard(spec.execution_code)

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
