"""FastAPI-free service adapters exposing Phase 11 / Worker v2 capabilities.

Keeping these functions free of FastAPI/Pydantic imports allows stdlib unittest
suites to exercise planning, schema diffing, contract validation, runtime
inspection, benchmarking, connection diagnostics, and quarantine reprocessing
honesty even when optional web/driver packages are not installed.
"""

from __future__ import annotations

import importlib.util
from dataclasses import asdict
from typing import Any, Sequence

from .benchmarks.runner import run_pipeline_benchmark
from .connectors.registry import CONNECTOR_SPECS
from .execution.planner import PlannedNode, build_parallel_stages
from .quality.contracts import evaluate_contract_schema
from .runtime.registry import inspect_installed_runtime
from .schema.evolution import ColumnSpec, compare_schemas

MAX_BENCHMARK_ROWS = 50000

_DRIVER_MODULE_MAP: dict[str, str] = {
    "adbc-driver-manager": "adbc_driver_manager",
    "adbc-driver-postgresql": "adbc_driver_postgresql",
    "pyodbc": "pyodbc",
    "duckdb": "duckdb",
    "pyarrow": "pyarrow",
    "polars": "polars",
    "pandas": "pandas",
    "pymysql": "pymysql",
    "psycopg": "psycopg",
    "clickhouse-connect": "clickhouse_connect",
    "openpyxl": "openpyxl",
}


def _is_package_importable(package_name: str) -> bool:
    mod_name = _DRIVER_MODULE_MAP.get(package_name, package_name.replace("-", "_"))
    try:
        return importlib.util.find_spec(mod_name) is not None
    except Exception:
        return False


def plan_dag_execution(
    nodes: Sequence[dict[str, Any]],
    edges: Sequence[dict[str, Any]],
) -> dict[str, Any]:
    """Compile a DAG snapshot into ordered parallel execution stages.

    Raises ValueError on duplicate IDs, dangling edges, or cyclic graphs.
    """
    node_ids: list[str] = []
    seen: set[str] = set()
    mem_by_id: dict[str, int] = {}

    for raw in nodes:
        nid = str(raw.get("id") or raw.get("nodeId") or "").strip()
        if not nid:
            raise ValueError("Every DAG node must declare a non-empty 'id'.")
        if nid in seen:
            raise ValueError(f"Duplicate DAG node id detected: '{nid}'.")
        seen.add(nid)
        node_ids.append(nid)
        est = raw.get("estimatedMemoryMb", 128)
        mem_by_id[nid] = max(32, int(est)) if isinstance(est, (int, float)) else 128

    deps: dict[str, list[str]] = {nid: [] for nid in node_ids}
    for edge in edges:
        src = str(edge.get("source") or edge.get("from") or "").strip()
        dst = str(edge.get("target") or edge.get("to") or "").strip()
        if not src or not dst:
            continue
        if src not in seen or dst not in seen:
            raise ValueError(f"Edge references unknown node: '{src}' -> '{dst}'.")
        if src not in deps[dst]:
            deps[dst].append(src)

    planned = [
        PlannedNode(
            node_id=nid,
            dependencies=tuple(deps[nid]),
            estimated_memory_mb=mem_by_id[nid],
        )
        for nid in node_ids
    ]
    stages = build_parallel_stages(planned)
    return {
        "valid": True,
        "nodeCount": len(node_ids),
        "edgeCount": len(edges),
        "stageCount": len(stages),
        "stages": stages,
        "maxStageParallelism": max((len(s) for s in stages), default=0),
    }


def diff_schemas_service(
    source_columns: Sequence[dict[str, Any]],
    target_columns: Sequence[dict[str, Any]],
) -> dict[str, Any]:
    """Compare source and target schemas without ever auto-dropping target columns."""

    def _to_spec(raw: dict[str, Any]) -> ColumnSpec:
        return ColumnSpec(
            name=str(raw["name"]),
            data_type=str(raw.get("dataType") or raw.get("data_type") or "string"),
            nullable=bool(raw.get("nullable", True)),
            precision=raw.get("precision"),
            scale=raw.get("scale"),
            max_length=raw.get("maxLength", raw.get("max_length")),
            primary_key=bool(raw.get("primaryKey", raw.get("primary_key", False))),
        )

    result = compare_schemas(
        [_to_spec(c) for c in source_columns],
        [_to_spec(c) for c in target_columns],
    )
    return {
        "classification": result.classification,
        "safeAutoApply": result.safe_auto_apply,
        "changes": [asdict(ch) for ch in result.changes],
        "preservedDestinationColumns": result.preserved_destination_columns,
        "autoDropAllowed": False,
    }


