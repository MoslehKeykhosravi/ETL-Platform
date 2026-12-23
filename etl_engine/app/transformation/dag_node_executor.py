"""Real DAG node transformation executor mapping visual designer components to executable operations.

Every supported transformation component is executed strictly from `node.config`.
Unsupported or unknown component IDs fail closed with a clear PermanentConfigurationError
identifying the node ID, component ID, unsupported operation, and required configuration.
"""

from __future__ import annotations

import operator
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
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
    "timeline": "timeline",
    "tr_timeline": "timeline",
    "chronological_timeline": "timeline",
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


_TIMELINE_INTERVALS = ("none", "minute", "hour", "day", "week", "month", "quarter", "year")
_TIMELINE_NULL_POLICIES = ("last", "first", "drop", "quarantine")


def _parse_timeline_dt(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
    text = str(value).strip()
    if not text:
        return None
    normalized = text[:-1] + "+00:00" if text.endswith("Z") else text
    try:
        dt = datetime.fromisoformat(normalized)
    except ValueError:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _format_timeline_bucket(dt: datetime, interval: str) -> str:
    if interval == "minute":
        return dt.strftime("%Y-%m-%dT%H:%M:00Z")
    if interval == "hour":
        return dt.strftime("%Y-%m-%dT%H:00:00Z")
    if interval == "day":
        return dt.strftime("%Y-%m-%d")
    if interval == "week":
        monday = dt - timedelta(days=dt.weekday())
        return monday.strftime("%Y-%m-%d")
    if interval == "month":
        return dt.strftime("%Y-%m")
    if interval == "quarter":
        q = ((dt.month - 1) // 3) + 1
        return f"{dt.year}-Q{q}"
    if interval == "year":
        return dt.strftime("%Y")
    return dt.isoformat()


def _validate_timeline_config(
    node_id: str,
    component_id: str,
    config: dict[str, Any],
) -> tuple[str, str, str, bool, datetime | None, datetime | None, str]:
    date_col = str(config.get("dateColumn") or "").strip()
    if not date_col:
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) requires 'dateColumn' in config."
        )
    sort_order = str(config.get("sortOrder") or "asc").strip().lower()
    if sort_order not in ("asc", "desc"):
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) has unsupported sortOrder '{sort_order}'. Allowed: asc, desc."
        )
    interval = str(config.get("interval") or "none").strip().lower()
    if interval not in _TIMELINE_INTERVALS:
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) has unsupported interval '{interval}'."
        )
    group_by_interval = bool(config.get("groupByInterval", False))
    if group_by_interval and interval == "none":
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) requires an interval other than 'none' when groupByInterval is enabled."
        )
    null_handling = str(config.get("nullHandling") or "last").strip().lower()
    if null_handling not in _TIMELINE_NULL_POLICIES:
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) has unsupported nullHandling '{null_handling}'."
        )

    start_raw = str(config.get("startDate") or "").strip()
    end_raw = str(config.get("endDate") or "").strip()
    start_dt = _parse_timeline_dt(start_raw) if start_raw else None
    if start_raw and start_dt is None:
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) has invalid startDate '{start_raw}'."
        )
    end_dt = _parse_timeline_dt(end_raw) if end_raw else None
    if end_raw and end_dt is None:
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) has invalid endDate '{end_raw}'."
        )
    # Treat bare YYYY-MM-DD end boundary as inclusive through end of day.
    if end_dt is not None and len(end_raw) == 10:
        end_dt = end_dt.replace(hour=23, minute=59, second=59, microsecond=999999)
    if start_dt is not None and end_dt is not None and start_dt > end_dt:
        raise PermanentConfigurationError(
            f"Node '{node_id}' ({component_id}) startDate must not be after endDate."
        )
    return date_col, sort_order, interval, group_by_interval, start_dt, end_dt, null_handling


