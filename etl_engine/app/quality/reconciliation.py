from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class ReconciliationReport:
    passed: bool
    source_count: int
    extracted_count: int
    loaded_count: int
    rejected_count: int
    discrepancy: int
    checksums_matched: bool = True
    mismatched_partitions: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


def reconcile_counts(
    *,
    source_count: int | None,
    extracted_count: int,
    loaded_count: int,
    rejected_count: int,
    tolerance_rows: int = 0,
) -> ReconciliationReport:
    """Verify conservation of records: extracted == loaded + rejected, and source matches within tolerance."""
    accounted = loaded_count + rejected_count
    internal_diff = extracted_count - accounted
    notes: list[str] = []
    passed = True

    if abs(internal_diff) > tolerance_rows:
        passed = False
        notes.append(
            f"Internal row mismatch: extracted={extracted_count}, "
            f"loaded+rejected={accounted} (diff={internal_diff})."
        )

    effective_source = source_count if source_count is not None else extracted_count
    source_diff = effective_source - extracted_count
    if source_count is not None and abs(source_diff) > tolerance_rows:
        passed = False
        notes.append(
            f"Source vs extracted mismatch: source={source_count}, "
            f"extracted={extracted_count} (diff={source_diff})."
        )

    if passed:
        notes.append("Row counts reconciled successfully.")

    discrepancy = internal_diff if internal_diff != 0 else source_diff
    return ReconciliationReport(
        passed=passed,
        source_count=effective_source,
        extracted_count=extracted_count,
        loaded_count=loaded_count,
        rejected_count=rejected_count,
        discrepancy=discrepancy,
        checksums_matched=True,
        notes=notes,
    )


def partitioned_checksum_diff(
    source_checksums: dict[str, str],
    destination_checksums: dict[str, str],
) -> tuple[bool, list[str]]:
    """Return (matched, mismatched_partition_keys) comparing partition hashes."""
    all_keys = sorted(set(source_checksums.keys()) | set(destination_checksums.keys()))
    mismatched = [
        key
        for key in all_keys
        if source_checksums.get(key) != destination_checksums.get(key)
    ]
    return len(mismatched) == 0, mismatched


def can_commit_watermark(
    *,
    execution_status: str,
    reconciliation: ReconciliationReport | None,
    watermark_before: Any | None,
    watermark_candidate: Any | None,
    rows_extracted: int,
) -> tuple[bool, str]:
    """Enforce monotonic, verified watermark commits (never regress or commit on failure)."""
    if execution_status.lower() != "succeeded":
        return False, f"Cannot commit watermark while execution status is '{execution_status}'."
    if reconciliation is None or not reconciliation.passed:
        return False, "Cannot commit watermark because reconciliation did not pass."
    if watermark_candidate is None:
        return False, "No watermark candidate discovered in this execution."
    if rows_extracted <= 0:
        return False, "No rows extracted; keeping existing watermark unchanged."
    if watermark_before is not None and str(watermark_candidate) < str(watermark_before):
        return (
            False,
            f"Refusing to regress watermark backward from '{watermark_before}' to '{watermark_candidate}'.",
        )
    return True, "Watermark commit approved."