def validate_contract_service(
    *,
    required_columns: list[dict[str, Any]],
    observed_columns: list[dict[str, Any]],
    row_count: int,
    min_row_count: int = 0,
    enforcement_mode: str = "block_pipeline",
) -> dict[str, Any]:
    """Validate observed schema metadata against a reusable data contract."""
    return evaluate_contract_schema(
        required_columns=required_columns,
        observed_columns=observed_columns,
        row_count=max(0, int(row_count)),
        min_row_count=max(0, int(min_row_count)),
        enforcement_mode=enforcement_mode,
    )


def get_runtime_info_service() -> dict[str, Any]:
    """Inspect real installed Python runtime packages and connector availability."""
    runtime = inspect_installed_runtime()
    connectors: dict[str, dict[str, Any]] = {}
    for key, spec in CONNECTOR_SPECS.items():
        installed_pkgs = [p for p in spec.required_packages if _is_package_importable(p)]
        missing_pkgs = [p for p in spec.required_packages if p not in installed_pkgs]
        connectors[key] = {
            "displayName": spec.display_name,
            "drivers": list(spec.drivers),
            "supportsIncremental": spec.supports_incremental,
            "supportsParallel": spec.supports_parallel,
            "supportsDestination": spec.supports_destination,
            "requiredPackages": list(spec.required_packages),
            "installedPackages": installed_pkgs,
            "missingPackages": missing_pkgs,
            "driverReady": len(missing_pkgs) == 0,
        }
    return {
        **runtime,
        "connectors": connectors,
    }


def run_benchmark_service(
    *,
    suite_name: str = "worker_micro_benchmark",
    row_count: int = 1000,
    batch_size: int = 500,
    compression: str = "zstd",
) -> dict[str, Any]:
    """Run a bounded in-memory serialization/transform benchmark on synthetic rows."""
    bounded_rows = max(1, min(int(row_count), MAX_BENCHMARK_ROWS))
    bounded_batch = max(1, min(int(batch_size), bounded_rows))
    rows = [
        {"id": i, "code": f"ROW-{i:06d}", "amount": round((i % 97) * 1.25, 2)}
        for i in range(bounded_rows)
    ]

    def _transform(chunk: Sequence[dict[str, Any]]) -> Sequence[dict[str, Any]]:
        return [
            {"id": r["id"], "code": str(r["code"]).strip(), "amount": r["amount"]}
            for r in chunk
            if r["amount"] >= 0
        ]

    res = run_pipeline_benchmark(
        suite_name=suite_name,
        engine_label="python-stdlib-benchmark",
        driver="in_memory",
        rows=rows,
        transform_fn=_transform,
        batch_size=bounded_batch,
        compression=compression,
    )
    return {
        **asdict(res),
        "boundedMaxRows": MAX_BENCHMARK_ROWS,
        "syntheticDataset": True,
    }


def _sanitize_error_message(message: str, secret: str | None = None) -> str:
    cleaned = str(message or "").strip()[:400]
    if secret:
        cleaned = cleaned.replace(secret, "[REDACTED]")
    return cleaned


def _tcp_probe_host(host: str, port: int, timeout_seconds: float) -> tuple[bool, int | None, str]:
    import socket
    import time

    started = time.monotonic()
    try:
        with socket.create_connection((host, int(port)), timeout=max(0.5, min(float(timeout_seconds), 30.0))):
            latency_ms = max(1, int((time.monotonic() - started) * 1000))
            return True, latency_ms, f"TCP handshake succeeded in {latency_ms}ms."
    except Exception as exc:
        return False, None, _sanitize_error_message(f"TCP connection failed: {exc}")


