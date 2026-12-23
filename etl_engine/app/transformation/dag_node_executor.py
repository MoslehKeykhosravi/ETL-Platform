"""Real DAG node transformation executor mapping visual designer components to executable operations.

Every supported transformation component is executed strictly from `node.config`.
Unsupported or unknown component IDs fail closed with a clear PermanentConfigurationError
identifying the node ID, component ID, unsupported operation, and required configuration.
"""

from __future__ import annotations

import operator
from dataclasses import dataclass
from typing import Any

from ..exceptions import PermanentConfigurationError
from .polars_runner import TransformStep, apply_transforms_python

_SAFE_CMP_OPS = {
    "eq": operator.eq,
    "=": operator.eq,
    "==": operator.eq,
    "ne": operator.ne,
    "!=": operator.ne,
    "<>": operator.ne,
    "gt": operator.gt,
    ">": operator.gt,
    "gte": operator.ge,
    ">=": operator.ge,
    "lt": operator.lt,
    "<": operator.lt,
    "lte": operator.le,
    "<=": operator.le,
}

# Canonical aliases mapping designer component IDs -> executable handler names.
COMPONENT_OPERATION_MAP: dict[str, str] = {
    "select": "select",
    "select_columns": "select",
    "column_select": "select",
    "projection": "select",
    "drop_columns": "drop_columns",
    "rename": "rename",
    "rename_columns": "rename",
    "column_rename": "rename",
    "cast": "cast",
    "type_cast": "cast",
    "data_type_conversion": "cast",
    "convert_types": "cast",
    "trim": "trim",
    "upper": "upper",
    "lower": "lower",
    "filter": "filter",
    "filter_rows": "filter",
    "row_filter": "filter",
    "derived_column": "derived_column",
    "derived_columns": "derived_column",
    "computed_column": "derived_column",
    "sort": "sort",
    "sort_rows": "sort",
    "order_by": "sort",
    "aggregate": "aggregate",
    "group_by": "aggregate",
    "aggregation": "aggregate",
    "deduplicate": "deduplicate",
    "dedup": "deduplicate",
    "distinct": "deduplicate",
    "join": "join",
    "lookup_join": "join",
    "union": "union",
    "union_all": "union",
    "conditional": "conditional",
    "conditional_logic": "conditional",
    "case_when": "conditional",
    "data_quality": "data_quality",
    "quality_validation": "data_quality",
    "not_null_filter": "not_null_filter",
    "range_filter": "range_filter",
    "sql_transform": "sql_transform",
    "sql_transformation": "sql_transform",
}


@dataclass(frozen=True)
class DagNodeTransformResult:
    rows: list[dict[str, Any]]
    rejected_rows: list[dict[str, Any]]
    input_rows: int
    output_rows: int
    rejected_count: int
    operation: str


def _normalize_component(component_id: str) -> str:
    return component_id.strip().lower().replace("-", "_").replace(" ", "_")


def _eval_predicate(row: dict[str, Any], cond: dict[str, Any]) -> bool:
    col = str(cond.get("column") or "").strip()
    op = str(cond.get("operator") or cond.get("op") or "eq").strip().lower()
    if not col:
        return True
    actual = row.get(col)
    expected = cond.get("value")

    if op == "is_null":
        return actual is None
    if op == "is_not_null":
        return actual is not None
    if op == "in":
        values = expected if isinstance(expected, (list, tuple, set)) else [expected]
        return actual in values
    if op == "not_in":
        values = expected if isinstance(expected, (list, tuple, set)) else [expected]
        return actual not in values
    if op == "contains":
        return actual is not None and str(expected or "") in str(actual)
    if op == "starts_with":
        return actual is not None and str(actual).startswith(str(expected or ""))
    if op == "ends_with":
        return actual is not None and str(actual).endswith(str(expected or ""))

    fn = _SAFE_CMP_OPS.get(op)
    if fn is None:
        raise PermanentConfigurationError(f"Unsupported filter operator '{op}' on column '{col}'.")
    if actual is None:
        return False
    try:
        return bool(fn(actual, expected))
    except TypeError:
        return bool(fn(str(actual), str(expected)))


