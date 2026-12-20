from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any, Callable, Iterator, Sequence

from ..exceptions import (
    DependencyUnavailableError,
    PermanentConfigurationError,
    TransientConnectorError,
)
from ..security import (
    assert_read_only_select,
    parse_table_parts,
    quote_sqlserver_column,
    quote_sqlserver_identifier,
    validate_column_name,
)

_TRANSIENT_SQL_MARKERS = (
    "timeout",
    "timed out",
    "deadlock",
    "connection reset",
    "broken pipe",
    "temporarily unavailable",
    "communication link failure",
    "network",
    "too many connections",
    "login timeout",
)


def _classify_connector_exception(exc: Exception) -> Exception:
    if isinstance(exc, (PermanentConfigurationError, DependencyUnavailableError, TransientConnectorError)):
        return exc
    message = str(exc)
    lowered = message.lower()
    if any(marker in lowered for marker in _TRANSIENT_SQL_MARKERS):
        return TransientConnectorError(f"Transient SQL Server ADBC error: {message}")
    return PermanentConfigurationError(f"SQL Server ADBC error: {message}")


@dataclass(frozen=True)
class SqlServerAdbcConfig:
    """Configuration referencing credentials strictly by environment variable name."""

    uri_env: str = "SOURCE_SQLSERVER_ADBC_URI"
    query_timeout_seconds: int = 300
    application_name: str = "meridian-etl-engine"

    def resolve_uri(self, env_getter: Callable[[str], str | None] = os.getenv) -> str:
        raw = env_getter(self.uri_env)
        if not raw or not raw.strip():
            raise PermanentConfigurationError(
                f"SQL Server ADBC connection URI environment variable '{self.uri_env}' is not set."
            )
        return raw.strip()


