from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping, Sequence


@dataclass(frozen=True)
class TenantQuota:
    max_concurrent_pipelines: int = 4
    max_concurrent_nodes: int = 8
    worker_count: int = 4
    memory_limit_mb: int = 4096
    max_batch_size: int = 100000
    backpressure_queue_max: int = 16


@dataclass(frozen=True)
class BackpressureDecision:
    throttle: bool
    recommended_batch_size: int
    reason: str


def evaluate_backpressure(
    *,
    queue_depth: int,
    memory_used_mb: float,
    quota: TenantQuota,
    configured_batch_size: int,
) -> BackpressureDecision:
    mem_ratio = memory_used_mb / max(1, quota.memory_limit_mb)
    q_ratio = queue_depth / max(1, quota.backpressure_queue_max)
    if mem_ratio >= 0.85 or q_ratio >= 0.9:
        return BackpressureDecision(
            throttle=True,
            recommended_batch_size=max(500, min(quota.max_batch_size, int(configured_batch_size * 0.25))),
            reason="High memory or queue pressure; throttling batch size to 25%.",
        )
    if mem_ratio >= 0.7 or q_ratio >= 0.7:
        return BackpressureDecision(
            throttle=True,
            recommended_batch_size=max(1000, min(quota.max_batch_size, int(configured_batch_size * 0.5))),
            reason="Moderate backpressure; halving batch size.",
        )
    return BackpressureDecision(
        throttle=False,
        recommended_batch_size=min(quota.max_batch_size, configured_batch_size),
        reason="Resource headroom healthy.",
    )


@dataclass(frozen=True)
class PlannedNode:
    node_id: str
    dependencies: tuple[str, ...] = ()
    estimated_memory_mb: int = 128


@dataclass
class ParallelPlanResult:
    stages: list[list[str]]
    executed_nodes: list[str] = field(default_factory=list)
    skipped_from_checkpoint: list[str] = field(default_factory=list)
    results: dict[str, Any] = field(default_factory=dict)
    peak_parallelism: int = 0


def build_parallel_stages(nodes: Sequence[PlannedNode]) -> list[list[str]]:
    """Topologically group DAG nodes into independent parallel stages."""
    remaining = {n.node_id: set(n.dependencies) for n in nodes}
    stages: list[list[str]] = []
    while remaining:
        ready = sorted(nid for nid, deps in remaining.items() if not deps)
        if not ready:
            raise ValueError("Cycle detected while compiling DAG execution plan.")
        stages.append(ready)
        for nid in ready:
            del remaining[nid]
        for deps in remaining.values():
            deps.difference_update(ready)
    return stages


def execute_parallel_dag(
    nodes: Sequence[PlannedNode],
    runner: Callable[[str], Any],
    *,
    quota: TenantQuota | None = None,
    completed_checkpoint_nodes: set[str] | None = None,
    active_tenant_pipelines: int = 0,
) -> ParallelPlanResult:
    """Execute independent DAG branches in parallel while honoring tenant quotas and checkpoints."""
    q = quota or TenantQuota()
    if active_tenant_pipelines >= q.max_concurrent_pipelines:
        raise RuntimeError(
            f"Tenant concurrency quota exceeded ({active_tenant_pipelines}/{q.max_concurrent_pipelines} active pipelines)."
        )

    stages = build_parallel_stages(nodes)
    node_map = {n.node_id: n for n in nodes}
    done_before = set(completed_checkpoint_nodes or ())
    outcome = ParallelPlanResult(stages=stages)

    for stage in stages:
        to_run = [nid for nid in stage if nid not in done_before]
        for nid in stage:
            if nid in done_before:
                outcome.skipped_from_checkpoint.append(nid)

        if not to_run:
            continue

        # Respect tenant memory budget by capping concurrent nodes in this stage.
        stage_workers = max(1, min(len(to_run), q.worker_count, q.max_concurrent_nodes))
        est_mem = sum(node_map[nid].estimated_memory_mb for nid in to_run[:stage_workers])
        while stage_workers > 1 and est_mem > q.memory_limit_mb:
            stage_workers -= 1
            est_mem = sum(node_map[nid].estimated_memory_mb for nid in to_run[:stage_workers])

        outcome.peak_parallelism = max(outcome.peak_parallelism, stage_workers)

        if stage_workers == 1:
            for nid in to_run:
                outcome.results[nid] = runner(nid)
                outcome.executed_nodes.append(nid)
        else:
            with ThreadPoolExecutor(max_workers=stage_workers) as pool:
                futures = {pool.submit(runner, nid): nid for nid in to_run}
                for fut in as_completed(futures):
                    nid = futures[fut]
                    outcome.results[nid] = fut.result()
                    outcome.executed_nodes.append(nid)

    return outcome


def check_lineage_connected(
    edges: Mapping[str, Sequence[str]],
    source_node: str,
    destination_node: str,
) -> bool:
    """Verify end-to-end reachability between source and destination lineage nodes."""
    visited: set[str] = set()
    stack = [source_node]
    while stack:
        current = stack.pop()
        if current == destination_node:
            return True
        if current in visited:
            continue
        visited.add(current)
        stack.extend(edges.get(current, ()))
    return False