def _eval_derived_expression(row: dict[str, Any], expr: dict[str, Any]) -> Any:
    fn = str(expr.get("fn") or expr.get("op") or "").strip().lower()
    if fn == "literal":
        return expr.get("value")
    if fn == "copy":
        return row.get(str(expr.get("column") or ""))
    if fn == "coalesce":
        for col in expr.get("columns") or []:
            val = row.get(col)
            if val is not None:
                return val
        return expr.get("default")
    if fn == "concat":
        sep = str(expr.get("separator") or "")
        parts = [str(row.get(c) if row.get(c) is not None else "") for c in (expr.get("columns") or [])]
        return sep.join(parts)
    if fn == "upper":
        val = row.get(str(expr.get("column") or ""))
        return val.upper() if isinstance(val, str) else val
    if fn == "lower":
        val = row.get(str(expr.get("column") or ""))
        return val.lower() if isinstance(val, str) else val
    if fn == "trim":
        val = row.get(str(expr.get("column") or ""))
        return val.strip() if isinstance(val, str) else val
    if fn in ("add", "sub", "mul", "div"):
        left_col = expr.get("leftColumn") or expr.get("left")
        right_col = expr.get("rightColumn") or expr.get("right")
        left_val = row.get(left_col) if isinstance(left_col, str) and left_col in row else expr.get("leftValue")
        right_val = row.get(right_col) if isinstance(right_col, str) and right_col in row else expr.get("rightValue")
        if left_val is None or right_val is None:
            return None
        lv = float(left_val)
        rv = float(right_val)
        if fn == "add":
            return lv + rv
        if fn == "sub":
            return lv - rv
        if fn == "mul":
            return lv * rv
        return lv / rv if rv != 0 else None
    raise PermanentConfigurationError(f"Unsupported derived column function '{fn}'.")


def _execute_join(
    node_id: str,
    component_id: str,
    config: dict[str, Any],
    upstream_batches: list[list[dict[str, Any]]],
) -> DagNodeTransformResult:
    if len(upstream_batches) < 2:
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) requires at least 2 upstream inputs for join."
        )
    left_key = str(config.get("leftKey") or config.get("joinKey") or "").strip()
    right_key = str(config.get("rightKey") or config.get("joinKey") or "").strip()
    join_type = str(config.get("joinType") or "inner").strip().lower()
    if not left_key or not right_key:
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) requires 'leftKey' and 'rightKey' (or 'joinKey') in config."
        )
    if join_type not in ("inner", "left", "right", "full"):
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) has unsupported joinType '{join_type}'."
        )

    left_rows = upstream_batches[0]
    right_rows = upstream_batches[1]
    right_index: dict[Any, list[dict[str, Any]]] = {}
    for r in right_rows:
        right_index.setdefault(r.get(right_key), []).append(r)

    matched_right_keys: set[Any] = set()
    output: list[dict[str, Any]] = []
    for lrow in left_rows:
        key = lrow.get(left_key)
        matches = right_index.get(key)
        if matches:
            matched_right_keys.add(key)
            for rrow in matches:
                merged = dict(lrow)
                for rk, rv in rrow.items():
                    merged[rk if rk not in merged else f"right_{rk}"] = rv
                output.append(merged)
        elif join_type in ("left", "full"):
            output.append(dict(lrow))

    if join_type in ("right", "full"):
        for rrow in right_rows:
            if rrow.get(right_key) not in matched_right_keys:
                output.append(dict(rrow))

    return DagNodeTransformResult(
        rows=output,
        rejected_rows=[],
        input_rows=len(left_rows) + len(right_rows),
        output_rows=len(output),
        rejected_count=0,
        operation=f"join:{join_type}",
    )


