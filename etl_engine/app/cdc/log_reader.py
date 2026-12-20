"""Log-based Change Data Capture (CDC) readers, offset persistence, and batch compaction.

This module intentionally decouples query planning and event decoding from live
database drivers so tests run deterministically without a live SQL Server or
PostgreSQL instance, and runtime callers fail honestly when drivers/DSNs are
not configured.
"""

from __future__ import annotations

import json
import os
import re
import tempfile
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping

_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_HEX_LSN_RE = re.compile(r"^0x[0-9a-fA-F]+$")
_PG_LSN_RE = re.compile(r"^([0-9a-fA-F]+)/([0-9a-fA-F]+)$")

_SQL_SERVER_OP_MAP: dict[int, str] = {
    1: "delete",
    2: "insert",
    3: "update_before",
    4: "update_after",
}

_PG_OP_MAP: dict[str, str] = {
    "insert": "insert",
    "i": "insert",
    "update": "update_after",
    "u": "update_after",
    "delete": "delete",
    "d": "delete",
}


def _validate_identifier(value: str, label: str) -> str:
    if not _IDENT_RE.match(value):
        raise ValueError(f"Invalid SQL identifier for {label}: {value!r}")
    return value


def _quote_mssql_ident(value: str, label: str) -> str:
    return f"[{_validate_identifier(value, label)}]"


def _parse_lsn(value: str) -> tuple[int, int]:
    """Parse PostgreSQL X/Y LSN or hexadecimal 0x... LSN into a comparable tuple."""
    raw = (value or "").strip()
    if not raw:
        raise ValueError("LSN value cannot be empty")
    pg_match = _PG_LSN_RE.match(raw)
    if pg_match:
        return (1, (int(pg_match.group(1), 16) << 32) | int(pg_match.group(2), 16))
    if _HEX_LSN_RE.match(raw):
        return (0, int(raw, 16))
    raise ValueError(f"Unsupported LSN format: {value!r}")


def compare_lsn(a: str, b: str) -> int:
    """Compare two LSN strings of the same format. Returns -1, 0, or 1."""
    kind_a, val_a = _parse_lsn(a)
    kind_b, val_b = _parse_lsn(b)
    if kind_a != kind_b:
        raise ValueError(f"Cannot compare mixed LSN formats: {a!r} vs {b!r}")
    if val_a < val_b:
        return -1
    if val_a > val_b:
        return 1
    return 0


