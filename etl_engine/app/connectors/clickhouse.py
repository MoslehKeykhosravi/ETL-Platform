from __future__ import annotations

import hashlib
import os
import re
from dataclasses import dataclass, field
from typing import Any, Callable, Iterator

from ..exceptions import (
    DependencyUnavailableError,
    ExecutionCancelledError,
    PermanentConfigurationError,
    TransientConnectorError,
)
from ..security import (
    quote_clickhouse_column,
    quote_clickhouse_identifier,
    validate_path_segment,
)

_SAFE_PARTITION_KEY_RE = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
_SAFE_TYPE_RE = re.compile(r"^[A-Za-z0-9_(),\s'\"-]+$")
_TRANSIENT_CH_MARKERS = (
    "timeout",
    "timed out",
    "connection reset",
    "broken pipe",
    "temporarily unavailable",
    "too many simultaneous queries",
    "network",
    "socket",
)


def _ch_type_for_value(value: Any) -> str:
    if isinstance(value, bool):
        return "Nullable(UInt8)"
    if isinstance(value, int) and not isinstance(value, bool):
        return "Nullable(Int64)"
    if isinstance(value, float):
        return "Nullable(Float64)"
    return "Nullable(String)"


def _infer_schema_spec(batch: Any) -> dict[str, str]:
    rows: list[dict[str, Any]] = []
    if hasattr(batch, "to_pylist"):
        rows = list(batch.to_pylist())
    elif isinstance(batch, list):
        rows = [row for row in batch if isinstance(row, dict)]
    if not rows:
        raise PermanentConfigurationError("Cannot create ClickHouse destination table from an empty batch.")
    schema: dict[str, str] = {}
    for column in rows[0].keys():
        sample = next((row.get(column) for row in rows if row.get(column) is not None), None)
        schema[str(column)] = _ch_type_for_value(sample)
    return schema


def _classify_ch_error(exc: Exception) -> Exception:
    if isinstance(
        exc,
        (
            ExecutionCancelledError,
            PermanentConfigurationError,
            DependencyUnavailableError,
            TransientConnectorError,
        ),
    ):
        return exc
    msg = str(exc)
    if any(marker in msg.lower() for marker in _TRANSIENT_CH_MARKERS):
        return TransientConnectorError(f"Transient ClickHouse error: {msg}")
    return PermanentConfigurationError(f"ClickHouse error: {msg}")


@dataclass(frozen=True)
class ClickHouseConfig:
    """ClickHouse connection config resolving credentials from in-memory envelope or env prefix."""

    env_prefix: str = "CLICKHOUSE"
    connect_timeout_seconds: int = 15
    send_receive_timeout_seconds: int = 300
    # In-memory only credentials decrypted from control-plane envelope; never logged or persisted.
    override_params: dict[str, Any] | None = None

    def resolve_params(self, env_getter: Callable[[str], str | None] = os.getenv) -> dict[str, Any]:
        if self.override_params is not None:
            host = str(self.override_params.get("host") or "").strip()
            if not host:
                raise PermanentConfigurationError(
                    "ClickHouse tenant credential envelope is missing 'host'."
                )
            try:
                port = int(self.override_params.get("port") or 8123)
            except (TypeError, ValueError) as exc:
                raise PermanentConfigurationError(
                    f"Invalid ClickHouse port in tenant credentials: '{self.override_params.get('port')}'."
                ) from exc
            secure = bool(self.override_params.get("sslEnabled", self.override_params.get("secure", False)))
            # Port 8123 is ClickHouse HTTP; 8443 is the TLS HTTP port. A generic SSL default
            # must not force HTTPS against a plaintext 8123 listener.
            if port == 8123:
                secure = False
            elif port == 8443:
                secure = True
            return {
                "host": host,
                "port": port,
                "username": str(self.override_params.get("username") or "default").strip(),
                "password": str(self.override_params.get("password") or ""),
                "database": str(self.override_params.get("databaseName") or self.override_params.get("database") or "default").strip(),
                "secure": secure,
                "connect_timeout": self.connect_timeout_seconds,
                "send_receive_timeout": self.send_receive_timeout_seconds,
            }

        prefix = self.env_prefix.strip().rstrip("_")
        host = env_getter(f"{prefix}_HOST")
        if not host or not host.strip():
            raise PermanentConfigurationError(
                f"ClickHouse host environment variable '{prefix}_HOST' is not set."
            )
        port_raw = env_getter(f"{prefix}_PORT") or "8123"
        try:
            port = int(port_raw)
        except ValueError as exc:
            raise PermanentConfigurationError(
                f"Invalid integer value for '{prefix}_PORT': '{port_raw}'."
            ) from exc
        secure = (env_getter(f"{prefix}_SECURE") or "false").lower() in ("1", "true", "yes")
        return {
            "host": host.strip(),
            "port": port,
            "username": (env_getter(f"{prefix}_USER") or "default").strip(),
            "password": env_getter(f"{prefix}_PASSWORD") or "",
            "database": (env_getter(f"{prefix}_DATABASE") or "default").strip(),
            "secure": secure,
            "connect_timeout": self.connect_timeout_seconds,
            "send_receive_timeout": self.send_receive_timeout_seconds,
        }


