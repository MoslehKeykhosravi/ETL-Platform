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


def test_connection_service(
    *,
    connector_type: str,
    host: str,
    port: int,
    database_name: str | None = None,
    username: str | None = None,
    ssl_enabled: bool = False,
) -> dict[str, Any]:
    """Inspect connector driver readiness honestly without faking live DB authentication."""
    key = connector_type.strip().lower()
    spec = CONNECTOR_SPECS.get(key)
    if spec is None:
        return {
            "status": "error",
            "connectorType": key,
            "driver": None,
            "message": f"Unsupported connector type '{connector_type}'.",
        }

    installed_pkgs = [p for p in spec.required_packages if _is_package_importable(p)]
    missing_pkgs = [p for p in spec.required_packages if p not in installed_pkgs]

    if missing_pkgs and not installed_pkgs:
        return {
            "status": "warning",
            "connectorType": key,
            "driver": None,
            "missingPackages": missing_pkgs,
            "message": (
                f"Driver packages not installed on worker for {spec.display_name}: "
                f"{', '.join(missing_pkgs)}. Install optional extras before running live extraction."
            ),
        }

    chosen_driver = installed_pkgs[0] if installed_pkgs else (spec.drivers[0] if spec.drivers else "stdlib")
    return {
        "status": "warning",
        "connectorType": key,
        "driver": chosen_driver,
        "installedPackages": installed_pkgs,
        "missingPackages": missing_pkgs,
        "message": (
            f"Driver '{chosen_driver}' is installed on worker for {spec.display_name} "
            f"(target {host}:{port}{f'/{database_name}' if database_name else ''}, "
            f"ssl={'on' if ssl_enabled else 'off'}, user={'set' if username else 'unset'}), "
            f"but live credential handshake requires secret resolution on the worker."
        ),
    }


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
) -> dict[str, Any]:
    """Validate quarantine reprocessing request and report honest execution status.

    Never claims a record was written/resolved in a destination database without
    an active destination loader connection.
    """
    if strategy == "blocked":
        return {
            "status": "blocked",
            "quarantinedRecordId": quarantined_record_id,
            "applied": False,
            "message": "Reprocessing strategy is 'blocked'. Configure a business key or explicit insert strategy.",
        }
    if not destination_table.strip():
        return {
            "status": "error",
            "quarantinedRecordId": quarantined_record_id,
            "applied": False,
            "message": "Destination table is required for reprocessing.",
        }
    if not idempotency_key.strip():
        return {
            "status": "error",
            "quarantinedRecordId": quarantined_record_id,
            "applied": False,
            "message": "Idempotency key is required for safe reprocessing.",
        }
    if not isinstance(corrected_payload, dict) or len(corrected_payload) == 0:
        return {
            "status": "error",
            "quarantinedRecordId": quarantined_record_id,
            "applied": False,
            "message": "Corrected payload must be a non-empty JSON object.",
        }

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
        "message": (
            "Reprocessing request validated, but no live destination loader is bound "
            "on this worker endpoint. Record remains unresolved until committed to destination."
        ),
    }
