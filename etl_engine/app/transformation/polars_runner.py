from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Sequence

from ..exceptions import PermanentConfigurationError

ALLOWED_TRANSFORM_OPS = frozenset(
    {
        "select",
        "rename",
        "cast",
        "trim",
        "upper",
        "lower",
        "deduplicate",
        "not_null_filter",
        "range_filter",
        "drop_columns",
    }
)

_ALLOWED_CAST_TYPES = {
    "str": str,
    "string": str,
    "utf8": str,
    "int": int,
    "int64": int,
    "float": float,
    "float64": float,
    "bool": bool,
    "boolean": bool,
}


@dataclass(frozen=True)
class TransformStep:
    """Declarative, metadata-driven transform step (never executes arbitrary eval/code)."""

    op: str
    columns: list[str] = field(default_factory=list)
    mapping: dict[str, str] = field(default_factory=dict)
    subset: list[str] = field(default_factory=list)
    keep: str = "last"
    column: str | None = None
    min_value: float | None = None
    max_value: float | None = None


@dataclass
class TransformResult:
    valid_batch: Any
    rejected_batch: Any
    input_rows: int
    valid_rows: int
    rejected_rows: int
    engine: str
    notes: list[str] = field(default_factory=list)


def validate_transform_steps(steps: Sequence[TransformStep]) -> None:
    """Validate transform pipeline metadata before opening connectors or reading data."""
    for idx, step in enumerate(steps):
        if step.op not in ALLOWED_TRANSFORM_OPS:
            raise PermanentConfigurationError(
                f"Transform step #{idx} uses disallowed operation '{step.op}'."
            )
        if step.op in ("select", "trim", "upper", "lower", "drop_columns") and not step.columns:
            raise PermanentConfigurationError(
                f"Transform step #{idx} ('{step.op}') requires non-empty 'columns'."
            )
        if step.op in ("rename", "cast") and not step.mapping:
            raise PermanentConfigurationError(
                f"Transform step #{idx} ('{step.op}') requires non-empty 'mapping'."
            )
        if step.op == "cast":
            for col, dtype in step.mapping.items():
                if dtype.lower() not in _ALLOWED_CAST_TYPES:
                    raise PermanentConfigurationError(
                        f"Transform step #{idx} ('cast') has unsupported dtype '{dtype}' for column '{col}'."
                    )
        if step.op == "deduplicate" and step.keep not in ("first", "last"):
            raise PermanentConfigurationError(
                f"Transform step #{idx} ('deduplicate') keep must be 'first' or 'last'."
            )
        if step.op == "not_null_filter" and not (step.column or step.columns):
            raise PermanentConfigurationError(
                f"Transform step #{idx} ('not_null_filter') requires 'column' or 'columns'."
            )
        if step.op == "range_filter":
            if not step.column:
                raise PermanentConfigurationError(
                    f"Transform step #{idx} ('range_filter') requires 'column'."
                )
            if step.min_value is None and step.max_value is None:
                raise PermanentConfigurationError(
                    f"Transform step #{idx} ('range_filter') requires min_value or max_value."
                )


def _cast_scalar(val: Any, target: str) -> Any:
    if val is None:
        return None
    key = target.lower()
    if key in ("bool", "boolean"):
        if isinstance(val, bool):
            return val
        if isinstance(val, str):
            return val.strip().lower() in ("1", "true", "yes", "y")
        return bool(val)
    return _ALLOWED_CAST_TYPES[key](val)


def apply_transforms_python(
    rows: list[dict[str, Any]],
    steps: Sequence[TransformStep],
) -> TransformResult:
    """Pure-Python row transform runner used for lightweight tests and fallback execution."""
    validate_transform_steps(steps)
    input_count = len(rows)
    valid: list[dict[str, Any]] = [dict(r) for r in rows]
    rejected: list[dict[str, Any]] = []
    notes: list[str] = []

    for step in steps:
        op = step.op
        if op == "select":
            valid = [{c: r.get(c) for c in step.columns} for r in valid]
        elif op == "drop_columns":
            drop_set = set(step.columns)
            valid = [{k: v for k, v in r.items() if k not in drop_set} for r in valid]
        elif op == "rename":
            valid = [{step.mapping.get(k, k): v for k, v in r.items()} for r in valid]
        elif op == "trim":
            for r in valid:
                for col in step.columns:
                    if isinstance(r.get(col), str):
                        r[col] = r[col].strip()
        elif op == "upper":
            for r in valid:
                for col in step.columns:
                    if isinstance(r.get(col), str):
                        r[col] = r[col].upper()
        elif op == "lower":
            for r in valid:
                for col in step.columns:
                    if isinstance(r.get(col), str):
                        r[col] = r[col].lower()
        elif op == "cast":
            next_valid: list[dict[str, Any]] = []
            for r in valid:
                try:
                    updated = dict(r)
                    for col, dtype in step.mapping.items():
                        if col in updated:
                            updated[col] = _cast_scalar(updated[col], dtype)
                    next_valid.append(updated)
                except (ValueError, TypeError) as exc:
                    bad = dict(r)
                    bad["_reject_reason"] = f"cast_error:{exc}"
                    rejected.append(bad)
            valid = next_valid
        elif op == "deduplicate":
            keys = step.subset or (list(valid[0].keys()) if valid else [])
            if step.keep == "first":
                seen: set[tuple[Any, ...]] = set()
                deduped: list[dict[str, Any]] = []
                for r in valid:
                    sig = tuple(r.get(k) for k in keys)
                    if sig not in seen:
                        seen.add(sig)
                        deduped.append(r)
                valid = deduped
            else:
                index_map: dict[tuple[Any, ...], dict[str, Any]] = {}
                order: list[tuple[Any, ...]] = []
                for r in valid:
                    sig = tuple(r.get(k) for k in keys)
                    if sig not in index_map:
                        order.append(sig)
                    index_map[sig] = r
                valid = [index_map[sig] for sig in order]
        elif op == "not_null_filter":
            cols = [step.column] if step.column else step.columns
            next_valid = []
            for r in valid:
                missing = [c for c in cols if r.get(c) is None]
                if missing:
                    bad = dict(r)
                    bad["_reject_reason"] = f"null_value:{','.join(missing)}"
                    rejected.append(bad)
                else:
                    next_valid.append(r)
            valid = next_valid
        elif op == "range_filter":
            col = step.column
            assert col is not None
            next_valid = []
            for r in valid:
                val = r.get(col)
                out_of_range = False
                if val is None:
                    out_of_range = True
                else:
                    if step.min_value is not None and val < step.min_value:
                        out_of_range = True
                    if step.max_value is not None and val > step.max_value:
                        out_of_range = True
                if out_of_range:
                    bad = dict(r)
                    bad["_reject_reason"] = f"range_violation:{col}"
                    rejected.append(bad)
                else:
                    next_valid.append(r)
            valid = next_valid

    return TransformResult(
        valid_batch=valid,
        rejected_batch=rejected,
        input_rows=input_count,
        valid_rows=len(valid),
        rejected_rows=len(rejected),
        engine="python-fallback",
        notes=notes,
    )