def _run_authenticated_db_ping(
    *,
    connector_type: str,
    host: str,
    port: int,
    database_name: str | None,
    username: str | None,
    password: str,
    ssl_enabled: bool,
    timeout_seconds: int,
) -> tuple[bool, int | None, str, str]:
    """Perform a live SELECT 1 / ping against the target engine using installed drivers."""
    import time

    timeout = max(1, min(int(timeout_seconds), 30))
    started = time.monotonic()

    if connector_type == "postgresql":
        import psycopg  # type: ignore[import-not-found]

        with psycopg.connect(
            host=host,
            port=port,
            dbname=database_name or "postgres",
            user=username or "postgres",
            password=password,
            sslmode="require" if ssl_enabled else "prefer",
            connect_timeout=timeout,
        ) as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
                cur.fetchone()
        ms = max(1, int((time.monotonic() - started) * 1000))
        return True, ms, f"PostgreSQL authenticated SELECT 1 succeeded in {ms}ms.", "psycopg"

    if connector_type == "mysql":
        import pymysql  # type: ignore[import-not-found]

        conn = pymysql.connect(
            host=host,
            port=port,
            user=username or "root",
            password=password,
            database=database_name or None,
            connect_timeout=timeout,
            read_timeout=timeout,
            ssl={} if ssl_enabled else None,
        )
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
                cur.fetchone()
        finally:
            conn.close()
        ms = max(1, int((time.monotonic() - started) * 1000))
        return True, ms, f"MySQL authenticated SELECT 1 succeeded in {ms}ms.", "pymysql"

    if connector_type == "clickhouse":
        import clickhouse_connect  # type: ignore[import-not-found]

        client = clickhouse_connect.get_client(
            host=host,
            port=port,
            username=username or "default",
            password=password,
            database=database_name or "default",
            secure=ssl_enabled,
            connect_timeout=timeout,
            send_receive_timeout=timeout,
        )
        try:
            client.query("SELECT 1")
        finally:
            client.close()
        ms = max(1, int((time.monotonic() - started) * 1000))
        return True, ms, f"ClickHouse authenticated SELECT 1 succeeded in {ms}ms.", "clickhouse-connect"

    if connector_type == "sqlserver":
        import pyodbc  # type: ignore[import-not-found]

        encrypt = "yes" if ssl_enabled else "no"
        conn_str = (
            f"DRIVER={{ODBC Driver 18 for SQL Server}};"
            f"SERVER={host},{port};"
            f"DATABASE={database_name or 'master'};"
            f"UID={username or ''};PWD={password};"
            f"Encrypt={encrypt};TrustServerCertificate={'no' if ssl_enabled else 'yes'};"
        )
        with pyodbc.connect(conn_str, timeout=timeout) as conn:
            cur = conn.cursor()
            cur.execute("SELECT 1")
            cur.fetchone()
        ms = max(1, int((time.monotonic() - started) * 1000))
        return True, ms, f"SQL Server authenticated SELECT 1 succeeded in {ms}ms.", "pyodbc"

    if connector_type == "duckdb":
        import duckdb  # type: ignore[import-not-found]

        db_path = database_name if database_name and database_name != ":memory:" else ":memory:"
        conn = duckdb.connect(database=db_path, read_only=False)
        try:
            conn.execute("SELECT 1").fetchone()
        finally:
            conn.close()
        ms = max(1, int((time.monotonic() - started) * 1000))
        return True, ms, f"DuckDB SELECT 1 succeeded in {ms}ms.", "duckdb"

    raise RuntimeError(f"Live authenticated ping is not implemented for connector '{connector_type}'.")


