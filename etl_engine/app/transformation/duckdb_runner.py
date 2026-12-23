"""Controlled read-only DuckDB SQL transformation runner design.

Security boundaries:
- Read-only SELECT/WITH/EXPLAIN single-statement queries only (no stacked `;` statements).
- Blocks filesystem readers/writers (`read_csv`, `read_parquet`, `read_json`, `glob`, `COPY`, `EXPORT`),
  network URLs (`http://`, `https://`, `s3://`, `gcs://`), extension loading, `ATTACH`/`DETACH`,
  `PRAGMA`, and all DDL/DML mutations (`INSERT`, `UPDATE`, `DELETE`, `CREATE`, `ALTER`, `DROP`,
  `TRUNCATE`, `MERGE`).
- Enables DuckDB `enable_external_access = false` and `lock_configuration = true` before registering
  upstream datasets as read-only inputs.
- Enforces `memory_limit`, `threads`, and `temp_directory` spill path.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

_FORBIDDEN_SQL = re.compile(
    r"\b("
    r"DROP|ALTER|CREATE|INSERT|UPDATE|DELETE|TRUNCATE|MERGE|REPLACE|"
    r"COPY|EXPORT|IMPORT|ATTACH|DETACH|PRAGMA|CHECKPOINT|VACUUM|CALL|"
    r"LOAD|INSTALL|SET|RESET|"
    r"read_csv|read_csv_auto|read_parquet|parquet_scan|read_json|read_json_auto|"
    r"read_ndjson|read_text|read_blob|glob|sniff_csv|httpfs"
    r")\b",
    re.IGNORECASE,
)

_FORBIDDEN_URI_RE = re.compile(r"(https?|s3|gs|gcs|az|abfss?|file)://", re.IGNORECASE)
_STRING_LITERAL_RE = re.compile(r"'(?:''|[^'])*'")


@dataclass(frozen=True)
class DuckDBQueryConfig:
    sql: str
    database_path: str = ":memory:"
    memory_limit: str = "2GB"
    threads: int = 4
    temp_directory: str = "/tmp/duckdb"
    timeout_seconds: int = 120
    direct_parquet_scan: bool = False


def validate_duckdb_sql(sql: str) -> tuple[bool, list[str]]:
    errors: list[str] = []
    stripped = (sql or "").strip()
    if not stripped:
        errors.append("DuckDB SQL query cannot be empty.")
        return False, errors

    # Reject stacked statements (allow a single trailing semicolon only).
    without_trailing = stripped[:-1].strip() if stripped.endswith(";") else stripped
    if ";" in _STRING_LITERAL_RE.sub("", without_trailing):
        errors.append("Only a single read-only SQL statement is permitted (no stacked queries).")

    if _FORBIDDEN_URI_RE.search(without_trailing):
        errors.append("External network or filesystem URIs are disallowed inside SQL transformations.")

    if _FORBIDDEN_SQL.search(_STRING_LITERAL_RE.sub("", without_trailing)):
        errors.append(
            "Query contains a disallowed DDL, DML, external-access, or administrative statement."
        )

    if not re.match(r"^\s*(SELECT|WITH|EXPLAIN)\b", without_trailing, re.IGNORECASE):
        errors.append("Transformation queries must start with SELECT, WITH, or EXPLAIN.")

    return len(errors) == 0, errors


def execute_duckdb_sql(
    config: DuckDBQueryConfig,
    inputs: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Execute a sandboxed read-only DuckDB SQL query exclusively over registered upstream datasets."""
    valid, errors = validate_duckdb_sql(config.sql)
    if not valid:
        raise ValueError("; ".join(errors))

    try:
        import duckdb  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError(
            "duckdb is not installed in this Python runtime; SQL transformation node remains disabled."
        ) from exc

    conn = duckdb.connect(database=config.database_path)
    try:
        safe_mem = config.memory_limit.replace("'", "")
        safe_tmp = config.temp_directory.replace("'", "")
        conn.execute(f"SET memory_limit = '{safe_mem}'")
        conn.execute(f"SET threads = {max(1, min(config.threads, 64))}")
        if safe_tmp:
            conn.execute(f"SET temp_directory = '{safe_tmp}'")

        # Register only explicitly provided upstream datasets before locking external access.
        for name, dataset in (inputs or {}).items():
            if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", name):
                raise ValueError(f"Invalid dataset alias: {name}")
            conn.register(name, dataset)

        # Harden sandbox: disable all filesystem/network external access and lock configuration.
        conn.execute("SET enable_external_access = false")
        conn.execute("SET lock_configuration = true")

        result = conn.execute(config.sql)
        columns = [d[0] for d in result.description] if result.description else []
        rows = result.fetchall()
        return {
            "columns": columns,
            "rows": [dict(zip(columns, r)) for r in rows],
            "row_count": len(rows),
            "engine": "duckdb",
            "sandboxed": True,
            "direct_parquet_scan": False,
        }
    finally:
        conn.close()
