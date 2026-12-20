"""Phase 5 data contract evaluation & column lineage helpers for the decoupled Python Data Plane."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class ContractViolation:
    check: str
    severity: str  # "warning" | "error"
    message: str


def evaluate_contract_schema(
    *,
    required_columns: list[dict[str, Any]],
    observed_columns: list[dict[str, Any]],
    row_count: int,
    min_row_count: int = 0,
    enforcement_mode: str = "block_pipeline",
) -> dict[str, Any]:
    """Validate observed Arrow/Polars batch schema against a declarative data contract."""
    obs_map = {str(c["name"]).lower(): c for c in observed_columns}
    violations: list[ContractViolation] = []

    for req in required_columns:
        name = str(req["name"])
        actual = obs_map.get(name.lower())
        if actual is None:
            violations.append(
                ContractViolation(
                    check=f"column:{name}",
                    severity="error",
                    message=f"Required contract column '{name}' is missing.",
                )
            )
            continue
        expected_type = str(req.get("dataType") or "").strip().upper()
        actual_type = str(actual.get("dataType") or "").strip().upper()
        if expected_type and actual_type and expected_type.split("(")[0] != actual_type.split("(")[0]:
            violations.append(
                ContractViolation(
                    check=f"column:{name}:type",
                    severity="error",
                    message=f"Expected type {expected_type} on '{name}', observed {actual_type}.",
                )
            )
        if req.get("nullable") is False and actual.get("nullable") is True:
            violations.append(
                ContractViolation(
                    check=f"column:{name}:nullable",
                    severity="warning",
                    message=f"Contract expects NOT NULL on '{name}', but observed schema allows NULL.",
                )
            )

    if min_row_count > 0 and row_count < min_row_count:
        violations.append(
            ContractViolation(
                check="min_row_count",
                severity="error",
                message=f"Row count {row_count} is below contract minimum {min_row_count}.",
            )
        )

    has_errors = any(v.severity == "error" for v in violations)
    has_warnings = any(v.severity == "warning" for v in violations)
    blocked = has_errors and enforcement_mode == "block_pipeline"

    return {
        "status": "violated" if has_errors else "warning" if has_warnings else "passing",
        "blocked": blocked,
        "enforcement_mode": enforcement_mode,
        "violations": [
            {"check": v.check, "severity": v.severity, "message": v.message} for v in violations
        ],
    }


def extract_column_lineage_from_steps(
    source_table: str,
    target_table: str,
    source_columns: list[str],
    steps: list[dict[str, Any]],
) -> list[dict[str, str]]:
    """Build column-level lineage edges from declarative Polars transform steps."""
    active: dict[str, tuple[str, str, str]] = {
        col: (col, "direct", col) for col in source_columns
    }
    for step in steps:
        op = str(step.get("op", "")).lower()
        if op == "select" and isinstance(step.get("columns"), list):
            keep = {str(c) for c in step["columns"]}
            active = {k: v for k, v in active.items() if k in keep}
        elif op == "drop_columns" and isinstance(step.get("columns"), list):
            drop = {str(c) for c in step["columns"]}
            active = {k: v for k, v in active.items() if k not in drop}
        elif op == "rename" and isinstance(step.get("mapping"), dict):
            for src, dst in step["mapping"].items():
                if src in active:
                    origin, _kind, _expr = active.pop(src)
                    active[str(dst)] = (origin, "rename", f"{src} AS {dst}")
        elif op == "cast" and step.get("column"):
            col = str(step["column"])
            if col in active:
                origin, _kind, _expr = active[col]
                active[col] = (origin, "cast", f"CAST({col} AS {step.get('dataType', 'unknown')})")
        elif op in {"trim", "upper", "lower"} and step.get("column"):
            col = str(step["column"])
            if col in active:
                origin, _kind, _expr = active[col]
                active[col] = (origin, "string_clean", f"{op.upper()}({col})")

    return [
        {
            "source_table": source_table,
            "source_column": origin,
            "target_table": target_table,
            "target_column": dst_col,
            "transform_type": kind,
            "expression": expr,
        }
        for dst_col, (origin, kind, expr) in active.items()
    ]