def _execute_aggregate(
    node_id: str,
    component_id: str,
    config: dict[str, Any],
    rows: list[dict[str, Any]],
) -> DagNodeTransformResult:
    group_by = [str(c) for c in (config.get("groupBy") or []) if str(c).strip()]
    aggregations = config.get("aggregations") or []
    if not isinstance(aggregations, list) or not aggregations:
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) requires non-empty 'aggregations' list in config."
        )

    groups: dict[tuple[Any, ...], list[dict[str, Any]]] = {}
    for r in rows:
        key = tuple(r.get(col) for col in group_by)
        groups.setdefault(key, []).append(r)

    output: list[dict[str, Any]] = []
    for key, grp_rows in groups.items():
        agg_row: dict[str, Any] = {col: key[idx] for idx, col in enumerate(group_by)}
        for spec in aggregations:
            if not isinstance(spec, dict):
                continue
            fn = str(spec.get("fn") or "count").strip().lower()
            col = str(spec.get("column") or "").strip()
            alias = str(spec.get("alias") or f"{fn}_{col or 'rows'}").strip()
            if fn == "count":
                agg_row[alias] = len(grp_rows) if not col else sum(1 for r in grp_rows if r.get(col) is not None)
            else:
                vals = [r.get(col) for r in grp_rows if r.get(col) is not None]
                if not vals:
                    agg_row[alias] = None
                elif fn == "sum":
                    agg_row[alias] = sum(float(v) for v in vals)
                elif fn == "avg":
                    agg_row[alias] = sum(float(v) for v in vals) / len(vals)
                elif fn == "min":
                    agg_row[alias] = min(vals)
                elif fn == "max":
                    agg_row[alias] = max(vals)
                else:
                    raise PermanentConfigurationError(
                        f"Node '{node_id}' ({component_id}) uses unsupported aggregation '{fn}'."
                    )
        output.append(agg_row)

    return DagNodeTransformResult(
        rows=output,
        rejected_rows=[],
        input_rows=len(rows),
        output_rows=len(output),
        rejected_count=0,
        operation="aggregate",
    )


