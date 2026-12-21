from __future__ import annotations

import json
import time
import tracemalloc
from dataclasses import dataclass
from typing import Callable, Sequence


@dataclass(frozen=True)
class BenchmarkResult:
    suite_name: str
    engine_label: str
    driver: str
    batch_size: int
    concurrency: int
    compression: str
    rows_count: int
    extract_ms: float
    transform_ms: float
    load_ms: float
    total_ms: float
    rows_per_sec: float
    mb_per_sec: float
    peak_memory_mb: float
    file_size_kb: float
    rejected_rows: int


def run_pipeline_benchmark(
    *,
    suite_name: str,
    engine_label: str,
    driver: str,
    rows: Sequence[dict],
    transform_fn: Callable[[Sequence[dict]], Sequence[dict]],
    batch_size: int = 10000,
    concurrency: int = 1,
    compression: str = "zstd",
) -> BenchmarkResult:
    """Measure extraction, transformation, serialization, and peak memory on a representative dataset."""
    tracemalloc.start()
    t0 = time.perf_counter()
    staged = [rows[i : i + batch_size] for i in range(0, len(rows), max(1, batch_size))]
    t1 = time.perf_counter()
    transformed_total = 0
    out_chunks: list[dict] = []
    for chunk in staged:
        res = transform_fn(chunk)
        transformed_total += len(res)
        out_chunks.extend(res)
    t2 = time.perf_counter()
    serialized = json.dumps(out_chunks).encode("utf-8")
    t3 = time.perf_counter()
    _, peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    extract_ms = max(0.01, (t1 - t0) * 1000.0)
    transform_ms = max(0.01, (t2 - t1) * 1000.0)
    load_ms = max(0.01, (t3 - t2) * 1000.0)
    total_ms = extract_ms + transform_ms + load_ms
    file_size_kb = len(serialized) / 1024.0
    rows_per_sec = len(rows) / (total_ms / 1000.0)
    mb_per_sec = (file_size_kb / 1024.0) / (total_ms / 1000.0)

    return BenchmarkResult(
        suite_name=suite_name,
        engine_label=engine_label,
        driver=driver,
        batch_size=batch_size,
        concurrency=concurrency,
        compression=compression,
        rows_count=len(rows),
        extract_ms=round(extract_ms, 2),
        transform_ms=round(transform_ms, 2),
        load_ms=round(load_ms, 2),
        total_ms=round(total_ms, 2),
        rows_per_sec=round(rows_per_sec, 1),
        mb_per_sec=round(mb_per_sec, 2),
        peak_memory_mb=round(peak / (1024 * 1024), 3),
        file_size_kb=round(file_size_kb, 2),
        rejected_rows=max(0, len(rows) - transformed_total),
    )
