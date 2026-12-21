from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Sequence

from ..exceptions import PermanentConfigurationError
from ..security import (
    assert_read_only_select,
    quote_sqlserver_column,
    quote_sqlserver_identifier,
)

SUPPORTED_STRATEGIES = {
    "full",
    "watermark",
    "composite_watermark",
    "key_range",
    "keyset_pagination",
    "time_window",
    "date_range",
    "historical_reload",
    "custom_sql",
    "cdc",
    "snapshot",
}


@dataclass(frozen=True)
class ExtractionPlan:
    """Parameterized extraction plan generated strictly from pipeline metadata."""

    strategy: str
    source_table: str
    query: str
    count_where_sql: str
    params: tuple[Any, ...] = ()
    count_params: tuple[Any, ...] = ()
    watermark_column: str | None = None
    primary_key_column: str | None = None
    effective_window_start: str | None = None
    effective_window_end: str | None = None
    notes: list[str] = field(default_factory=list)


def compute_adaptive_batch_size(
    configured_batch_size: int,
    *,
    avg_row_bytes: int = 512,
    memory_budget_mb: int = 1024,
    min_batch_size: int = 2000,
    max_batch_size: int = 250000,
    safety_factor: float = 0.25,
) -> int:
    """Compute a memory-safe Arrow batch size capped by worker memory budget."""
    if configured_batch_size <= 0:
        raise PermanentConfigurationError("configured_batch_size must be positive.")
    if avg_row_bytes <= 0:
        avg_row_bytes = 512
    if memory_budget_mb <= 0:
        raise PermanentConfigurationError("memory_budget_mb must be positive.")
    budget_bytes = int(memory_budget_mb * 1024 * 1024 * safety_factor)
    memory_cap = max(min_batch_size, budget_bytes // avg_row_bytes)
    bounded = min(configured_batch_size, memory_cap, max_batch_size)
    return max(min_batch_size, bounded)


def _parse_iso_timestamp(value: str) -> datetime:
    normalized = value.strip()
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(normalized)
    except ValueError as exc:
        raise PermanentConfigurationError(
            f"Invalid ISO-8601 timestamp for extraction watermark/window: '{value}'."
        ) from exc
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def compute_overlap_start(watermark_before: str, overlap_minutes: int) -> str:
    """Subtract lookback overlap to capture late-arriving committed transactions."""
    if overlap_minutes < 0:
        raise PermanentConfigurationError("overlap_minutes cannot be negative.")
    dt = _parse_iso_timestamp(watermark_before)
    shifted = dt - timedelta(minutes=overlap_minutes)
    return shifted.isoformat().replace("+00:00", "Z")


def _select_clause(columns: Sequence[str] | None) -> str:
    if not columns:
        return "*"
    return ", ".join(quote_sqlserver_column(col) for col in columns)


def build_extraction_plan(
    *,
    strategy: str,
    source_table: str,
    watermark_column: str | None = None,
    primary_key_column: str | None = None,
    partition_column: str | None = None,
    watermark_before: str | None = None,
    watermark_end: str | None = None,
    key_range_start: int | None = None,
    key_range_end: int | None = None,
    window_start: str | None = None,
    window_end: str | None = None,
    overlap_minutes: int = 15,
    custom_query: str | None = None,
    columns: Sequence[str] | None = None,
) -> ExtractionPlan:
    """Generate parameterized read-only SQL Server extraction SQL from metadata."""
    if strategy not in SUPPORTED_STRATEGIES:
        raise PermanentConfigurationError(f"Unsupported extraction strategy '{strategy}'.")

    table_q = quote_sqlserver_identifier(source_table)
    select_list = _select_clause(columns)

    if custom_query and custom_query.strip():
        safe_custom = assert_read_only_select(custom_query)
        return ExtractionPlan(
            strategy=strategy,
            source_table=source_table,
            query=safe_custom,
            count_where_sql="",
            notes=[
                "Custom read-only SELECT/WITH query validated by security guard.",
                "Ensure downstream deduplication/idempotency matches custom query semantics.",
            ],
        )

    if strategy in ("full", "snapshot"):
        order_suffix = f" ORDER BY {quote_sqlserver_column(primary_key_column)}" if primary_key_column else ""
        notes = [
            f"{'Snapshot' if strategy == 'snapshot' else 'Full'} table scan extraction.",
        ]
        return ExtractionPlan(
            strategy=strategy,
            source_table=source_table,
            query=f"SELECT {select_list} FROM {table_q}{order_suffix}",
            count_where_sql="",
            primary_key_column=primary_key_column,
            notes=notes,
        )

    if strategy == "watermark":
        if not watermark_column:
            raise PermanentConfigurationError("Strategy 'watermark' requires watermark_column.")
        wm_q = quote_sqlserver_column(watermark_column)
        conditions: list[str] = []
        params: list[Any] = []
        effective_start: str | None = None
        if watermark_before:
            effective_start = (
                compute_overlap_start(watermark_before, overlap_minutes)
                if overlap_minutes > 0 and "T" in watermark_before
                else watermark_before
            )
            conditions.append(f"{wm_q} >= ?")
            params.append(effective_start)
        if watermark_end:
            conditions.append(f"{wm_q} <= ?")
            params.append(watermark_end)
        where_sql = " AND ".join(conditions)
        where_clause = f" WHERE {where_sql}" if where_sql else ""
        query = f"SELECT {select_list} FROM {table_q}{where_clause} ORDER BY {wm_q} ASC"
        return ExtractionPlan(
            strategy=strategy,
            source_table=source_table,
            query=query,
            count_where_sql=where_sql,
            params=tuple(params),
            count_params=tuple(params),
            watermark_column=watermark_column,
            primary_key_column=primary_key_column,
            effective_window_start=effective_start,
            effective_window_end=watermark_end,
            notes=[
                f"Watermark extraction uses {overlap_minutes}m lookback overlap to catch late-arriving writes.",
                "Watermark extraction does not detect hard DELETE statements on source rows.",
            ],
        )

    if strategy == "composite_watermark":
        if not watermark_column or not primary_key_column:
            raise PermanentConfigurationError(
                "Strategy 'composite_watermark' requires both watermark_column and primary_key_column."
            )
        wm_q = quote_sqlserver_column(watermark_column)
        pk_q = quote_sqlserver_column(primary_key_column)
        conditions = []
        params = []
        effective_start = None
        if watermark_before:
            effective_start = (
                compute_overlap_start(watermark_before, overlap_minutes)
                if overlap_minutes > 0 and "T" in watermark_before
                else watermark_before
            )
            if key_range_start is not None:
                conditions.append(f"({wm_q} > ? OR ({wm_q} = ? AND {pk_q} > ?))")
                params.extend([effective_start, effective_start, key_range_start])
            else:
                conditions.append(f"{wm_q} >= ?")
                params.append(effective_start)
        if watermark_end:
            conditions.append(f"{wm_q} <= ?")
            params.append(watermark_end)
        where_sql = " AND ".join(conditions)
        where_clause = f" WHERE {where_sql}" if where_sql else ""
        query = f"SELECT {select_list} FROM {table_q}{where_clause} ORDER BY {wm_q} ASC, {pk_q} ASC"
        return ExtractionPlan(
            strategy=strategy,
            source_table=source_table,
            query=query,
            count_where_sql=where_sql,
            params=tuple(params),
            count_params=tuple(params),
            watermark_column=watermark_column,
            primary_key_column=primary_key_column,
            effective_window_start=effective_start,
            effective_window_end=watermark_end,
            notes=[
                "Composite (watermark, primary_key) tie-breaker prevents skipped rows with identical timestamps.",
                "Composite watermark extraction does not detect hard DELETE statements on source rows.",
            ],
        )

    if strategy == "key_range":
        if not primary_key_column:
            raise PermanentConfigurationError("Strategy 'key_range' requires primary_key_column.")
        if key_range_start is None or key_range_end is None:
            raise PermanentConfigurationError(
                "Strategy 'key_range' requires key_range_start and key_range_end."
            )
        if key_range_start > key_range_end:
            raise PermanentConfigurationError("key_range_start cannot exceed key_range_end.")
        pk_q = quote_sqlserver_column(primary_key_column)
        where_sql = f"{pk_q} >= ? AND {pk_q} <= ?"
        params = (key_range_start, key_range_end)
        query = f"SELECT {select_list} FROM {table_q} WHERE {where_sql} ORDER BY {pk_q} ASC"
        return ExtractionPlan(
            strategy=strategy,
            source_table=source_table,
            query=query,
            count_where_sql=where_sql,
            params=params,
            count_params=params,
            primary_key_column=primary_key_column,
            notes=["Bounded numeric primary-key range partition extraction."],
        )

    if strategy == "keyset_pagination":
        if not primary_key_column:
            raise PermanentConfigurationError(
                "Strategy 'keyset_pagination' requires primary_key_column."
            )
        pk_q = quote_sqlserver_column(primary_key_column)
        conditions = []
        params = []
        if key_range_start is not None:
            conditions.append(f"{pk_q} > ?")
            params.append(key_range_start)
        if key_range_end is not None:
            conditions.append(f"{pk_q} <= ?")
            params.append(key_range_end)
        where_sql = " AND ".join(conditions)
        where_clause = f" WHERE {where_sql}" if where_sql else ""
        query = f"SELECT {select_list} FROM {table_q}{where_clause} ORDER BY {pk_q} ASC"
        return ExtractionPlan(
            strategy=strategy,
            source_table=source_table,
            query=query,
            count_where_sql=where_sql,
            params=tuple(params),
            count_params=tuple(params),
            primary_key_column=primary_key_column,
            notes=[
                "Low-impact keyset pagination avoids OFFSET scans and source-side CDC/triggers.",
            ],
        )

    if strategy in ("time_window", "date_range", "historical_reload"):
        window_col = partition_column or watermark_column
        if not window_col:
            raise PermanentConfigurationError(
                f"Strategy '{strategy}' requires partition_column or watermark_column."
            )
        if not window_start or not window_end:
            raise PermanentConfigurationError(
                f"Strategy '{strategy}' requires both window_start and window_end."
            )
        col_q = quote_sqlserver_column(window_col)
        where_sql = f"{col_q} >= ? AND {col_q} < ?"
        params = (window_start, window_end)
        query = f"SELECT {select_list} FROM {table_q} WHERE {where_sql} ORDER BY {col_q} ASC"
        return ExtractionPlan(
            strategy=strategy,
            source_table=source_table,
            query=query,
            count_where_sql=where_sql,
            params=params,
            count_params=params,
            watermark_column=window_col,
            effective_window_start=window_start,
            effective_window_end=window_end,
            notes=[
                f"Half-open window [{window_start}, {window_end}) prevents boundary double-counting.",
            ],
        )

    if strategy == "custom_sql":
        raise PermanentConfigurationError("Strategy 'custom_sql' requires a non-empty read-only custom_query.")

    # CDC metadata extraction strategy (reads change-tracking feed table or watermarked LSN window).
    lsn_col = watermark_column or "__$start_lsn"
    lsn_q = quote_sqlserver_column(lsn_col)
    conditions = []
    params = []
    if watermark_before:
        conditions.append(f"{lsn_q} > ?")
        params.append(watermark_before)
    if watermark_end:
        conditions.append(f"{lsn_q} <= ?")
        params.append(watermark_end)
    where_sql = " AND ".join(conditions)
    where_clause = f" WHERE {where_sql}" if where_sql else ""
    query = f"SELECT {select_list} FROM {table_q}{where_clause} ORDER BY {lsn_q} ASC"
    return ExtractionPlan(
        strategy=strategy,
        source_table=source_table,
        query=query,
        count_where_sql=where_sql,
        params=tuple(params),
        count_params=tuple(params),
        watermark_column=lsn_col,
        primary_key_column=primary_key_column,
        effective_window_start=watermark_before,
        effective_window_end=watermark_end,
        notes=[
            "CDC capture-table LSN scan; captures inserts, updates, and deletes when backed by SQL Server CDC feed."
        ],
    )


def deduplicate_overlap_rows(
    rows: Sequence[dict[str, Any]],
    *,
    key_columns: Sequence[str],
    watermark_column: str | None = None,
) -> tuple[list[dict[str, Any]], int]:
    """Deduplicate overlapping extraction windows keeping the newest watermark per business key."""
    if not key_columns:
        return list(rows), 0
    winners: dict[tuple[Any, ...], dict[str, Any]] = {}
    deduplicated = 0
    for row in rows:
        key = tuple(row.get(col) for col in key_columns)
        existing = winners.get(key)
        if existing is None:
            winners[key] = row
            continue
        deduplicated += 1
        if watermark_column is None:
            winners[key] = row
            continue
        if str(row.get(watermark_column, "")) >= str(existing.get(watermark_column, "")):
            winners[key] = row
    return list(winners.values()), deduplicated


def should_commit_watermark(
    *,
    previous_watermark: str | None,
    candidate_watermark: str | None,
    staged_and_verified: bool,
) -> tuple[bool, str]:
    """Advance watermark only after staged verification and non-regressing ordering."""
    if not staged_and_verified:
        return False, "Refusing watermark commit before staged data is validated and loaded."
    if not candidate_watermark:
        return False, "Candidate watermark is empty."
    if previous_watermark and candidate_watermark < previous_watermark:
        return False, "Refusing backward watermark regression."
    return True, "Watermark safe to commit."