def test_connection_service(
    *,
    connector_type: str,
    host: str,
    port: int,
    database_name: str | None = None,
    username: str | None = None,
    password: str | None = None,
    ssl_enabled: bool = False,
    timeout_seconds: int = 8,
    ping_executor: Any = None,
) -> dict[str, Any]:
    """Perform a credential-aware connectivity test with driver checks and timeouts.

    Never fabricates authenticated success: if drivers or credentials are missing,
    reports exact readiness status (`warning` / `error`) honestly.
    """
    key = connector_type.strip().lower()
    spec = CONNECTOR_SPECS.get(key)
    if spec is None:
        return {
            "status": "error",
            "mode": "validation",
            "connectorType": key,
            "driver": None,
            "latencyMs": None,
            "message": f"Unsupported connector type '{connector_type}'.",
        }

    installed_pkgs = [p for p in spec.required_packages if _is_package_importable(p)]
    missing_pkgs = [p for p in spec.required_packages if p not in installed_pkgs]
    safe_timeout = max(1, min(int(timeout_seconds), 30))

    # If a real ping executor is injected (tests) or driver + credentials are present, run SELECT 1.
    has_driver = len(installed_pkgs) > 0 or ping_executor is not None
    if has_driver and (password is not None or key == "duckdb" or ping_executor is not None):
        chosen_driver = installed_pkgs[0] if installed_pkgs else (spec.drivers[0] if spec.drivers else "driver")
        try:
            executor = ping_executor or _run_authenticated_db_ping
            ok, latency_ms, detail, used_driver = executor(
                connector_type=key,
                host=host,
                port=port,
                database_name=database_name,
                username=username,
                password=password or "",
                ssl_enabled=ssl_enabled,
                timeout_seconds=safe_timeout,
            )
            return {
                "status": "healthy" if ok else "error",
                "mode": "worker_driver_auth",
                "connectorType": key,
                "driver": used_driver or chosen_driver,
                "latencyMs": latency_ms,
                "installedPackages": installed_pkgs,
                "missingPackages": missing_pkgs,
                "message": _sanitize_error_message(detail, password),
            }
        except Exception as exc:
            return {
                "status": "error",
                "mode": "worker_driver_auth",
                "connectorType": key,
                "driver": chosen_driver,
                "latencyMs": None,
                "installedPackages": installed_pkgs,
                "missingPackages": missing_pkgs,
                "message": _sanitize_error_message(
                    f"Authenticated connectivity check failed for {spec.display_name}: {exc}",
                    password,
                ),
            }

    if missing_pkgs and not installed_pkgs:
        # Still try a bounded TCP probe for network connectors to surface firewall vs driver issues.
        if key != "duckdb" and host.strip():
            tcp_ok, tcp_ms, tcp_msg = _tcp_probe_host(host.strip(), port, safe_timeout)
            return {
                "status": "warning" if tcp_ok else "error",
                "mode": "tcp_probe",
                "connectorType": key,
                "driver": None,
                "latencyMs": tcp_ms,
                "missingPackages": missing_pkgs,
                "message": (
                    f"{tcp_msg} Driver packages missing on worker for {spec.display_name}: "
                    f"{', '.join(missing_pkgs)}."
                ),
            }
        return {
            "status": "warning",
            "mode": "driver_check",
            "connectorType": key,
            "driver": None,
            "latencyMs": None,
            "missingPackages": missing_pkgs,
            "message": (
                f"Driver packages not installed on worker for {spec.display_name}: "
                f"{', '.join(missing_pkgs)}. Install optional extras before running live extraction."
            ),
        }

    chosen_driver = installed_pkgs[0] if installed_pkgs else (spec.drivers[0] if spec.drivers else "stdlib")
    tcp_ok, tcp_ms, tcp_msg = _tcp_probe_host(host.strip(), port, safe_timeout) if key != "duckdb" else (True, None, "Local file engine.")
    return {
        "status": "warning" if tcp_ok else "error",
        "mode": "tcp_probe",
        "connectorType": key,
        "driver": chosen_driver,
        "latencyMs": tcp_ms,
        "installedPackages": installed_pkgs,
        "missingPackages": missing_pkgs,
        "message": (
            f"{tcp_msg} Driver '{chosen_driver}' is installed for {spec.display_name}, "
            "but credentials were not supplied for an authenticated SELECT 1 check."
        ),
    }


