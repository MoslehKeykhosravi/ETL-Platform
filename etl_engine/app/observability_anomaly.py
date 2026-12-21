from __future__ import annotations

from dataclasses import dataclass
from statistics import median
from typing import Sequence


@dataclass(frozen=True)
class VolumeAnomalyResult:
    anomaly_flag: bool
    baseline_row_count: int | None
    deviation_pct: float
    severity: str
    reason: str


def evaluate_volume_anomaly(
    *,
    dataset_name: str,
    current_row_count: int,
    historical_row_counts: Sequence[int],
    drop_threshold_pct: float = 50.0,
    spike_threshold_pct: float = 200.0,
    severity_on_anomaly: str = "warning",
) -> VolumeAnomalyResult:
    """Compare current volume to historical median without automatically failing runs."""
    valid = [n for n in historical_row_counts if n >= 0]
    if not valid:
        return VolumeAnomalyResult(False, None, 0.0, "info", "Insufficient historical baseline.")
    base = int(median(valid))
    if base == 0:
        return VolumeAnomalyResult(current_row_count > 0, 0, 0.0, "info", "Historical median is zero.")
    dev = round(((current_row_count - base) / base) * 100.0, 1)
    if dev <= -drop_threshold_pct:
        return VolumeAnomalyResult(
            True,
            base,
            dev,
            severity_on_anomaly,
            f"{dataset_name} extracted {current_row_count:,} rows vs. {base:,} baseline ({dev}% change); flagged for review.",
        )
    if dev >= spike_threshold_pct:
        return VolumeAnomalyResult(
            True,
            base,
            dev,
            severity_on_anomaly,
            f"{dataset_name} extracted {current_row_count:,} rows vs. {base:,} baseline (+{dev}% spike).",
        )
    return VolumeAnomalyResult(False, base, dev, "info", f"Volume within expected band ({dev}% vs. {base:,}).")