def execute_dag_transform_node(
    *,
    node_id: str,
    component_id: str,
    config: dict[str, Any],
    upstream_batches: list[list[dict[str, Any]]],
) -> DagNodeTransformResult:
    """Execute a single visual DAG transformation node using its actual config.

    Never silently skips unknown or unsupported components.
    """
    normalized = _normalize_component(component_id)
    op = COMPONENT_OPERATION_MAP.get(normalized)
    if op is None:
        raise PermanentConfigurationError(
            f"Unsupported node '{node_id}' (component='{component_id}'). "
            f"Supported operations: {', '.join(sorted(set(COMPONENT_OPERATION_MAP.values())))}."
        )

    if op == "join":
        return _execute_join(node_id, component_id, config, upstream_batches)

    combined: list[dict[str, Any]] = []
    for batch in upstream_batches:
        combined.extend(batch)

    if op == "union":
        dedupe = bool(config.get("distinct", False))
        if dedupe:
            res = apply_transforms_python(combined, [TransformStep(op="deduplicate", keep="first")])
            return DagNodeTransformResult(
                rows=list(res.valid_batch),
                rejected_rows=[],
                input_rows=len(combined),
                output_rows=res.valid_rows,
                rejected_count=0,
                operation="union_distinct",
            )
        return DagNodeTransformResult(
            rows=combined,
            rejected_rows=[],
            input_rows=len(combined),
            output_rows=len(combined),
            rejected_count=0,
            operation="union_all",
        )

    if op == "sql_transform":
        sql_text = str(config.get("sql") or config.get("query") or "").strip()
        if not sql_text:
            raise PermanentConfigurationError(
                f"Node '{node_id}' ({component_id}) requires 'sql' query in config."
            )
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) uses SQL transformation which requires the DuckDB SQL runner "
            "with read-only sandboxing enabled on the worker runtime."
        )

    if op in ("select", "drop_columns", "trim", "upper", "lower"):
        columns = [str(c) for c in (config.get("columns") or []) if str(c).strip()]
        res = apply_transforms_python(combined, [TransformStep(op=op, columns=columns)])
        return DagNodeTransformResult(
            rows=list(res.valid_batch),
            rejected_rows=list(res.rejected_batch),
            input_rows=len(combined),
            output_rows=res.valid_rows,
            rejected_count=res.rejected_rows,
            operation=op,
        )

    if op in ("rename", "cast"):
        mapping_raw = config.get("mapping") or config.get("columnMappings") or {}
        mapping = {str(k): str(v) for k, v in mapping_raw.items()} if isinstance(mapping_raw, dict) else {}
        res = apply_transforms_python(combined, [TransformStep(op=op, mapping=mapping)])
        return DagNodeTransformResult(
            rows=list(res.valid_batch),
            rejected_rows=list(res.rejected_batch),
            input_rows=len(combined),
            output_rows=res.valid_rows,
            rejected_count=res.rejected_rows,
            operation=op,
        )

    if op == "deduplicate":
        subset = [str(c) for c in (config.get("subset") or config.get("keys") or []) if str(c).strip()]
        keep = str(config.get("keep") or "last").strip().lower()
        res = apply_transforms_python(combined, [TransformStep(op="deduplicate", subset=subset, keep=keep)])
        return DagNodeTransformResult(
            rows=list(res.valid_batch),
            rejected_rows=[],
            input_rows=len(combined),
            output_rows=res.valid_rows,
            rejected_count=0,
            operation="deduplicate",
        )

    if op == "not_null_filter":
        cols = [str(c) for c in (config.get("columns") or []) if str(c).strip()]
        col = str(config.get("column") or "").strip() or None
        res = apply_transforms_python(combined, [TransformStep(op="not_null_filter", column=col, columns=cols)])
        return DagNodeTransformResult(
            rows=list(res.valid_batch),
            rejected_rows=list(res.rejected_batch),
            input_rows=len(combined),
            output_rows=res.valid_rows,
            rejected_count=res.rejected_rows,
            operation="not_null_filter",
        )

    if op == "range_filter":
        col = str(config.get("column") or "").strip() or None
        res = apply_transforms_python(
            combined,
            [
                TransformStep(
                    op="range_filter",
                    column=col,
                    min_value=config.get("minValue"),
                    max_value=config.get("maxValue"),
                )
            ],
        )
        return DagNodeTransformResult(
            rows=list(res.valid_batch),
            rejected_rows=list(res.rejected_batch),
            input_rows=len(combined),
            output_rows=res.valid_rows,
            rejected_count=res.rejected_rows,
            operation="range_filter",
        )

    if op == "filter":
        conditions = config.get("conditions")
        if not isinstance(conditions, list) or not conditions:
            if config.get("column"):
                conditions = [config]
            else:
                raise PermanentConfigurationError(
                    f"Node '{node_id}' ({component_id}) requires 'conditions' (or 'column'/'operator'/'value') in config."
                )
        mode = str(config.get("matchMode") or "all").strip().lower()
        kept: list[dict[str, Any]] = []
        for row in combined:
            results = [_eval_predicate(row, c) for c in conditions if isinstance(c, dict)]
            passed = all(results) if mode == "all" else any(results)
            if passed:
                kept.append(dict(row))
        return DagNodeTransformResult(
            rows=kept,
            rejected_rows=[],
            input_rows=len(combined),
            output_rows=len(kept),
            rejected_count=0,
            operation="filter",
        )

    if op == "derived_column":
        derivations = config.get("columns") or config.get("derivations")
        if not isinstance(derivations, list) or not derivations:
            if config.get("targetColumn") and (config.get("fn") or config.get("op")):
                derivations = [config]
            else:
                raise PermanentConfigurationError(
                    f"Node '{node_id}' ({component_id}) requires 'derivations' list (or 'targetColumn' + 'fn') in config."
                )
        output: list[dict[str, Any]] = []
        for row in combined:
            updated = dict(row)
            for item in derivations:
                if not isinstance(item, dict):
                    continue
                target = str(item.get("targetColumn") or item.get("name") or "").strip()
                if not target:
                    raise PermanentConfigurationError(
                        f"Node '{node_id}' ({component_id}) derived column entry is missing 'targetColumn'."
                    )
                updated[target] = _eval_derived_expression(updated, item)
            output.append(updated)
        return DagNodeTransformResult(
            rows=output,
            rejected_rows=[],
            input_rows=len(combined),
            output_rows=len(output),
            rejected_count=0,
            operation="derived_column",
        )

    if op == "sort":
        sort_cols = config.get("orderBy") or config.get("columns")
        if not isinstance(sort_cols, list) or not sort_cols:
            raise PermanentConfigurationError(
                f"Node '{node_id}' ({component_id}) requires non-empty 'orderBy' or 'columns' in config."
            )
        output = [dict(r) for r in combined]
        # Apply stable sort in reverse order so primary key wins.
        for item in reversed(sort_cols):
            if isinstance(item, dict):
                col = str(item.get("column") or "").strip()
                desc = str(item.get("direction") or "asc").strip().lower() == "desc"
            else:
                col = str(item).strip()
                desc = False
            if not col:
                continue
            output.sort(key=lambda r, c=col: (r.get(c) is None, str(r.get(c)) if r.get(c) is not None else ""), reverse=desc)
        return DagNodeTransformResult(
            rows=output,
            rejected_rows=[],
            input_rows=len(combined),
            output_rows=len(output),
            rejected_count=0,
            operation="sort",
        )

    if op == "aggregate":
        return _execute_aggregate(node_id, component_id, config, combined)

    if op == "conditional":
        target = str(config.get("targetColumn") or "").strip()
        condition = config.get("condition")
        if not target or not isinstance(condition, dict):
            raise PermanentConfigurationError(
                f"Node '{node_id}' ({component_id}) requires 'targetColumn' and 'condition' dict in config."
            )
        then_val = config.get("thenValue")
        else_val = config.get("elseValue")
        output = []
        for row in combined:
            updated = dict(row)
            updated[target] = then_val if _eval_predicate(row, condition) else else_val
            output.append(updated)
        return DagNodeTransformResult(
            rows=output,
            rejected_rows=[],
            input_rows=len(combined),
            output_rows=len(output),
            rejected_count=0,
            operation="conditional",
        )

    if op == "data_quality":
        rules = config.get("rules") or []
        if not isinstance(rules, list) or not rules:
            raise PermanentConfigurationError(
                f"Node '{node_id}' ({component_id}) requires non-empty 'rules' list in config."
            )
        valid_rows: list[dict[str, Any]] = []
        rejected: list[dict[str, Any]] = []
        for row in combined:
            violations: list[str] = []
            for rule in rules:
                if not isinstance(rule, dict):
                    continue
                if not _eval_predicate(row, rule):
                    violations.append(str(rule.get("name") or rule.get("column") or "rule_failed"))
            if violations:
                bad = dict(row)
                bad["_reject_reason"] = ";".join(violations)
                rejected.append(bad)
            else:
                valid_rows.append(dict(row))
        return DagNodeTransformResult(
            rows=valid_rows,
            rejected_rows=rejected,
            input_rows=len(combined),
            output_rows=len(valid_rows),
            rejected_count=len(rejected),
            operation="data_quality",
        )

    raise PermanentConfigurationError(
        f"Node '{node_id}' ({component_id}) maps to unimplemented operation '{op}'."
    )
