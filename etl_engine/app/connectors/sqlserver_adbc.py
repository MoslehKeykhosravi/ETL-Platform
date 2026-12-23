from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any, Callable, Iterator, Sequence
from urllib.parse import quote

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


def _bind_mssql_parameters(
    sql: str,
    params: Sequence[Any] | None,
) -> tuple[str, tuple[Any, ...] | None]:
    """Rewrite DB-API ``?`` placeholders to SQL Server ``@pN`` parameters.

    The MSSQL ADBC driver sends ``?`` through unchanged, and SQL Server rejects it.
    """
    if not params:
        return sql, None
    values = tuple(params)
    pieces = sql.split("?")
    if len(pieces) - 1 != len(values):
        raise PermanentConfigurationError(
            "SQL Server query placeholder count does not match the bound parameter count."
        )
    rewritten = pieces[0]
    for index, piece in enumerate(pieces[1:], start=1):
        rewritten += f"@p{index}{piece}"
    return rewritten, values


def split_sqlserver_host(host: str) -> tuple[str, str | None]:
    """Split SQL Server host and optional named instance (`host\\instance`)."""
    raw = host.strip()
    if "\\" not in raw:
        return raw, None
    server, instance = raw.split("\\", 1)
    server = server.strip()
    instance = instance.strip()
    if not server:
        raise PermanentConfigurationError("SQL Server host before the instance separator (\\) is empty.")
    return server, instance or None


def build_sqlserver_adbc_uri(
    *,
    host: str,
    port: int,
    database: str,
    username: str,
    password: str,
    ssl_enabled: bool,
    timeout_seconds: int,
) -> str:
    """Build an ADBC SQL Server URI that accepts named instances and reserved characters.

    ADBC follows the Go MSSQL URL grammar: the path is the instance name, and the
    database is a query parameter. A raw `host\\instance` value is not a valid URL.
    """
    server, instance = split_sqlserver_host(host)
    if not server:
        raise PermanentConfigurationError("SQL Server host is required.")

    host_part = server
    if ":" in server and not server.startswith("["):
        host_part = f"[{server}]"

    userinfo = ""
    if username or password:
        userinfo = f"{quote(username, safe='')}:{quote(password, safe='')}@"

    safe_port = int(port) if int(port) > 0 else 1433
    path = f"/{quote(instance, safe='')}" if instance else ""
    database_name = (database or "master").strip() or "master"
    encrypt = "true" if ssl_enabled else "false"
    timeout = max(1, int(timeout_seconds))
    query = (
        f"database={quote(database_name, safe='')}"
        f"&encrypt={encrypt}"
        f"&TrustServerCertificate=true"
        f"&login_timeout={timeout}"
    )
    return f"sqlserver://{userinfo}{host_part}:{safe_port}{path}?{query}"


