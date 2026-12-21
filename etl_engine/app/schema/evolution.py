from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Sequence

CLASSIFICATION_RANK = {
    "compatible": 0,
    "requires_mapping": 1,
    "requires_approval": 2,
    "potentially_destructive": 3,
    "incompatible": 4,
}


@dataclass(frozen=True)
class ColumnSpec:
    name: str
    data_type: str
    nullable: bool = True
    precision: int | None = None
    scale: int | None = None
    max_length: int | None = None
    primary_key: bool = False


@dataclass(frozen=True)
class SchemaChange:
    kind: str
    column: str
    classification: str
    detail: str
    destructive: bool = False
    previous_column: str | None = None
    before: str | None = None
    after: str | None = None


@dataclass(frozen=True)
class SchemaDiffResult:
    classification: str
    safe_auto_apply: bool
    changes: list[SchemaChange] = field(default_factory=list)
    preserved_destination_columns: list[str] = field(default_factory=list)


def _normalize_family(raw_type: str) -> str:
    base = re.sub(r"\(.*\)", "", raw_type.lower()).strip()
    if base in {"int", "integer", "bigint", "smallint", "tinyint", "int64", "int32"}:
        return "int"
    if base in {"decimal", "numeric", "float", "double", "real", "float64", "number"}:
        return "decimal"
    if base in {"varchar", "nvarchar", "char", "nchar", "text", "string", "utf8"}:
        return "string"
    if base in {"date", "datetime", "datetime2", "timestamp", "timestamptz"}:
        return "datetime"
    if base in {"bool", "boolean", "bit"}:
        return "boolean"
    return base


def _name_tokens(name: str) -> set[str]:
    snake = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", name).lower()
    return {t for t in re.split(r"[^a-z0-9]+", snake) if t}


def _jaccard(a: str, b: str) -> float:
    ta, tb = _name_tokens(a), _name_tokens(b)
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


def compare_schemas(
    source_columns: Sequence[ColumnSpec],
    target_columns: Sequence[ColumnSpec],
) -> SchemaDiffResult:
    """Compare source and target schemas without ever recommending automatic column drops."""
    src_map = {c.name: c for c in source_columns}
    dst_map = {c.name: c for c in target_columns}
    added = [c for c in source_columns if c.name not in dst_map]
    removed = [c for c in target_columns if c.name not in src_map]

    changes: list[SchemaChange] = []
    matched_added: set[str] = set()
    matched_removed: set[str] = set()
    preserved: list[str] = []

    for add_col in added:
        best_col: ColumnSpec | None = None
        best_score = 0.0
        for rem_col in removed:
            if rem_col.name in matched_removed:
                continue
            if _normalize_family(add_col.data_type) != _normalize_family(rem_col.data_type):
                continue
            score = _jaccard(add_col.name, rem_col.name)
            if score >= 0.33 and score > best_score:
                best_col = rem_col
                best_score = score
        if best_col is not None:
            matched_added.add(add_col.name)
            matched_removed.add(best_col.name)
            changes.append(
                SchemaChange(
                    kind="renamed_candidate",
                    column=add_col.name,
                    previous_column=best_col.name,
                    before=f"{best_col.name} ({best_col.data_type})",
                    after=f"{add_col.name} ({add_col.data_type})",
                    classification="requires_mapping",
                    detail=f"Possible rename {best_col.name} -> {add_col.name}; configure explicit mapping.",
                    destructive=False,
                )
            )

    for add_col in added:
        if add_col.name in matched_added:
            continue
        changes.append(
            SchemaChange(
                kind="added",
                column=add_col.name,
                after=f"{add_col.data_type} {'NULL' if add_col.nullable else 'NOT NULL'}",
                classification="compatible" if add_col.nullable else "requires_approval",
                detail=(
                    f"New nullable column {add_col.name} can be added safely."
                    if add_col.nullable
                    else f"New NOT NULL column {add_col.name} requires default or approval."
                ),
            )
        )

    for rem_col in removed:
        if rem_col.name in matched_removed:
            continue
        preserved.append(rem_col.name)
        changes.append(
            SchemaChange(
                kind="removed",
                column=rem_col.name,
                before=rem_col.data_type,
                classification="potentially_destructive",
                detail=f"Column {rem_col.name} missing in source; preserved in destination.",
                destructive=True,
            )
        )

    for src in source_columns:
        dst = dst_map.get(src.name)
        if dst is None:
            continue
        if _normalize_family(src.data_type) != _normalize_family(dst.data_type):
            changes.append(
                SchemaChange(
                    kind="type_changed",
                    column=src.name,
                    before=dst.data_type,
                    after=src.data_type,
                    classification="incompatible",
                    detail=f"Incompatible type family change {dst.data_type} -> {src.data_type}.",
                    destructive=True,
                )
            )
        if src.nullable != dst.nullable:
            tightening = dst.nullable and not src.nullable
            changes.append(
                SchemaChange(
                    kind="nullability_changed",
                    column=src.name,
                    before="NULL" if dst.nullable else "NOT NULL",
                    after="NULL" if src.nullable else "NOT NULL",
                    classification="requires_approval" if tightening else "compatible",
                    detail=f"Nullability changed on {src.name}.",
                )
            )
        if src.primary_key != dst.primary_key:
            changes.append(
                SchemaChange(
                    kind="primary_key_changed",
                    column=src.name,
                    before="PK" if dst.primary_key else "non-PK",
                    after="PK" if src.primary_key else "non-PK",
                    classification="incompatible",
                    detail=f"Primary key membership changed on {src.name}.",
                    destructive=True,
                )
            )
        if src.max_length is not None and dst.max_length is not None and src.max_length < dst.max_length:
            changes.append(
                SchemaChange(
                    kind="length_changed",
                    column=src.name,
                    before=str(dst.max_length),
                    after=str(src.max_length),
                    classification="potentially_destructive",
                    detail=f"String length narrowed from {dst.max_length} to {src.max_length}.",
                    destructive=True,
                )
            )

    worst = "compatible"
    for change in changes:
        if CLASSIFICATION_RANK[change.classification] > CLASSIFICATION_RANK[worst]:
            worst = change.classification

    return SchemaDiffResult(
        classification=worst,
        safe_auto_apply=(worst == "compatible"),
        changes=changes,
        preserved_destination_columns=preserved,
    )