def _apply_transforms_polars(batch: Any, steps: Sequence[TransformStep], pl: Any) -> TransformResult:
    df = pl.from_arrow(batch) if hasattr(batch, "num_rows") and not isinstance(batch, pl.DataFrame) else batch
    input_count = df.height
    rejected_frames: list[Any] = []

    polars_type_map = {
        "str": pl.Utf8,
        "string": pl.Utf8,
        "utf8": pl.Utf8,
        "int": pl.Int64,
        "int64": pl.Int64,
        "float": pl.Float64,
        "float64": pl.Float64,
        "bool": pl.Boolean,
        "boolean": pl.Boolean,
    }

    for step in steps:
        op = step.op
        if op == "select":
            df = df.select(step.columns)
        elif op == "drop_columns":
            df = df.drop([c for c in step.columns if c in df.columns])
        elif op == "rename":
            df = df.rename(step.mapping)
        elif op == "trim":
            df = df.with_columns([pl.col(c).cast(pl.Utf8).str.strip_chars() for c in step.columns if c in df.columns])
        elif op == "upper":
            df = df.with_columns([pl.col(c).cast(pl.Utf8).str.to_uppercase() for c in step.columns if c in df.columns])
        elif op == "lower":
            df = df.with_columns([pl.col(c).cast(pl.Utf8).str.to_lowercase() for c in step.columns if c in df.columns])
        elif op == "cast":
            df = df.with_columns(
                [pl.col(c).cast(polars_type_map[dtype.lower()], strict=False) for c, dtype in step.mapping.items() if c in df.columns]
            )
        elif op == "deduplicate":
            df = df.unique(subset=step.subset or None, keep=step.keep, maintain_order=True)
        elif op == "not_null_filter":
            cols = [step.column] if step.column else step.columns
            cond = pl.lit(True)
            for col in cols:
                cond = cond & pl.col(col).is_not_null()
            bad = df.filter(~cond)
            if bad.height > 0:
                rejected_frames.append(bad.with_columns(pl.lit(f"null_value:{','.join(cols)}").alias("_reject_reason")))
            df = df.filter(cond)
        elif op == "range_filter":
            assert step.column is not None
            cond = pl.col(step.column).is_not_null()
            if step.min_value is not None:
                cond = cond & (pl.col(step.column) >= step.min_value)
            if step.max_value is not None:
                cond = cond & (pl.col(step.column) <= step.max_value)
            bad = df.filter(~cond)
            if bad.height > 0:
                rejected_frames.append(bad.with_columns(pl.lit(f"range_violation:{step.column}").alias("_reject_reason")))
            df = df.filter(cond)

    rejected_df = pl.concat(rejected_frames, how="diagonal_relaxed") if rejected_frames else None
    return TransformResult(
        valid_batch=df.to_arrow(),
        rejected_batch=rejected_df.to_arrow() if rejected_df is not None else None,
        input_rows=input_count,
        valid_rows=df.height,
        rejected_rows=rejected_df.height if rejected_df is not None else 0,
        engine="polars",
    )


def apply_transforms(
    batch: Any,
    steps: Sequence[TransformStep],
    *,
    prefer_polars: bool = True,
) -> TransformResult:
    """Apply declarative transforms via Polars for Arrow batches, with Python dict fallback."""
    validate_transform_steps(steps)
    if isinstance(batch, list):
        return apply_transforms_python(batch, steps)
    if not steps:
        row_count = int(batch.num_rows) if hasattr(batch, "num_rows") else len(batch)
        return TransformResult(
            valid_batch=batch,
            rejected_batch=None,
            input_rows=row_count,
            valid_rows=row_count,
            rejected_rows=0,
            engine="passthrough",
        )
    if prefer_polars:
        try:
            import polars as pl  # type: ignore[import-not-found]
            return _apply_transforms_polars(batch, steps, pl)
        except ImportError:
            pass
    if hasattr(batch, "to_pylist"):
        return apply_transforms_python(batch.to_pylist(), steps)
    raise PermanentConfigurationError(
        f"Unsupported batch payload type '{type(batch).__name__}' and Polars is unavailable."
    )