@dataclass(frozen=True)
class ClickHouseLoadPlan:
    """Explicit, ClickHouse-native load plan avoiding relational row-delete anti-patterns."""

    strategy: str
    target_table: str
    staging_table: str | None
    pre_statements: list[str] = field(default_factory=list)
    insert_target: str = ""
    post_statements: list[str] = field(default_factory=list)
    cleanup_statements: list[str] = field(default_factory=list)
    requires_replacing_merge_tree: bool = False
    semantic_notes: list[str] = field(default_factory=list)


DELIVERY_GUARANTEES: dict[str, str] = {
    "append": "at_least_once_with_dedup_token",
    "truncate_reload": "effectively_once_atomic_swap",
    "replace": "effectively_once_atomic_swap",
    "partition_replace": "effectively_once_partition_replace",
    "time_window_replace": "effectively_once_partition_replace",
    "upsert": "at_least_once_write_effectively_once_read_replacing_merge_tree",
    "merge": "at_least_once_write_effectively_once_read_replacing_merge_tree",
    "scd1": "at_least_once_write_effectively_once_read_replacing_merge_tree",
    "scd2": "at_least_once_versioned_history_append",
}


def compute_destination_idempotency_key(
    *,
    execution_code: str,
    pipeline_version: int = 1,
    target_table: str,
    batch_index: int,
    partition_or_checkpoint: str = "",
) -> str:
    """Derive a deterministic ClickHouse insert_deduplication_token for safe retries."""
    raw = f"{execution_code}|v{int(pipeline_version)}|{target_table}|b{int(batch_index)}|{partition_or_checkpoint}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:48]


def _derive_partition_id(window_start: str) -> str:
    # ClickHouse YYYYMM partition id derived safely from ISO date/timestamp.
    digits = re.sub(r"[^0-9]", "", window_start)
    if len(digits) < 6:
        raise PermanentConfigurationError(
            f"Cannot derive partition id from windowStart '{window_start}'; expected ISO date (YYYY-MM-DD)."
        )
    part_id = digits[:6]
    if not _SAFE_PARTITION_KEY_RE.match(part_id):
        raise PermanentConfigurationError(f"Unsafe partition id derived: '{part_id}'.")
    return part_id


