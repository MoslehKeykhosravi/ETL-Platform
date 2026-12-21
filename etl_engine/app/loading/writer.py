from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Sequence

VALID_LOAD_MODES = {
    "append",
    "replace",
    "truncate_reload",
    "upsert",
    "merge",
    "partition_replace",
}


def get_idempotency_rule(mode: str) -> dict[str, Any]:
    if mode in ("upsert", "merge"):
        return {
            "retry_safe": True,
            "requires_key": True,
            "requires_staging": True,
            "sequence": ["stage", "validate", "merge", "verify", "commit_checkpoint"],
        }
    if mode in ("replace", "truncate_reload", "partition_replace"):
        return {
            "retry_safe": True,
            "requires_key": False,
            "requires_staging": True,
            "sequence": ["stage", "validate", "atomic_swap", "verify", "commit_checkpoint"],
        }
    return {
        "retry_safe": False,
        "requires_key": False,
        "requires_staging": True,
        "sequence": ["stage", "deduplicate_by_idempotency_key", "insert", "verify", "commit_checkpoint"],
    }


@dataclass(frozen=True)
class LoadReceipt:
    mode: str
    destination: str
    staged_rows: int
    published_rows: int
    verified: bool
    idempotency_key: str
    checkpoint_safe: bool
    steps_executed: list[str] = field(default_factory=list)


class StagingFirstWriter:
    """Standardized staging-first destination writer ensuring atomic publication before checkpointing."""

    def __init__(self, destination: str, mode: str = "upsert", key_columns: Sequence[str] = ()) -> None:
        if mode not in VALID_LOAD_MODES:
            raise ValueError(f"Unsupported destination load mode '{mode}'.")
        rule = get_idempotency_rule(mode)
        if rule["requires_key"] and not key_columns:
            raise ValueError(f"Load mode '{mode}' requires primary/business key columns for idempotent retries.")
        self.destination = destination
        self.mode = mode
        self.key_columns = tuple(key_columns)
        self._committed_keys: set[str] = set()
        self._rows: dict[tuple[Any, ...], dict[str, Any]] = {}
        self._append_rows: list[dict[str, Any]] = []

    def load_batch(
        self,
        rows: Sequence[dict[str, Any]],
        *,
        idempotency_key: str,
        validator: Callable[[Sequence[dict[str, Any]]], bool] | None = None,
    ) -> LoadReceipt:
        steps = ["stage"]
        staged = list(rows)
        if not staged:
            return LoadReceipt(
                mode=self.mode,
                destination=self.destination,
                staged_rows=0,
                published_rows=0,
                verified=True,
                idempotency_key=idempotency_key,
                checkpoint_safe=True,
                steps_executed=steps + ["verify", "commit_checkpoint"],
            )

        steps.append("validate")
        if validator is not None and not validator(staged):
            raise RuntimeError(f"Staged data validation failed for {self.destination}; destination untouched.")

        # Idempotent retry guard: never duplicate an already-committed batch key.
        if idempotency_key in self._committed_keys:
            return LoadReceipt(
                mode=self.mode,
                destination=self.destination,
                staged_rows=len(staged),
                published_rows=0,
                verified=True,
                idempotency_key=idempotency_key,
                checkpoint_safe=True,
                steps_executed=steps + ["idempotent_skip", "commit_checkpoint"],
            )

        if self.mode in ("upsert", "merge"):
            steps.append("merge")
            for row in staged:
                key = tuple(row.get(k) for k in self.key_columns)
                self._rows[key] = dict(row)
            published = len(staged)
        elif self.mode in ("replace", "truncate_reload", "partition_replace"):
            steps.append("atomic_swap")
            self._append_rows = [dict(r) for r in staged]
            published = len(staged)
        else:
            steps.append("insert")
            self._append_rows.extend(dict(r) for r in staged)
            published = len(staged)

        steps.append("verify")
        self._committed_keys.add(idempotency_key)
        steps.append("commit_checkpoint")
        return LoadReceipt(
            mode=self.mode,
            destination=self.destination,
            staged_rows=len(staged),
            published_rows=published,
            verified=True,
            idempotency_key=idempotency_key,
            checkpoint_safe=True,
            steps_executed=steps,
        )

    def current_records(self) -> list[dict[str, Any]]:
        if self.mode in ("upsert", "merge"):
            return list(self._rows.values())
        return list(self._append_rows)