@dataclass(frozen=True)
class CdcChangeEvent:
    """Normalized CDC event emitted by SQL Server or PostgreSQL log readers."""

    operation: str  # "insert" | "update_before" | "update_after" | "delete"
    table: str
    lsn: str
    timestamp: str
    primary_key: str
    before: dict[str, Any] | None = None
    after: dict[str, Any] | None = None
    transaction_id: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class CdcOffsetStore:
    """Atomic, forward-only LSN offset store persisted as JSON on local storage."""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)

    def _read_all(self) -> dict[str, str]:
        if not self.path.exists():
            return {}
        data = json.loads(self.path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError("CDC offset store must be a JSON object")
        return {str(k): str(v) for k, v in data.items()}

    def get(self, stream_id: str) -> str | None:
        return self._read_all().get(stream_id)

    def commit(self, stream_id: str, new_lsn: str) -> str:
        """Persist new_lsn atomically, rejecting backward LSN movement."""
        if not stream_id.strip():
            raise ValueError("stream_id cannot be empty")
        _parse_lsn(new_lsn)
        state = self._read_all()
        current = state.get(stream_id)
        if current is not None and compare_lsn(new_lsn, current) < 0:
            raise ValueError(
                f"Monotonic LSN guard rejected regression for {stream_id}: "
                f"{new_lsn} < {current}"
            )
        state[stream_id] = new_lsn
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(
            prefix=".cdc_offset_", suffix=".tmp", dir=str(self.path.parent)
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(state, handle, indent=2, sort_keys=True)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp_name, self.path)
        finally:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
        return new_lsn


class SqlServerCdcLogReader:
    """SQL Server CDC table-valued function reader (sys.fn_cdc_get_all_changes_*)."""

    def __init__(
        self,
        capture_instance: str,
        primary_key_column: str,
        *,
        dsn: str | None = None,
        schema: str = "cdc",
        query_runner: Callable[[str, tuple[Any, ...]], list[Mapping[str, Any]]] | None = None,
    ) -> None:
        self.capture_instance = _validate_identifier(capture_instance, "capture_instance")
        self.primary_key_column = _validate_identifier(primary_key_column, "primary_key_column")
        self.schema = _validate_identifier(schema, "schema")
        self.dsn = dsn
        self._query_runner = query_runner

    def build_poll_query(self, from_lsn: str | None, to_lsn: str, limit: int = 1000) -> tuple[str, tuple[Any, ...]]:
        """Build a safely identifier-quoted and parameterized CDC poll query."""
        if limit < 1 or limit > 50000:
            raise ValueError("limit must be between 1 and 50000")
        _parse_lsn(to_lsn)
        if from_lsn is not None:
            _parse_lsn(from_lsn)
        fn_name = f"{_quote_mssql_ident(self.schema, 'schema')}.{_quote_mssql_ident(f'fn_cdc_get_all_changes_{self.capture_instance}', 'capture_function')}"
        sql = (
            f"SELECT TOP ({int(limit)}) "
            "__$start_lsn, __$seqval, __$operation, __$update_mask, * "
            f"FROM {fn_name}(?, ?, N'all update old') "
            "ORDER BY __$start_lsn ASC, __$seqval ASC"
        )
        return sql, (from_lsn or "0x00000000000000000000", to_lsn)

    def read_changes(self, from_lsn: str | None, to_lsn: str, limit: int = 1000) -> list[CdcChangeEvent]:
        sql, params = self.build_poll_query(from_lsn, to_lsn, limit=limit)
        if self._query_runner is None:
            if not self.dsn:
                raise RuntimeError(
                    "SQL Server CDC reader is not configured: supply a live DSN/ADBC connection "
                    "or inject a query_runner."
                )
            raise RuntimeError(
                "Live ADBC/pyodbc SQL Server driver is not available in this runtime environment."
            )
        rows = self._query_runner(sql, params)
        events: list[CdcChangeEvent] = []
        for row in rows:
            op_code = int(row.get("__$operation", 0))
            operation = _SQL_SERVER_OP_MAP.get(op_code)
            if not operation:
                continue
            raw_lsn = row.get("__$start_lsn", "")
            lsn = raw_lsn if isinstance(raw_lsn, str) else f"0x{bytes(raw_lsn).hex()}"
            payload = {
                k: v for k, v in row.items() if not k.startswith("__$")
            }
            pk_val = str(payload.get(self.primary_key_column, ""))
            if not pk_val:
                raise ValueError(
                    f"Missing primary key column {self.primary_key_column!r} in CDC row at {lsn}"
                )
            before = payload if operation in ("delete", "update_before") else None
            after = payload if operation in ("insert", "update_after") else None
            events.append(
                CdcChangeEvent(
                    operation=operation,
                    table=self.capture_instance,
                    lsn=lsn,
                    timestamp=str(row.get("__$tran_end_time", "")),
                    primary_key=pk_val,
                    before=before,
                    after=after,
                    transaction_id=str(row.get("__$seqval")) if row.get("__$seqval") is not None else None,
                )
            )
        return events


class PostgresLogicalCdcReader:
    """PostgreSQL logical replication decoder supporting wal2json/pgoutput change payloads."""

    def __init__(self, slot_name: str, *, dsn: str | None = None) -> None:
        self.slot_name = _validate_identifier(slot_name, "slot_name")
        self.dsn = dsn

    def decode_wal2json_message(
        self,
        payload: Mapping[str, Any],
        *,
        lsn: str,
        timestamp: str,
        primary_key_column: str,
    ) -> list[CdcChangeEvent]:
        """Decode a wal2json v1/v2 payload into normalized CdcChangeEvent objects."""
        _parse_lsn(lsn)
        changes = payload.get("change", [])
        if not isinstance(changes, list):
            raise ValueError("wal2json payload 'change' field must be a list")
        events: list[CdcChangeEvent] = []
        for item in changes:
            kind = str(item.get("kind", "")).lower()
            operation = _PG_OP_MAP.get(kind)
            if not operation:
                continue
            schema = str(item.get("schema", "public"))
            table = str(item.get("table", ""))
            fqn = f"{schema}.{table}" if table else schema

            after_dict: dict[str, Any] | None = None
            before_dict: dict[str, Any] | None = None
            if "columnnames" in item and "columnvalues" in item:
                after_dict = dict(zip(item["columnnames"], item["columnvalues"]))
            if "oldkeys" in item and isinstance(item["oldkeys"], Mapping):
                keys = item["oldkeys"].get("keynames", [])
                vals = item["oldkeys"].get("keyvalues", [])
                before_dict = dict(zip(keys, vals))

            if operation == "delete":
                after_dict = None
            source_map = after_dict if after_dict is not None else (before_dict or {})
            pk_val = str(source_map.get(primary_key_column, ""))
            if not pk_val:
                raise ValueError(
                    f"Missing primary key column {primary_key_column!r} in wal2json change for {fqn}"
                )
            events.append(
                CdcChangeEvent(
                    operation=operation,
                    table=fqn,
                    lsn=lsn,
                    timestamp=timestamp,
                    primary_key=pk_val,
                    before=before_dict,
                    after=after_dict,
                    transaction_id=str(payload.get("xid")) if payload.get("xid") is not None else None,
                    metadata={"slot": self.slot_name},
                )
            )
        return events

    def poll_slot(self) -> list[CdcChangeEvent]:
        if not self.dsn:
            raise RuntimeError(
                f"PostgreSQL logical CDC slot {self.slot_name!r} is not configured: "
                "set a live PostgreSQL DSN with logical replication privileges."
            )
        raise RuntimeError(
            "Live psycopg logical replication stream is not installed in this runtime environment."
        )


def compact_cdc_batch(
    events: Iterable[CdcChangeEvent],
    primary_key_column: str,
) -> list[CdcChangeEvent]:
    """Collapse a batch of CDC events to the latest state per (table, primary_key).

    Hard-delete tombstones are preserved so downstream analytical targets can apply
    soft-delete markers or physical deletes idempotently.
    """
    _validate_identifier(primary_key_column, "primary_key_column")
    latest_by_key: dict[tuple[str, str], CdcChangeEvent] = {}
    for event in events:
        if event.operation == "update_before":
            continue
        pk = event.primary_key
        if not pk and event.after and primary_key_column in event.after:
            pk = str(event.after[primary_key_column])
        elif not pk and event.before and primary_key_column in event.before:
            pk = str(event.before[primary_key_column])
        key = (event.table, pk)
        existing = latest_by_key.get(key)
        if existing is None:
            latest_by_key[key] = event
            continue
        try:
            if compare_lsn(event.lsn, existing.lsn) >= 0:
                latest_by_key[key] = event
        except ValueError:
            latest_by_key[key] = event
    return list(latest_by_key.values())