def build_load_plan(
    *,
    qualified_table: str,
    strategy: str,
    execution_code: str,
    partition_column: str | None = None,
    window_start: str | None = None,
    window_end: str | None = None,
) -> ClickHouseLoadPlan:
    """Build safe, atomic ClickHouse DDL/swap plans for every supported ETL load strategy."""
    safe_exec = validate_path_segment(execution_code, "execution_code").replace("-", "_")
    target_quoted = quote_clickhouse_identifier(qualified_table)
    raw_table = qualified_table.strip().split(".")[-1]
    raw_db = qualified_table.strip().split(".")[0] if "." in qualified_table.strip() else ""
    staging_raw = f"{raw_db}._stg_{raw_table}_{safe_exec}" if raw_db else f"_stg_{raw_table}_{safe_exec}"
    staging_quoted = quote_clickhouse_identifier(staging_raw)

    if strategy == "append":
        return ClickHouseLoadPlan(
            strategy=strategy,
            target_table=qualified_table,
            staging_table=None,
            insert_target=qualified_table,
            semantic_notes=["Direct append into MergeTree destination; caller must guarantee idempotent batches."],
        )

    if strategy in ("truncate_reload", "replace"):
        return ClickHouseLoadPlan(
            strategy=strategy,
            target_table=qualified_table,
            staging_table=staging_raw,
            pre_statements=[
                f"DROP TABLE IF EXISTS {staging_quoted}",
                f"CREATE TABLE {staging_quoted} AS {target_quoted}",
            ],
            insert_target=staging_raw,
            post_statements=[
                f"EXCHANGE TABLES {target_quoted} AND {staging_quoted}",
            ],
            cleanup_statements=[f"DROP TABLE IF EXISTS {staging_quoted}"],
            semantic_notes=[
                "Zero-downtime atomic swap via EXCHANGE TABLES; readers never observe a truncated table."
            ],
        )

    if strategy in ("partition_replace", "time_window_replace"):
        if not window_start:
            raise PermanentConfigurationError(
                f"Load strategy '{strategy}' requires window_start to compute the target ClickHouse partition."
            )
        partition_id = _derive_partition_id(window_start)
        notes = [
            f"Atomic partition replacement for partition '{partition_id}' using staging table and REPLACE PARTITION."
        ]
        if partition_column:
            quote_clickhouse_column(partition_column)
            notes.append(f"Partitioned on column '{partition_column}'.")
        if window_end:
            notes.append(f"Reload window bounded: {window_start} -> {window_end}.")
        return ClickHouseLoadPlan(
            strategy=strategy,
            target_table=qualified_table,
            staging_table=staging_raw,
            pre_statements=[
                f"DROP TABLE IF EXISTS {staging_quoted}",
                f"CREATE TABLE {staging_quoted} AS {target_quoted}",
            ],
            insert_target=staging_raw,
            post_statements=[
                f"ALTER TABLE {target_quoted} REPLACE PARTITION '{partition_id}' FROM {staging_quoted}",
            ],
            cleanup_statements=[f"DROP TABLE IF EXISTS {staging_quoted}"],
            semantic_notes=notes,
        )

    if strategy in ("upsert", "merge", "scd1"):
        return ClickHouseLoadPlan(
            strategy=strategy,
            target_table=qualified_table,
            staging_table=staging_raw,
            pre_statements=[
                f"DROP TABLE IF EXISTS {staging_quoted}",
                f"CREATE TABLE {staging_quoted} AS {target_quoted}",
            ],
            insert_target=staging_raw,
            post_statements=[
                f"INSERT INTO {target_quoted} SELECT * FROM {staging_quoted}",
            ],
            cleanup_statements=[f"DROP TABLE IF EXISTS {staging_quoted}"],
            requires_replacing_merge_tree=True,
            semantic_notes=[
                "ClickHouse performs asynchronous background deduplication via ReplacingMergeTree(version_col). "
                "Query with FINAL or argMax() when strict read-after-write uniqueness is required."
            ],
        )

    if strategy == "scd2":
        return ClickHouseLoadPlan(
            strategy=strategy,
            target_table=qualified_table,
            staging_table=staging_raw,
            pre_statements=[
                f"DROP TABLE IF EXISTS {staging_quoted}",
                f"CREATE TABLE {staging_quoted} AS {target_quoted}",
            ],
            insert_target=staging_raw,
            post_statements=[
                f"INSERT INTO {target_quoted} SELECT * FROM {staging_quoted}",
            ],
            cleanup_statements=[f"DROP TABLE IF EXISTS {staging_quoted}"],
            requires_replacing_merge_tree=True,
            semantic_notes=[
                "SCD2 in ClickHouse appends versioned history rows (valid_from, valid_to, is_current, row_hash) "
                "rather than issuing synchronous row-level UPDATE statements."
            ],
        )

    raise PermanentConfigurationError(f"Unsupported ClickHouse load strategy '{strategy}'.")