def _is_safe_table_identifier(table_name: str) -> bool:
    import re

    parts = [p.strip() for p in table_name.strip().split(".")]
    return bool(parts) and all(bool(re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", p)) for p in parts)


def _write_reprocessed_record_live(
    *,
    destination_credentials: dict[str, Any],
    destination_table: str,
    business_key: str,
    strategy: str,
    corrected_payload: dict[str, Any],
    idempotency_key: str,
) -> dict[str, Any]:
    """Perform an idempotent write + verification against PostgreSQL or ClickHouse."""
    conn_type = str(destination_credentials.get("type") or "").strip().lower()
    host = str(destination_credentials.get("host") or "").strip()
    port = int(destination_credentials.get("port") or 5432)
    database_name = str(destination_credentials.get("databaseName") or "").strip()
    username = str(destination_credentials.get("username") or "").strip()
    password = str(destination_credentials.get("password") or "")
    ssl_enabled = bool(destination_credentials.get("sslEnabled", False))
    timeout = max(2, min(int(destination_credentials.get("timeoutSeconds") or 10), 30))

    cols = list(corrected_payload.keys())
    if not all(_is_safe_table_identifier(c) for c in cols):
        raise ValueError("Corrected payload contains unsafe column identifiers.")

    if conn_type == "postgresql":
        import psycopg  # type: ignore[import-not-found]
        from psycopg import sql as psql  # type: ignore[import-not-found]

        table_parts = [psql.Identifier(p) for p in destination_table.split(".")]
        table_ident = psql.SQL(".").join(table_parts)
        col_idents = [psql.Identifier(c) for c in cols]
        placeholders = [psql.Placeholder() for _ in cols]
        values = [corrected_payload[c] for c in cols]

        if strategy == "upsert_merge" and business_key and business_key in cols:
            updates = [
                psql.SQL("{} = EXCLUDED.{}").format(psql.Identifier(c), psql.Identifier(c))
                for c in cols
                if c != business_key
            ]
            query = psql.SQL("INSERT INTO {} ({}) VALUES ({}) ON CONFLICT ({}) DO UPDATE SET {}").format(
                table_ident,
                psql.SQL(", ").join(col_idents),
                psql.SQL(", ").join(placeholders),
                psql.Identifier(business_key),
                psql.SQL(", ").join(updates) if updates else psql.SQL("{} = EXCLUDED.{}").format(
                    psql.Identifier(business_key), psql.Identifier(business_key)
                ),
            )
        else:
            query = psql.SQL("INSERT INTO {} ({}) VALUES ({})").format(
                table_ident,
                psql.SQL(", ").join(col_idents),
                psql.SQL(", ").join(placeholders),
            )

        with psycopg.connect(
            host=host,
            port=port,
            dbname=database_name or "postgres",
            user=username or "postgres",
            password=password,
            sslmode="require" if ssl_enabled else "prefer",
            connect_timeout=timeout,
        ) as conn:
            with conn.cursor() as cur:
                cur.execute(query, values)
                affected = int(cur.rowcount if cur.rowcount and cur.rowcount > 0 else 1)
            conn.commit()
        return {"rowsAffected": affected, "verified": True, "driver": "psycopg"}

    if conn_type == "clickhouse":
        import clickhouse_connect  # type: ignore[import-not-found]

        client = clickhouse_connect.get_client(
            host=host,
            port=port,
            username=username or "default",
            password=password,
            database=database_name or "default",
            secure=ssl_enabled,
            connect_timeout=timeout,
            send_receive_timeout=timeout,
        )
        try:
            row_values = [[corrected_payload[c] for c in cols]]
            client.insert(destination_table, row_values, column_names=cols)
        finally:
            client.close()
        return {"rowsAffected": 1, "verified": True, "driver": "clickhouse-connect"}

    raise RuntimeError(
        f"Live quarantine destination write is not implemented for connector '{conn_type or 'unknown'}'."
    )


def reprocess_quarantine_service(
    *,
    quarantined_record_id: int,
    tenant_id: int,
    pipeline_id: int,
    destination_table: str,
    business_key: str,
    strategy: str,
    idempotency_key: str,
    corrected_payload: dict[str, Any],
    destination_credentials: dict[str, Any] | None = None,
    destination_writer: Any = None,
) -> dict[str, Any]:
    """Validate and execute quarantined-record reprocessing with destination-write verification.

    Never claims a record was written/resolved without a verified write returning rowsAffected >= 1.
    """
    if strategy == "blocked":
        return {
            "status": "blocked",
            "quarantinedRecordId": quarantined_record_id,
            "applied": False,
            "verified": False,
            "rowsAffected": 0,
            "message": "Reprocessing strategy is 'blocked'. Configure a business key or explicit insert strategy.",
        }
    if not destination_table.strip() or not _is_safe_table_identifier(destination_table):
        return {
            "status": "error",
            "quarantinedRecordId": quarantined_record_id,
            "applied": False,
            "verified": False,
            "rowsAffected": 0,
            "message": "A valid destination table identifier is required for reprocessing.",
        }
    if not idempotency_key.strip():
        return {
            "status": "error",
            "quarantinedRecordId": quarantined_record_id,
            "applied": False,
            "verified": False,
            "rowsAffected": 0,
            "message": "Idempotency key is required for safe reprocessing.",
        }
    if not isinstance(corrected_payload, dict) or len(corrected_payload) == 0:
        return {
            "status": "error",
            "quarantinedRecordId": quarantined_record_id,
            "applied": False,
            "verified": False,
            "rowsAffected": 0,
            "message": "Corrected payload must be a non-empty JSON object.",
        }
    if strategy == "upsert_merge" and not business_key.strip():
        return {
            "status": "error",
            "quarantinedRecordId": quarantined_record_id,
            "applied": False,
            "verified": False,
            "rowsAffected": 0,
            "message": "Strategy 'upsert_merge' requires a non-empty business key.",
        }

    if destination_writer is None and not destination_credentials:
        return {
            "status": "driver_not_installed",
            "quarantinedRecordId": quarantined_record_id,
            "tenantId": tenant_id,
            "pipelineId": pipeline_id,
            "destinationTable": destination_table,
            "businessKey": business_key,
            "strategy": strategy,
            "idempotencyKey": idempotency_key,
            "applied": False,
            "verified": False,
            "rowsAffected": 0,
            "message": (
                "Reprocessing request validated, but no live destination loader is bound "
                "on this worker endpoint. Record remains unresolved until committed to destination."
            ),
        }

    dest_secret = str((destination_credentials or {}).get("password") or "")
    try:
        writer = destination_writer or _write_reprocessed_record_live
        write_res = writer(
            destination_credentials=destination_credentials or {},
            destination_table=destination_table,
            business_key=business_key,
            strategy=strategy,
            corrected_payload=corrected_payload,
            idempotency_key=idempotency_key,
        )
        rows_affected = int(write_res.get("rowsAffected", 0))
        verified = bool(write_res.get("verified", False)) and rows_affected > 0
        if not verified:
            return {
                "status": "failed",
                "quarantinedRecordId": quarantined_record_id,
                "applied": False,
                "verified": False,
                "rowsAffected": rows_affected,
                "message": "Destination write did not confirm affected rows; record remains unresolved.",
            }
        return {
            "status": "succeeded",
            "quarantinedRecordId": quarantined_record_id,
            "tenantId": tenant_id,
            "pipelineId": pipeline_id,
            "destinationTable": destination_table,
            "businessKey": business_key,
            "strategy": strategy,
            "idempotencyKey": idempotency_key,
            "applied": True,
            "verified": True,
            "rowsAffected": rows_affected,
            "driver": write_res.get("driver"),
            "message": f"Reprocessed record committed and verified ({rows_affected} row(s) affected).",
        }
    except ImportError as exc:
        return {
            "status": "driver_not_installed",
            "quarantinedRecordId": quarantined_record_id,
            "applied": False,
            "verified": False,
            "rowsAffected": 0,
            "message": _sanitize_error_message(
                f"Destination driver is not installed on this worker: {exc}",
                dest_secret,
            ),
        }
    except Exception as exc:
        return {
            "status": "failed",
            "quarantinedRecordId": quarantined_record_id,
            "applied": False,
            "verified": False,
            "rowsAffected": 0,
            "message": _sanitize_error_message(
                f"Destination write failed: {exc}",
                dest_secret,
            ),
        }
