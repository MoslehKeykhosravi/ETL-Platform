from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any


_FORBIDDEN_SQL = re.compile(
    r"\b(DROP\s+DATABASE|DROP\s+TABLE|ALTER\s+SYSTEM|COPY\s+.*\s+TO\s+PROGRAM|LOAD\s+EXTENSION|INSTALL\s+)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class DuckDBQueryConfig:
    sql: str
    database_path: str = ":memory:"
    memory_limit: str = "2GB"
    threads: int = 4
    temp_directory: str = "/tmp/duckdb"
    timeout_seconds: int = 120
    direct_parquet_scan: bool = True


def validate_duckdb_sql(sql: str) -> tuple[bool, list[str]]:
    errors: list[str] = []
    stripped = (sql or "").strip()
    if not stripped:
        errors.append("DuckDB SQL query cannot be empty.")
        return False, errors
    if _FORBIDDEN_SQL.search(stripped):
        errors.append("Query contains a disallowed administrative or extension statement.")
    if not re.match(r"^\s*(SELECT|WITH|EXPLAIN)\b", stripped, re.IGNORECASE):
        errors.append("Transformation queries must start with SELECT, WITH, or EXPLAIN.")
    return len(errors) == 0, errors


def execute_duckdb_sql(
    config: DuckDBQueryConfig,
    inputs: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Execute a DuckDB SQL transformation query directly over Parquet or registered Arrow/dict datasets."""
    valid, errors = validate_duckdb_sql(config.sql)
    if not valid:
        raise ValueError("; ".join(errors))

    try:
        import duckdb  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError("duckdb is not installed in this Python runtime.") from exc

    conn = duckdb.connect(database=config.database_path)
    try:
        safe_mem = config.memory_limit.replace("'", "")
        safe_tmp = config.temp_directory.replace("'", "")
        conn.execute(f"SET memory_limit = '{safe_mem}'")
        conn.execute(f"SET threads = {max(1, min(config.threads, 64))}")
        if safe_tmp:
            conn.execute(f"SET temp_directory = '{safe_tmp}'")

        for name, dataset in (inputs or {}).items():
            if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", name):
                raise ValueError(f"Invalid dataset alias: {name}")
            conn.register(name, dataset)

        result = conn.execute(config.sql)
        columns = [d[0] for d in result.description] if result.description else []
        rows = result.fetchall()
        return {
            "columns": columns,
            "rows": [dict(zip(columns, r)) for r in rows],
            "row_count": len(rows),
            "engine": "duckdb",
            "direct_parquet_scan": config.direct_parquet_scan,
        }
    finally:
        conn.close()