class ClickHouseLoader:
    """ClickHouse analytical loader using clickhouse-connect with staging-table atomicity."""

    def __init__(
        self,
        config: ClickHouseConfig,
        *,
        client: Any | None = None,
        client_factory: Callable[..., Any] | None = None,
        env_getter: Callable[[str], str | None] = os.getenv,
    ) -> None:
        self._config = config
        self._env_getter = env_getter
        self._client = client
        self._client_factory = client_factory

    def connect(self) -> None:
        if self._client is not None:
            return
        params = self._config.resolve_params(self._env_getter)
        factory = self._client_factory
        if factory is None:
            try:
                import clickhouse_connect  # type: ignore[import-not-found]
                factory = clickhouse_connect.get_client
            except ImportError as exc:
                raise DependencyUnavailableError(
                    "Package 'clickhouse-connect' is not installed in this Python runtime."
                ) from exc
        try:
            self._client = factory(**params)
        except Exception as exc:
            raise _classify_ch_error(exc) from exc

    def disconnect(self) -> None:
        if self._client is None:
            return
        try:
            if hasattr(self._client, "close"):
                self._client.close()
        finally:
            self._client = None

    def _require_client(self) -> Any:
        if self._client is None:
            self.connect()
        return self._client

    def test_connection(self) -> tuple[bool, str]:
        try:
            result = self._require_client().query("SELECT 1")
            rows = getattr(result, "result_rows", [])
            if rows and rows[0][0] == 1:
                return True, "ClickHouse connection verified."
            return False, "Unexpected response from ClickHouse health probe."
        except Exception as exc:
            return False, str(exc)

    def _table_exists(self, qualified_table: str) -> bool:
        table_quoted = quote_clickhouse_identifier(qualified_table)
        try:
            result = self._require_client().query(f"EXISTS TABLE {table_quoted}")
            rows = getattr(result, "result_rows", [])
            return bool(rows and int(rows[0][0]) == 1)
        except Exception as exc:
            raise _classify_ch_error(exc) from exc

    def ensure_destination_table(
        self,
        qualified_table: str,
        schema_spec: dict[str, str],
        order_by: list[str] | None = None,
        *,
        engine: str = "MergeTree()",
        partition_by: str | None = None,
    ) -> None:
        if not schema_spec:
            raise PermanentConfigurationError("schema_spec cannot be empty when creating destination table.")
        table_quoted = quote_clickhouse_identifier(qualified_table)
        cols: list[str] = []
        for col_name, ch_type in schema_spec.items():
            if not _SAFE_TYPE_RE.match(ch_type):
                raise PermanentConfigurationError(f"Unsafe ClickHouse column type '{ch_type}'.")
            cols.append(f"{quote_clickhouse_column(col_name)} {ch_type}")
        order_cols = (
            ", ".join(quote_clickhouse_column(col) for col in order_by)
            if order_by
            else "tuple()"
        )
        partition_clause = (
            f" PARTITION BY toYYYYMM({quote_clickhouse_column(partition_by)})"
            if partition_by
            else ""
        )
        ddl = (
            f"CREATE TABLE IF NOT EXISTS {table_quoted} ({', '.join(cols)}) "
            f"ENGINE = {engine}{partition_clause} ORDER BY ({order_cols})"
        )
        try:
            self._require_client().command(ddl)
        except Exception as exc:
            raise _classify_ch_error(exc) from exc

    def _insert_batch(
        self,
        table: str,
        batch: Any,
        *,
        deduplication_token: str | None = None,
    ) -> int:
        client = self._require_client()
        settings = {"insert_deduplication_token": deduplication_token} if deduplication_token else None
        if hasattr(batch, "num_rows"):
            row_count = int(batch.num_rows)
            if row_count == 0:
                return 0
            if hasattr(client, "insert_arrow"):
                try:
                    if settings:
                        client.insert_arrow(table, batch, settings=settings)
                    else:
                        client.insert_arrow(table, batch)
                except TypeError:
                    client.insert_arrow(table, batch)
            else:
                columns = list(batch.column_names)
                rows = batch.to_pylist()
                try:
                    if settings:
                        client.insert(table, [[r[c] for c in columns] for r in rows], column_names=columns, settings=settings)
                    else:
                        client.insert(table, [[r[c] for c in columns] for r in rows], column_names=columns)
                except TypeError:
                    client.insert(table, [[r[c] for c in columns] for r in rows], column_names=columns)
            return row_count
        if isinstance(batch, list):
            if not batch:
                return 0
            if isinstance(batch[0], dict):
                columns = list(batch[0].keys())
                payload = [[row.get(c) for c in columns] for row in batch]
                try:
                    if settings:
                        client.insert(table, payload, column_names=columns, settings=settings)
                    else:
                        client.insert(table, payload, column_names=columns)
                except TypeError:
                    client.insert(table, payload, column_names=columns)
                return len(batch)
            raise PermanentConfigurationError("Unsupported list batch item type for ClickHouseLoader.")
        raise PermanentConfigurationError(f"Unsupported batch type for ClickHouseLoader: {type(batch).__name__}.")

    def load_batches(
        self,
        qualified_table: str,
        batches: Iterator[Any],
        *,
        strategy: str,
        execution_code: str,
        pipeline_version: int = 1,
        partition_column: str | None = None,
        window_start: str | None = None,
        window_end: str | None = None,
        key_columns: list[str] | None = None,
        checkpoint_id: str = "",
        cancel_check: Callable[[], None] | None = None,
    ) -> dict[str, Any]:
        _ = key_columns  # Preserved for ReplacingMergeTree validation extensions.
        plan = build_load_plan(
            qualified_table=qualified_table,
            strategy=strategy,
            execution_code=execution_code,
            partition_column=partition_column,
            window_start=window_start,
            window_end=window_end,
        )
        client = self._require_client()
        inserted = 0
        dedup_tokens: list[str] = []
        pending_first_batch: Any | None = None
        batches_iter = iter(batches)
        try:
            if not self._table_exists(qualified_table):
                try:
                    pending_first_batch = next(batches_iter)
                except StopIteration:
                    pending_first_batch = None
                if pending_first_batch is not None:
                    self.ensure_destination_table(
                        qualified_table,
                        _infer_schema_spec(pending_first_batch),
                    )
            for stmt in plan.pre_statements:
                if cancel_check:
                    cancel_check()
                client.command(stmt)
            def _batches_with_pending() -> Iterator[Any]:
                if pending_first_batch is not None:
                    yield pending_first_batch
                yield from batches_iter
            for batch_idx, batch in enumerate(_batches_with_pending()):
                if cancel_check:
                    cancel_check()
                token = compute_destination_idempotency_key(
                    execution_code=execution_code,
                    pipeline_version=pipeline_version,
                    target_table=plan.target_table,
                    batch_index=batch_idx,
                    partition_or_checkpoint=checkpoint_id or window_start or "",
                )
                inserted += self._insert_batch(plan.insert_target, batch, deduplication_token=token)
                dedup_tokens.append(token)
            if cancel_check:
                cancel_check()
            for stmt in plan.post_statements:
                client.command(stmt)
            return {
                "strategy": plan.strategy,
                "target_table": plan.target_table,
                "staging_table": plan.staging_table,
                "rows_loaded": inserted,
                "batches_loaded": len(dedup_tokens),
                "delivery_guarantee": DELIVERY_GUARANTEES.get(plan.strategy, "at_least_once"),
                "deduplication_tokens_count": len(dedup_tokens),
                "requires_replacing_merge_tree": plan.requires_replacing_merge_tree,
                "semantic_notes": plan.semantic_notes,
            }
        except Exception as exc:
            raise _classify_ch_error(exc) from exc
        finally:
            for stmt in plan.cleanup_statements:
                try:
                    client.command(stmt)
                except Exception:
                    # Best-effort staging cleanup; never mask original execution failure.
                    pass
