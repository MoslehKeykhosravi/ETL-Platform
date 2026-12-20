from __future__ import annotations

import re
from pathlib import Path
from .exceptions import PermanentConfigurationError

_IDENTIFIER_PART_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_$]*$")
_SAFE_CODE_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_READ_ONLY_FORBIDDEN_RE = re.compile(
    r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|MERGE|EXEC|EXECUTE|GRANT|REVOKE|INTO)\b",
    re.IGNORECASE,
)


def parse_table_parts(qualified_name: str) -> list[str]:
    """Validate and split a 1-to-3 part SQL table identifier (table, schema.table, db.schema.table)."""
    raw = qualified_name.strip()
    if not raw:
        raise PermanentConfigurationError("Table identifier cannot be empty.")
    parts = [part.strip() for part in raw.split(".")]
    if not (1 <= len(parts) <= 3):
        raise PermanentConfigurationError(
            f"Invalid table identifier '{qualified_name}': expected 1 to 3 dot-separated parts."
        )
    for part in parts:
        if not _IDENTIFIER_PART_RE.match(part):
            raise PermanentConfigurationError(
                f"Unsafe SQL identifier part '{part}' in '{qualified_name}'."
            )
    return parts


def validate_column_name(name: str) -> str:
    """Validate a single SQL column identifier."""
    cleaned = name.strip()
    if not _IDENTIFIER_PART_RE.match(cleaned):
        raise PermanentConfigurationError(f"Unsafe SQL column identifier '{name}'.")
    return cleaned


def quote_sqlserver_identifier(qualified_name: str) -> str:
    """Safely bracket-quote SQL Server identifiers after strict allowlist validation."""
    return ".".join(f"[{part}]" for part in parse_table_parts(qualified_name))


def quote_sqlserver_column(column_name: str) -> str:
    return f"[{validate_column_name(column_name)}]"


def quote_clickhouse_identifier(qualified_name: str) -> str:
    """Safely backtick-quote ClickHouse identifiers after strict allowlist validation."""
    return ".".join(f"`{part}`" for part in parse_table_parts(qualified_name))


def quote_clickhouse_column(column_name: str) -> str:
    return f"`{validate_column_name(column_name)}`"


def assert_read_only_select(sql: str) -> str:
    """Guard custom extraction SQL so only a single read-only SELECT/WITH query is permitted."""
    stripped = sql.strip().rstrip(";").strip()
    if not stripped:
        raise PermanentConfigurationError("Source SQL query cannot be empty.")
    if ";" in stripped:
        raise PermanentConfigurationError("Multiple SQL statements are not allowed in source queries.")
    if not re.match(r"^(SELECT|WITH)\b", stripped, re.IGNORECASE):
        raise PermanentConfigurationError("Source SQL must start with SELECT or WITH.")
    if _READ_ONLY_FORBIDDEN_RE.search(stripped):
        raise PermanentConfigurationError("Write or DDL keywords are forbidden in source queries.")
    return stripped


def validate_path_segment(value: str, label: str = "segment") -> str:
    cleaned = value.strip()
    if not _SAFE_CODE_RE.match(cleaned):
        raise PermanentConfigurationError(
            f"Invalid {label} '{value}': only alphanumeric characters, hyphens, and underscores are allowed."
        )
    return cleaned


def ensure_within_root(base_root: Path, candidate: Path) -> Path:
    """Resolve and enforce strict directory confinement inside base_root."""
    resolved_root = base_root.resolve()
    resolved_candidate = candidate.resolve()
    if resolved_candidate == resolved_root:
        return resolved_candidate
    try:
        resolved_candidate.relative_to(resolved_root)
    except ValueError as exc:
        raise PermanentConfigurationError(
            f"Resolved path '{resolved_candidate}' escapes storage root '{resolved_root}'."
        ) from exc
    return resolved_candidate