class SqlServerAdbcConnector:
    """SQL Server source connector backed by ADBC Arrow RecordBatch streaming.

    Third-party ADBC packages are lazy-imported at runtime so metadata/query
    planning logic can be tested without native database drivers installed.
    """

    def __init__(
        self,
        config: SqlServerAdbcConfig,
        *,
        dbapi_module: Any | None = None,
        env_getter: Callable[[str], str | None] = os.getenv,
    ) -> None:
        self._config = config
        self._env_getter = env_getter
        self._dbapi_module = dbapi_module
        self._conn: Any | None = None

    def _load_dbapi(self) -> Any:
        if self._dbapi_module is not None:
            return self._dbapi_module
        try:
            import adbc_driver_mssql.dbapi as mssql_dbapi  # type: ignore[import-not-found]
            return mssql_dbapi
        except ImportError as exc:
            try:
                import adbc_driver_manager.dbapi as manager_dbapi  # type: ignore[import-not-found]
                return manager_dbapi
            except ImportError as inner_exc:
                raise DependencyUnavailableError(
                    "ADBC SQL Server driver packages are not installed in this Python runtime. "
                    "Install 'adbc-driver-manager' and an MSSQL ADBC driver wheel inside the ETL worker image."
                ) from (inner_exc or exc)

    def connect(self) -> None:
        if self._conn is not None:
            return
        uri = self._config.resolve_uri(self._env_getter)
        dbapi = self._load_dbapi()
        try:
            # Never log URI because it may embed credentials or tokens.
            self._conn = dbapi.connect(uri=uri)
        except Exception as exc:
            raise _classify_connector_exception(exc) from exc

    def disconnect(self) -> None:
        if self._conn is None:
            return
        try:
            self._conn.close()
        finally:
            self._conn = None

    def __enter__(self) -> "SqlServerAdbcConnector":
        self.connect()
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.disconnect()

    def _require_conn(self) -> Any:
        if self._conn is None:
            self.connect()
        return self._conn

    def _fetch_all(self, sql: str, params: Sequence[Any] | None = None) -> list[tuple[Any, ...]]:
        conn = self._require_conn()
        cursor = conn.cursor()
        try:
            if params:
                cursor.execute(sql, parameters=tuple(params))
            else:
                cursor.execute(sql)
            return list(cursor.fetchall())
        except Exception as exc:
            raise _classify_connector_exception(exc) from exc
        finally:
            cursor.close()

    def test_connection(self) -> tuple[bool, str]:
        try:
            rows = self._fetch_all("SELECT 1 AS ok")
            if rows and rows[0][0] == 1:
                return True, "SQL Server ADBC connection verified."
            return False, "Unexpected response from SQL Server health probe."
        except Exception as exc:
            return False, str(exc)

    def discover_databases(self) -> list[str]:
        rows = self._fetch_all(
            "SELECT name FROM sys.databases WHERE state_desc = 'ONLINE' ORDER BY name"
        )
        return [str(row[0]) for row in rows]

    def discover_schemas(self, database: str) -> list[str]:
        db_quoted = quote_sqlserver_identifier(parse_table_parts(database)[0])
        rows = self._fetch_all(
            f"SELECT schema_name FROM {db_quoted}.INFORMATION_SCHEMA.SCHEMATA ORDER BY schema_name"
        )
        return [str(row[0]) for row in rows]

    def discover_tables(self, database: str, schema: str) -> list[str]:
        db_quoted = quote_sqlserver_identifier(parse_table_parts(database)[0])
        schema_name = validate_column_name(schema)
        rows = self._fetch_all(
            f"SELECT TABLE_NAME, TABLE_TYPE FROM {db_quoted}.INFORMATION_SCHEMA.TABLES "
            "WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME",
            [schema_name],
        )
        return [str(row[0]) for row in rows]

    def discover_columns(self, database: str, schema: str, table: str) -> list[dict[str, Any]]:
        db_quoted = quote_sqlserver_identifier(parse_table_parts(database)[0])
        schema_name = validate_column_name(schema)
        table_name = validate_column_name(table)
        rows = self._fetch_all(
            f"SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, ORDINAL_POSITION, "
            f"CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE "
            f"FROM {db_quoted}.INFORMATION_SCHEMA.COLUMNS "
            "WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION",
            [schema_name, table_name],
        )
        return [
            {
                "name": str(row[0]),
                "data_type": str(row[1]),
                "nullable": str(row[2]).upper() == "YES",
                "ordinal_position": int(row[3]),
                "max_length": row[4],
                "numeric_precision": row[5],
                "numeric_scale": row[6],
            }
            for row in rows
        ]

    def get_primary_keys(self, database: str, schema: str, table: str) -> list[str]:
        db_quoted = quote_sqlserver_identifier(parse_table_parts(database)[0])
        schema_name = validate_column_name(schema)
        table_name = validate_column_name(table)
        rows = self._fetch_all(
            f"SELECT kcu.COLUMN_NAME "
            f"FROM {db_quoted}.INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc "
            f"INNER JOIN {db_quoted}.INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu "
            "ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA "
            "WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY' "
            "AND tc.TABLE_SCHEMA = ? AND tc.TABLE_NAME = ? "
            "ORDER BY kcu.ORDINAL_POSITION",
            [schema_name, table_name],
        )
        return [str(row[0]) for row in rows]

    def estimate_row_count(self, qualified_table: str) -> int:
        parts = parse_table_parts(qualified_table)
        table_quoted = quote_sqlserver_identifier(qualified_table)
        schema_name = parts[-2] if len(parts) >= 2 else "dbo"
        table_name = parts[-1]
        prefix = f"{quote_sqlserver_identifier(parts[0])}." if len(parts) == 3 else ""
        try:
            rows = self._fetch_all(
                f"SELECT SUM(p.rows) "
                f"FROM {prefix}sys.partitions p "
                f"INNER JOIN {prefix}sys.tables t ON p.object_id = t.object_id "
                f"INNER JOIN {prefix}sys.schemas s ON t.schema_id = s.schema_id "
                "WHERE p.index_id IN (0, 1) AND s.name = ? AND t.name = ?",
                [schema_name, table_name],
            )
            if rows and rows[0][0] is not None:
                return int(rows[0][0])
        except Exception:
            # Fall back to exact COUNT(*) for views or restricted sys.* metadata permissions.
            pass
        fallback = self._fetch_all(f"SELECT COUNT_BIG(1) FROM {table_quoted}")
        return int(fallback[0][0]) if fallback and fallback[0][0] is not None else 0

    def count_query_rows(
        self,
        where_sql: str,
        qualified_table: str,
        params: Sequence[Any] | None = None,
    ) -> int:
        table_quoted = quote_sqlserver_identifier(qualified_table)
        clause = f" WHERE {where_sql}" if where_sql.strip() else ""
        rows = self._fetch_all(f"SELECT COUNT_BIG(1) FROM {table_quoted}{clause}", params)
        return int(rows[0][0]) if rows and rows[0][0] is not None else 0

    def get_max_watermark(
        self,
        qualified_table: str,
        watermark_column: str,
        where_sql: str = "",
        params: Sequence[Any] | None = None,
    ) -> Any | None:
        table_quoted = quote_sqlserver_identifier(qualified_table)
        col_quoted = quote_sqlserver_column(watermark_column)
        clause = f" WHERE {where_sql}" if where_sql.strip() else ""
        rows = self._fetch_all(f"SELECT MAX({col_quoted}) FROM {table_quoted}{clause}", params)
        return rows[0][0] if rows else None

    def stream_batches(
        self,
        query: str,
        batch_size: int,
        params: Sequence[Any] | None = None,
    ) -> Iterator[Any]:
        """Stream parameterized read-only query results as Arrow RecordBatches."""
        safe_sql = assert_read_only_select(query)
        if batch_size <= 0:
            raise PermanentConfigurationError("batch_size must be greater than zero.")
        conn = self._require_conn()
        cursor = conn.cursor()
        try:
            if params:
                cursor.execute(safe_sql, parameters=tuple(params))
            else:
                cursor.execute(safe_sql)
            if hasattr(cursor, "fetch_record_batch"):
                reader = cursor.fetch_record_batch()
                for batch in reader:
                    yield batch
            elif hasattr(cursor, "fetch_arrow_table"):
                table = cursor.fetch_arrow_table()
                for batch in table.to_batches(max_chunksize=batch_size):
                    yield batch
            else:
                # Generic DB-API fallback (primarily for test doubles).
                col_names = [desc[0] for desc in (cursor.description or [])]
                while True:
                    rows = cursor.fetchmany(batch_size)
                    if not rows:
                        break
                    yield [dict(zip(col_names, row)) for row in rows]
        except Exception as exc:
            raise _classify_connector_exception(exc) from exc
        finally:
            cursor.close()