@dataclass(frozen=True)
class SqlServerAdbcConfig:
    """Configuration resolving credentials from in-memory decrypted envelope or env var name."""

    uri_env: str = "SOURCE_SQLSERVER_ADBC_URI"
    query_timeout_seconds: int = 300
    application_name: str = "meridian-etl-engine"
    # In-memory only URI built from decrypted control-plane credential envelope; never logged or persisted.
    direct_uri: str | None = None

    def resolve_uri(self, env_getter: Callable[[str], str | None] = os.getenv) -> str:
        if self.direct_uri is not None:
            if not self.direct_uri.strip():
                raise PermanentConfigurationError(
                    "SQL Server ADBC direct credential URI is empty."
                )
            return self.direct_uri.strip()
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
            module_name = getattr(dbapi, "__name__", "") or ""
            package_name = getattr(dbapi, "__package__", "") or ""
            if "adbc_driver_manager" in module_name or package_name.startswith("adbc_driver_manager"):
                # The MSSQL ADBC driver is discovered by name; manager.dbapi requires driver=.
                self._conn = dbapi.connect(driver="mssql", db_kwargs={"uri": uri})
            else:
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
            bound_sql, bound_params = _bind_mssql_parameters(sql, params)
            if bound_params:
                cursor.execute(bound_sql, parameters=bound_params)
            else:
                cursor.execute(bound_sql)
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

    def discover_objects(
        self,
        database: str,
        object_type: str = "all",
        search: str = "",
    ) -> list[dict[str, Any]]:
        db_quoted = quote_sqlserver_identifier(parse_table_parts(database)[0])
        where_clauses = ["o.type IN ('U', 'V', 'P')"]
        params: list[Any] = []
        if object_type == "table":
            where_clauses = ["o.type = 'U'"]
        elif object_type == "view":
            where_clauses = ["o.type = 'V'"]
        elif object_type in ("stored_procedure", "procedure", "sp"):
            where_clauses = ["o.type = 'P'"]
        if search.strip():
            where_clauses.append("(s.name LIKE ? OR o.name LIKE ?)")
            pattern = f"%{search.strip()}%"
            params.extend([pattern, pattern])
        where_sql = " AND ".join(where_clauses)
        rows = self._fetch_all(
            f"SELECT s.name AS schema_name, o.name AS object_name, o.type AS object_type, "
            f"CASE WHEN o.type = 'U' THEN ("
            f"  SELECT SUM(p.rows) FROM {db_quoted}.sys.partitions p "
            f"  WHERE p.object_id = o.object_id AND p.index_id IN (0, 1)"
            f") ELSE NULL END AS row_count_estimate "
            f"FROM {db_quoted}.sys.objects o "
            f"INNER JOIN {db_quoted}.sys.schemas s ON o.schema_id = s.schema_id "
            f"WHERE {where_sql} AND o.is_ms_shipped = 0 "
            f"ORDER BY o.type, s.name, o.name",
            params or None,
        )

        def _map_type(raw_type: str) -> str:
            t = raw_type.strip().upper()
            if t == "V":
                return "view"
            if t == "P":
                return "stored_procedure"
            return "table"

        return [
            {
                "objectId": f"{str(row[0])}.{str(row[1])}",
                "schema": str(row[0]),
                "name": str(row[1]),
                "type": _map_type(str(row[2])),
                "rowCountEstimate": int(row[3]) if row[3] is not None else None,
            }
            for row in rows
        ]

    def discover_procedure_parameters(
        self,
        database: str,
        schema: str,
        procedure: str,
    ) -> list[dict[str, Any]]:
        """Discover SQL Server stored procedure parameter metadata from sys.parameters."""
        db_quoted = quote_sqlserver_identifier(parse_table_parts(database)[0])
        schema_name = validate_column_name(schema)
        proc_name = validate_column_name(procedure)
        rows = self._fetch_all(
            f"SELECT p.name, p.parameter_id, t.name AS data_type, "
            f"p.max_length, p.precision, p.scale, p.is_nullable, "
            f"p.has_default_value, p.default_value, p.is_output "
            f"FROM {db_quoted}.sys.parameters p "
            f"INNER JOIN {db_quoted}.sys.objects o ON p.object_id = o.object_id "
            f"INNER JOIN {db_quoted}.sys.schemas s ON o.schema_id = s.schema_id "
            f"INNER JOIN {db_quoted}.sys.types t ON p.user_type_id = t.user_type_id "
            f"WHERE o.type = 'P' AND s.name = ? AND o.name = ? AND p.parameter_id > 0 "
            f"ORDER BY p.parameter_id",
            [schema_name, proc_name],
        )
        return [
            {
                "name": str(row[0]),
                "ordinal": int(row[1]),
                "dataType": str(row[2]),
                "maxLength": int(row[3]) if row[3] is not None else None,
                "precision": int(row[4]) if row[4] is not None else None,
                "scale": int(row[5]) if row[5] is not None else None,
                "nullable": bool(row[6]),
                "hasDefault": bool(row[7]),
                "defaultValue": str(row[8]) if row[8] is not None else None,
                "direction": "INOUT" if bool(row[9]) else "IN",
            }
            for row in rows
        ]

    def execute_stored_procedure(
        self,
        *,
        database: str,
        schema: str,
        procedure: str,
        parameters: Sequence[dict[str, Any]] | None = None,
        limit: int = 50,
    ) -> dict[str, Any]:
        """Execute a SQL Server stored procedure strictly with bound parameters.

        Multi-result-set behavior: returns the first result set (bounded by `limit`)
        and reports how many additional result sets were present rather than silently
        discarding them. Output parameter capture requires T-SQL wrapper support.
        """
        import re

        db_quoted = quote_sqlserver_identifier(parse_table_parts(database)[0])
        schema_quoted = quote_sqlserver_identifier(validate_column_name(schema))
        proc_quoted = quote_sqlserver_identifier(validate_column_name(procedure))
        safe_limit = max(1, min(int(limit), 200))

        assignments: list[str] = []
        bound_values: list[Any] = []
        output_params: dict[str, Any] = {}
        notes: list[str] = []
        for param in (parameters or []):
            raw_name = str(param.get("name") or "").strip()
            if not re.fullmatch(r"@?[A-Za-z_][A-Za-z0-9_]*", raw_name):
                raise PermanentConfigurationError(f"Unsafe stored procedure parameter name: '{raw_name}'.")
            p_name = raw_name if raw_name.startswith("@") else f"@{raw_name}"
            direction = str(param.get("direction") or "IN").upper()
            if direction == "OUT":
                notes.append(f"OUT parameter {p_name} declared; capture via SQL Server driver output binding.")
                output_params[p_name] = None
                continue
            assignments.append(f"{p_name} = ?")
            bound_values.append(param.get("value"))

        exec_sql = f"EXEC {db_quoted}.{schema_quoted}.{proc_quoted}"
        if assignments:
            exec_sql = f"{exec_sql} {', '.join(assignments)}"

        conn = self._require_conn()
        cursor = conn.cursor()
        try:
            if bound_values:
                bound_sql, bound_params = _bind_mssql_parameters(exec_sql, bound_values)
                cursor.execute(bound_sql, parameters=bound_params)
            else:
                cursor.execute(exec_sql)
            col_names = [str(desc[0]) for desc in (cursor.description or [])]
            fetched = cursor.fetchmany(safe_limit) if col_names else []
            rows = [
                {
                    col_names[i]: (
                        str(val) if val is not None and not isinstance(val, (int, float, bool)) else val
                    )
                    for i, val in enumerate(r)
                }
                for r in fetched
            ]
            result_set_count = 1 if col_names else 0
            extra_sets = 0
            if hasattr(cursor, "nextset"):
                while True:
                    try:
                        has_next = cursor.nextset()
                    except Exception:
                        break
                    if not has_next:
                        break
                    if cursor.description:
                        result_set_count += 1
                        extra_sets += 1
            if extra_sets > 0:
                notes.append(f"Stored procedure returned {extra_sets} additional result set(s); only the first result set is shown.")
            return {
                "columns": col_names,
                "rows": rows,
                "rowCount": len(rows),
                "resultSetCount": result_set_count,
                "additionalResultSetsDropped": extra_sets,
                "outputParameters": output_params,
                "notes": notes,
            }
        except Exception as exc:
            raise _classify_connector_exception(exc) from exc
        finally:
            cursor.close()

    def preview_rows(
        self,
        *,
        database: str,
        schema: str = "dbo",
        table: str = "",
        columns: Sequence[str] | None = None,
        custom_sql: str = "",
        limit: int = 25,
    ) -> dict[str, Any]:
        safe_limit = max(1, min(int(limit), 200))
        if custom_sql.strip():
            safe_sql = assert_read_only_select(custom_sql)
            sql = f"SELECT TOP {safe_limit} * FROM ({safe_sql}) AS _preview_sub"
        else:
            db_quoted = quote_sqlserver_identifier(parse_table_parts(database)[0])
            schema_quoted = quote_sqlserver_identifier(validate_column_name(schema))
            table_quoted = quote_sqlserver_identifier(validate_column_name(table))
            if columns:
                cols_sql = ", ".join(quote_sqlserver_column(c) for c in columns[:200])
            else:
                cols_sql = "*"
            sql = f"SELECT TOP {safe_limit} {cols_sql} FROM {db_quoted}.{schema_quoted}.{table_quoted}"
        conn = self._require_conn()
        cursor = conn.cursor()
        try:
            cursor.execute(sql)
            col_names = [str(desc[0]) for desc in (cursor.description or [])]
            fetched = cursor.fetchmany(safe_limit)
            rows = [
                {col_names[i]: (str(val) if val is not None and not isinstance(val, (int, float, bool)) else val) for i, val in enumerate(r)}
                for r in fetched
            ]
            return {"columns": col_names, "rows": rows, "rowCount": len(rows)}
        except Exception as exc:
            raise _classify_connector_exception(exc) from exc
        finally:
            cursor.close()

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
            bound_sql, bound_params = _bind_mssql_parameters(safe_sql, params)
            if bound_params:
                cursor.execute(bound_sql, parameters=bound_params)
            else:
                cursor.execute(bound_sql)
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