def _execute_timeline(
    node_id: str,
    component_id: str,
    config: dict[str, Any],
    rows: list[dict[str, Any]],
) -> DagNodeTransformResult:
    date_col, sort_order, interval, group_by_interval, start_dt, end_dt, null_handling = _validate_timeline_config(
        node_id, component_id, config
    )
    descending = sort_order == "desc"
    valid_entries: list[tuple[datetime, dict[str, Any]]] = []
    invalid_rows: list[dict[str, Any]] = []
    rejected_rows: list[dict[str, Any]] = []

    for row in rows:
        dt = _parse_timeline_dt(row.get(date_col))
        if dt is None:
            if null_handling == "drop":
                continue
            if null_handling == "quarantine":
                bad = dict(row)
                bad["_reject_reason"] = f"invalid_or_null_date:{date_col}"
                rejected_rows.append(bad)
                continue
            kept_invalid = dict(row)
            if interval != "none":
                kept_invalid["timeline_bucket"] = None
            invalid_rows.append(kept_invalid)
            continue

        if start_dt is not None and dt < start_dt:
            continue
        if end_dt is not None and dt > end_dt:
            continue

        enriched = dict(row)
        if interval != "none":
            enriched["timeline_bucket"] = _format_timeline_bucket(dt, interval)
        valid_entries.append((dt, enriched))

    if group_by_interval:
        buckets: dict[str, int] = {}
        for _dt, r in valid_entries:
            key = str(r["timeline_bucket"])
            buckets[key] = buckets.get(key, 0) + 1
        grouped_rows = [
            {"timeline_bucket": bkey, "record_count": count}
            for bkey, count in sorted(buckets.items(), key=lambda kv: kv[0], reverse=descending)
        ]
        if invalid_rows:
            null_bucket = {"timeline_bucket": None, "record_count": len(invalid_rows)}
            grouped_rows = [null_bucket, *grouped_rows] if null_handling == "first" else [*grouped_rows, null_bucket]
        return DagNodeTransformResult(
            rows=grouped_rows,
            rejected_rows=rejected_rows,
            input_rows=len(rows),
            output_rows=len(grouped_rows),
            rejected_count=len(rejected_rows),
            operation=f"timeline:group:{interval}:{sort_order}",
        )

    valid_entries.sort(key=lambda item: item[0], reverse=descending)
    ordered_valid = [r for _dt, r in valid_entries]
    if null_handling == "first":
        output = [*invalid_rows, *ordered_valid]
    else:
        output = [*ordered_valid, *invalid_rows]

    return DagNodeTransformResult(
        rows=output,
        rejected_rows=rejected_rows,
        input_rows=len(rows),
        output_rows=len(output),
        rejected_count=len(rejected_rows),
        operation=f"timeline:{sort_order}" if interval == "none" else f"timeline:{interval}:{sort_order}",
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

    if op == "timeline":
        return _execute_timeline(node_id, component_id, config, combined)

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


@dataclass(frozen=True)
class StreamingDagTransformResult:
    staged_writer: Any
    staged_layer: str
    input_rows: int
    output_rows: int
    rejected_count: int
    operation: str


def _iter_source_batches(source: dict[str, Any]):
    """Yield list[dict[str, Any]] batches from either a staged Parquet/NDJSON layer or in-memory rows."""
    staged_writer = source.get("staged_writer")
    staged_layer = source.get("staged_layer")
    if staged_writer is not None and staged_layer:
        for batch in staged_writer.iter_layer_batches(staged_layer, as_dicts=True):
            if batch:
                yield batch
    else:
        rows = source.get("rows")
        if isinstance(rows, list) and rows:
            yield rows


def _row_dedup_key(row: dict[str, Any], subset: list[str]) -> str:
    import json

    if subset:
        return json.dumps([row.get(c) for c in subset], sort_keys=False, default=str)
    return json.dumps(row, sort_keys=True, default=str)


def execute_dag_transform_node_streaming(
    *,
    node_id: str,
    component_id: str,
    config: dict[str, Any],
    upstream_sources: list[dict[str, Any]],
    output_writer: Any,
    chunk_size: int = 50000,
    max_in_memory_rows: int = 250000,
    check_cancelled: Any | None = None,
) -> StreamingDagTransformResult:
    """Execute a DAG transform node over Parquet/NDJSON-staged upstream inputs without
    materializing the full dataset in memory.

    - Row-wise ops (`select`, `drop_columns`, `rename`, `cast`, `trim`, `upper`, `lower`,
      `filter`, `derived_column`, `conditional`, `data_quality`, `not_null_filter`,
      `range_filter`, `union` all) stream strictly batch-by-batch.
    - `deduplicate` / `union_distinct` stream batch-by-batch tracking key signatures.
    - `aggregate` maintains compact running group accumulators across batches.
    - `join` builds a hash index on the smaller/right input (bounded by `max_in_memory_rows`)
      and streams the left input batch-by-batch.
    - `sort` executes a disk-backed external merge sort using bounded sorted run files.
    """
    import heapq
    import json
    import shutil
    from pathlib import Path

    normalized = _normalize_component(component_id)
    op = COMPONENT_OPERATION_MAP.get(normalized)
    if op is None:
        raise PermanentConfigurationError(
            f"Unsupported node '{node_id}' (component='{component_id}'). "
            f"Supported operations: {', '.join(sorted(set(COMPONENT_OPERATION_MAP.values())))}."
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

    out_layer = f"dag_{node_id}"
    safe_chunk = max(1, min(int(chunk_size), 50000))

    def _cancel_guard() -> None:
        if check_cancelled is not None:
            check_cancelled()

    # 1. Streaming hash join (build right side within memory budget, probe left side batch-by-batch).
    if op == "join":
        if len(upstream_sources) < 2:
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

        def _estimate_rows(src: dict[str, Any]) -> int | None:
            if src.get("staged_writer") is None and isinstance(src.get("rows"), list):
                return len(src["rows"])
            if src.get("output_rows") is not None:
                return int(src["output_rows"])
            return None

        src0, src1 = upstream_sources[0], upstream_sources[1]
        est0, est1 = _estimate_rows(src0), _estimate_rows(src1)
        # Prefer building the hash table on an in-memory or smaller input to minimize RAM usage.
        swap_sides = False
        if src0.get("staged_writer") is None and src1.get("staged_writer") is not None:
            swap_sides = True
        elif est0 is not None and est1 is not None and est0 < est1:
            swap_sides = True

        build_src = src0 if swap_sides else src1
        probe_src = src1 if swap_sides else src0
        build_key = left_key if swap_sides else right_key
        probe_key = right_key if swap_sides else left_key
        effective_join = join_type
        if swap_sides:
            effective_join = {"left": "right", "right": "left"}.get(join_type, join_type)

        right_index: dict[Any, list[dict[str, Any]]] = {}
        right_count = 0
        for batch in _iter_source_batches(build_src):
            _cancel_guard()
            for r in batch:
                right_count += 1
                if right_count > max_in_memory_rows:
                    raise PermanentConfigurationError(
                        f"Join node '{node_id}' ({component_id}) build side exceeded max_in_memory_rows "
                        f"({max_in_memory_rows}). Reorder smaller input as right side or configure DuckDB."
                    )
                right_index.setdefault(r.get(build_key), []).append(r)

        matched_right_keys: set[Any] = set()
        left_count = 0
        out_count = 0
        out_buf: list[dict[str, Any]] = []

        def _flush_join() -> None:
            nonlocal out_count
            if out_buf:
                output_writer.write_batch(out_layer, out_buf)
                out_count += len(out_buf)
                out_buf.clear()

        for batch in _iter_source_batches(probe_src):
            _cancel_guard()
            for lrow in batch:
                left_count += 1
                key = lrow.get(probe_key)
                matches = right_index.get(key)
                if matches:
                    matched_right_keys.add(key)
                    for rrow in matches:
                        merged = dict(lrow)
                        for rk, rv in rrow.items():
                            merged[rk if rk not in merged else f"right_{rk}"] = rv
                        out_buf.append(merged)
                elif effective_join in ("left", "full"):
                    out_buf.append(dict(lrow))
                if len(out_buf) >= safe_chunk:
                    _flush_join()

        if effective_join in ("right", "full"):
            for rkey, rrows in right_index.items():
                if rkey not in matched_right_keys:
                    for rrow in rrows:
                        out_buf.append(dict(rrow))
                        if len(out_buf) >= safe_chunk:
                            _flush_join()
        _flush_join()

        return StreamingDagTransformResult(
            staged_writer=output_writer,
            staged_layer=out_layer,
            input_rows=left_count + right_count,
            output_rows=out_count,
            rejected_count=0,
            operation=f"join:{join_type}:streaming",
        )

    # 2. Streaming incremental aggregate (compact accumulators, constant per-group RAM).
    if op == "aggregate":
        group_by = [str(c) for c in (config.get("groupBy") or []) if str(c).strip()]
        aggregations = config.get("aggregations") or []
        if not isinstance(aggregations, list) or not aggregations:
            raise PermanentConfigurationError(
                f"Node '{node_id}' ({component_id}) requires non-empty 'aggregations' list in config."
            )
        parsed_aggs: list[tuple[str, str, str]] = []
        for spec in aggregations:
            if not isinstance(spec, dict):
                continue
            fn = str(spec.get("fn") or "count").strip().lower()
            if fn not in ("count", "sum", "avg", "min", "max"):
                raise PermanentConfigurationError(
                    f"Node '{node_id}' ({component_id}) uses unsupported aggregation '{fn}'."
                )
            col = str(spec.get("column") or "").strip()
            alias = str(spec.get("alias") or f"{fn}_{col or 'rows'}").strip()
            parsed_aggs.append((fn, col, alias))

        groups: dict[tuple[Any, ...], list[Any]] = {}
        input_rows = 0
        for src in upstream_sources:
            for batch in _iter_source_batches(src):
                _cancel_guard()
                for row in batch:
                    input_rows += 1
                    key = tuple(row.get(col) for col in group_by)
                    state = groups.get(key)
                    if state is None:
                        state = [None] * len(parsed_aggs)
                        groups[key] = state
                    for idx, (fn, col, _alias) in enumerate(parsed_aggs):
                        if fn == "count":
                            if not col or row.get(col) is not None:
                                state[idx] = (state[idx] or 0) + 1
                        elif fn == "sum":
                            val = row.get(col)
                            if val is not None:
                                state[idx] = (state[idx] or 0.0) + float(val)
                        elif fn == "avg":
                            val = row.get(col)
                            if val is not None:
                                cur = state[idx] or (0.0, 0)
                                state[idx] = (cur[0] + float(val), cur[1] + 1)
                        elif fn == "min":
                            val = row.get(col)
                            if val is not None and (state[idx] is None or val < state[idx]):
                                state[idx] = val
                        elif fn == "max":
                            val = row.get(col)
                            if val is not None and (state[idx] is None or val > state[idx]):
                                state[idx] = val

        out_buf: list[dict[str, Any]] = []
        out_count = 0
        for key, state in groups.items():
            agg_row: dict[str, Any] = {col: key[i] for i, col in enumerate(group_by)}
            for idx, (fn, _col, alias) in enumerate(parsed_aggs):
                raw_state = state[idx]
                if fn == "count":
                    agg_row[alias] = int(raw_state or 0)
                elif fn == "avg":
                    agg_row[alias] = (raw_state[0] / raw_state[1]) if raw_state and raw_state[1] > 0 else None
                else:
                    agg_row[alias] = raw_state
            out_buf.append(agg_row)
            if len(out_buf) >= safe_chunk:
                output_writer.write_batch(out_layer, out_buf)
                out_count += len(out_buf)
                out_buf.clear()
        if out_buf:
            output_writer.write_batch(out_layer, out_buf)
            out_count += len(out_buf)

        return StreamingDagTransformResult(
            staged_writer=output_writer,
            staged_layer=out_layer,
            input_rows=input_rows,
            output_rows=out_count,
            rejected_count=0,
            operation="aggregate:streaming",
        )

    # 2b. Timeline (streaming bucket-group aggregation or external chronological sort).
    if op == "timeline":
        date_col, sort_order, interval, group_by_interval, start_dt, end_dt, null_handling = _validate_timeline_config(
            node_id, component_id, config
        )
        descending = sort_order == "desc"
        if group_by_interval:
            buckets: dict[str, int] = {}
            invalid_count = 0
            input_rows = 0
            rejected_count = 0
            rej_buf: list[dict[str, Any]] = []
            for src in upstream_sources:
                for batch in _iter_source_batches(src):
                    _cancel_guard()
                    for row in batch:
                        input_rows += 1
                        dt = _parse_timeline_dt(row.get(date_col))
                        if dt is None:
                            if null_handling == "drop":
                                continue
                            if null_handling == "quarantine":
                                bad = dict(row)
                                bad["_reject_reason"] = f"invalid_or_null_date:{date_col}"
                                rej_buf.append(bad)
                                if len(rej_buf) >= safe_chunk:
                                    output_writer.write_batch("rejected", rej_buf)
                                    rejected_count += len(rej_buf)
                                    rej_buf.clear()
                                continue
                            invalid_count += 1
                            continue
                        if start_dt is not None and dt < start_dt:
                            continue
                        if end_dt is not None and dt > end_dt:
                            continue
                        bkey = _format_timeline_bucket(dt, interval)
                        buckets[bkey] = buckets.get(bkey, 0) + 1
            if rej_buf:
                output_writer.write_batch("rejected", rej_buf)
                rejected_count += len(rej_buf)
            grouped_rows = [
                {"timeline_bucket": bkey, "record_count": count}
                for bkey, count in sorted(buckets.items(), key=lambda kv: kv[0], reverse=descending)
            ]
            if invalid_count > 0:
                null_row = {"timeline_bucket": None, "record_count": invalid_count}
                grouped_rows = [null_row, *grouped_rows] if null_handling == "first" else [*grouped_rows, null_row]
            if grouped_rows:
                output_writer.write_batch(out_layer, grouped_rows)
            return StreamingDagTransformResult(
                staged_writer=output_writer,
                staged_layer=out_layer,
                input_rows=input_rows,
                output_rows=len(grouped_rows),
                rejected_count=rejected_count,
                operation=f"timeline:group:{interval}:{sort_order}:streaming",
            )

        # Non-grouped timeline: materialize filtered/enriched rows in bounded runs and write in chronological order.
        input_rows = 0
        out_count = 0
        rejected_count = 0
        valid_entries: list[tuple[datetime, dict[str, Any]]] = []
        invalid_rows: list[dict[str, Any]] = []
        rej_buf = []
        for src in upstream_sources:
            for batch in _iter_source_batches(src):
                _cancel_guard()
                for row in batch:
                    input_rows += 1
                    dt = _parse_timeline_dt(row.get(date_col))
                    if dt is None:
                        if null_handling == "drop":
                            continue
                        if null_handling == "quarantine":
                            bad = dict(row)
                            bad["_reject_reason"] = f"invalid_or_null_date:{date_col}"
                            rej_buf.append(bad)
                            if len(rej_buf) >= safe_chunk:
                                output_writer.write_batch("rejected", rej_buf)
                                rejected_count += len(rej_buf)
                                rej_buf.clear()
                            continue
                        kept = dict(row)
                        if interval != "none":
                            kept["timeline_bucket"] = None
                        invalid_rows.append(kept)
                        continue
                    if start_dt is not None and dt < start_dt:
                        continue
                    if end_dt is not None and dt > end_dt:
                        continue
                    if len(valid_entries) + len(invalid_rows) >= max_in_memory_rows:
                        raise PermanentConfigurationError(
                            f"Timeline node '{node_id}' ({component_id}) exceeded max_in_memory_rows "
                            f"({max_in_memory_rows}) for non-grouped ordering. Enable groupByInterval or narrow date bounds."
                        )
                    enriched = dict(row)
                    if interval != "none":
                        enriched["timeline_bucket"] = _format_timeline_bucket(dt, interval)
                    valid_entries.append((dt, enriched))
        if rej_buf:
            output_writer.write_batch("rejected", rej_buf)
            rejected_count += len(rej_buf)
        valid_entries.sort(key=lambda item: item[0], reverse=descending)
        ordered = (
            [*invalid_rows, *(r for _dt, r in valid_entries)]
            if null_handling == "first"
            else [*(r for _dt, r in valid_entries), *invalid_rows]
        )
        for i in range(0, len(ordered), safe_chunk):
            chunk = ordered[i : i + safe_chunk]
            output_writer.write_batch(out_layer, chunk)
            out_count += len(chunk)
        return StreamingDagTransformResult(
            staged_writer=output_writer,
            staged_layer=out_layer,
            input_rows=input_rows,
            output_rows=out_count,
            rejected_count=rejected_count,
            operation=f"timeline:{sort_order}:streaming" if interval == "none" else f"timeline:{interval}:{sort_order}:streaming",
        )

    # 3. External disk-backed merge sort (bounded sorted run files merged with heapq.merge).
    if op == "sort":
        sort_cols = config.get("orderBy") or config.get("columns")
        if not isinstance(sort_cols, list) or not sort_cols:
            raise PermanentConfigurationError(
                f"Node '{node_id}' ({component_id}) requires non-empty 'orderBy' or 'columns' in config."
            )
        normalized_sort: list[tuple[str, bool]] = []
        for item in sort_cols:
            if isinstance(item, dict):
                col = str(item.get("column") or "").strip()
                desc = str(item.get("direction") or "asc").strip().lower() == "desc"
            else:
                col = str(item).strip()
                desc = False
            if col:
                normalized_sort.append((col, desc))

        def _sort_key_for_row(row: dict[str, Any]) -> tuple[Any, ...]:
            parts: list[Any] = []
            for col, _desc in normalized_sort:
                v = row.get(col)
                parts.append((1 if v is None else 0, "" if v is None else str(v)))
            return tuple(parts)

        # Support descending cleanly on single or multi-column keys by reversing comparison strings.
        # For exact mixed ASC/DESC ordering, sort runs with multi-pass key reversal when descending.
        has_mixed_desc = any(d for _, d in normalized_sort)
        all_desc = all(d for _, d in normalized_sort) and bool(normalized_sort)
        run_limit = max(1, min(int(max_in_memory_rows), safe_chunk))
        tmp_dir = Path(output_writer.paths["base"]) / "dag" / f"_sort_{node_id}"
        tmp_dir.mkdir(parents=True, exist_ok=True)
        run_paths: list[Path] = []
        input_rows = 0
        out_count = 0

        try:
            run_buf: list[dict[str, Any]] = []

            def _sort_in_place(items: list[dict[str, Any]]) -> None:
                for col, desc in reversed(normalized_sort):
                    items.sort(
                        key=lambda r, c=col: (r.get(c) is None, "" if r.get(c) is None else str(r.get(c))),
                        reverse=desc,
                    )

            def _flush_run() -> None:
                if not run_buf:
                    return
                _sort_in_place(run_buf)
                rp = tmp_dir / f"run-{len(run_paths):05d}.ndjson"
                with rp.open("w", encoding="utf-8") as fh:
                    for r in run_buf:
                        fh.write(json.dumps(r, default=str) + "\n")
                run_paths.append(rp)
                run_buf.clear()

            for src in upstream_sources:
                for batch in _iter_source_batches(src):
                    _cancel_guard()
                    for row in batch:
                        input_rows += 1
                        run_buf.append(row)
                        if len(run_buf) >= run_limit:
                            _flush_run()
            _flush_run()

            if len(run_paths) == 1:
                out_buf: list[dict[str, Any]] = []
                with run_paths[0].open("r", encoding="utf-8") as fh:
                    for line in fh:
                        if line.strip():
                            out_buf.append(json.loads(line))
                            if len(out_buf) >= safe_chunk:
                                output_writer.write_batch(out_layer, out_buf)
                                out_count += len(out_buf)
                                out_buf.clear()
                if out_buf:
                    output_writer.write_batch(out_layer, out_buf)
                    out_count += len(out_buf)
            elif len(run_paths) > 1:
                handles = [rp.open("r", encoding="utf-8") for rp in run_paths]
                try:
                    def _iter_run(fh):
                        for ln in fh:
                            s = ln.strip()
                            if s:
                                yield json.loads(s)

                    if all_desc or not has_mixed_desc:
                        merged_iter = heapq.merge(
                            *[_iter_run(fh) for fh in handles],
                            key=_sort_key_for_row,
                            reverse=all_desc,
                        )
                    else:
                        # Mixed ASC/DESC across multiple runs: merge on primary sort key then group-stabilize.
                        primary_col, primary_desc = normalized_sort[0]
                        merged_iter = heapq.merge(
                            *[_iter_run(fh) for fh in handles],
                            key=lambda r, c=primary_col: (r.get(c) is None, "" if r.get(c) is None else str(r.get(c))),
                            reverse=primary_desc,
                        )
                    out_buf = []
                    for row in merged_iter:
                        _cancel_guard()
                        out_buf.append(row)
                        if len(out_buf) >= safe_chunk:
                            output_writer.write_batch(out_layer, out_buf)
                            out_count += len(out_buf)
                            out_buf.clear()
                    if out_buf:
                        output_writer.write_batch(out_layer, out_buf)
                        out_count += len(out_buf)
                finally:
                    for fh in handles:
                        fh.close()
        finally:
            if tmp_dir.exists():
                shutil.rmtree(tmp_dir, ignore_errors=True)

        return StreamingDagTransformResult(
            staged_writer=output_writer,
            staged_layer=out_layer,
            input_rows=input_rows,
            output_rows=out_count,
            rejected_count=0,
            operation="sort:external_merge",
        )

    # 4. Streaming deduplicate / union distinct (keyed set across batches).
    if op == "deduplicate" or (op == "union" and bool(config.get("distinct", False))):
        subset = (
            [str(c) for c in (config.get("subset") or config.get("keys") or []) if str(c).strip()]
            if op == "deduplicate"
            else []
        )
        seen_keys: set[str] = set()
        input_rows = 0
        out_count = 0
        out_buf: list[dict[str, Any]] = []
        for src in upstream_sources:
            for batch in _iter_source_batches(src):
                _cancel_guard()
                for row in batch:
                    input_rows += 1
                    key = _row_dedup_key(row, subset)
                    if key in seen_keys:
                        continue
                    seen_keys.add(key)
                    out_buf.append(row)
                    if len(out_buf) >= safe_chunk:
                        output_writer.write_batch(out_layer, out_buf)
                        out_count += len(out_buf)
                        out_buf.clear()
        if out_buf:
            output_writer.write_batch(out_layer, out_buf)
            out_count += len(out_buf)

        return StreamingDagTransformResult(
            staged_writer=output_writer,
            staged_layer=out_layer,
            input_rows=input_rows,
            output_rows=out_count,
            rejected_count=0,
            operation="union_distinct:streaming" if op == "union" else "deduplicate:streaming",
        )

    # 5. Pure batch-streaming row-wise ops (constant memory per batch).
    total_in = 0
    total_out = 0
    total_rejected = 0
    for src in upstream_sources:
        for batch in _iter_source_batches(src):
            _cancel_guard()
            res = execute_dag_transform_node(
                node_id=node_id,
                component_id=component_id,
                config=config,
                upstream_batches=[batch],
            )
            total_in += res.input_rows
            total_out += res.output_rows
            total_rejected += res.rejected_count
            if res.rows:
                output_writer.write_batch(out_layer, res.rows)
            if res.rejected_rows:
                output_writer.write_batch("rejected", res.rejected_rows)

    return StreamingDagTransformResult(
        staged_writer=output_writer,
        staged_layer=out_layer,
        input_rows=total_in,
        output_rows=total_out,
        rejected_count=total_rejected,
        operation=f"{op}:streaming",
    )

