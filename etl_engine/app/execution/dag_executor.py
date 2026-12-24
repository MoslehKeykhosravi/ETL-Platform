from __future__ import annotations

import time
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


@dataclass(frozen=True)
class DagNode:
    id: str
    component_id: str
    label: str
    category: str
    config: dict[str, Any] = field(default_factory=dict)
    disabled: bool = False


@dataclass(frozen=True)
class DagEdge:
    source: str
    target: str
    condition: str | None = None


def normalize_dag_category(category: str, component_id: str = "") -> str:
    """Map designer categories (`sources`, `destinations`) onto worker execution categories."""
    raw = (category or "").strip().lower()
    aliases = {
        "source": "source",
        "sources": "source",
        "extract": "source",
        "ingestion": "source",
        "destination": "destination",
        "destinations": "destination",
        "load": "destination",
        "sink": "destination",
        "output": "destination",
        "transform": "transform",
        "transforms": "transform",
        "transformations": "transform",
        "data_quality": "transform",
        "custom_code": "transform",
        "utilities": "transform",
    }
    if raw in aliases:
        return aliases[raw]
    component = (component_id or "").strip().lower()
    if component.startswith("src_"):
        return "source"
    if component.startswith("dst_"):
        return "destination"
    return raw or "transform"


def parse_dag_dict(dag: dict[str, Any]) -> tuple[list[DagNode], list[DagEdge]]:
    """Parse raw JSON DAG snapshot (nodes/edges) into strongly typed DagNode & DagEdge lists."""
    raw_nodes = dag.get("nodes") or []
    raw_edges = dag.get("edges") or []
    nodes: list[DagNode] = []
    for raw in raw_nodes:
        if not isinstance(raw, dict):
            continue
        data = raw.get("data") if isinstance(raw.get("data"), dict) else {}
        node_id = str(raw.get("id") or data.get("nodeId") or "").strip()
        component_id = str(
            raw.get("componentId") or data.get("componentId") or raw.get("type") or "generic"
        ).strip()
        label = str(raw.get("label") or data.get("label") or node_id).strip()
        category = normalize_dag_category(
            str(raw.get("category") or data.get("category") or "transform"),
            component_id,
        )
        config = raw.get("config") if isinstance(raw.get("config"), dict) else (
            data.get("config") if isinstance(data.get("config"), dict) else {}
        )
        disabled = bool(raw.get("disabled") or data.get("disabled") or False)
        nodes.append(
            DagNode(
                id=node_id,
                component_id=component_id,
                label=label,
                category=category,
                config=dict(config),
                disabled=disabled,
            )
        )

    edges: list[DagEdge] = []
    for raw in raw_edges:
        if not isinstance(raw, dict):
            continue
        src = str(raw.get("source") or raw.get("from") or "").strip()
        dst = str(raw.get("target") or raw.get("to") or "").strip()
        cond_raw = raw.get("condition")
        condition = str(cond_raw).strip() if isinstance(cond_raw, str) and cond_raw.strip() else None
        if src or dst:
            edges.append(DagEdge(source=src, target=dst, condition=condition))
    return nodes, edges


def validate_and_build_adjacency(
    nodes: list[DagNode],
    edges: list[DagEdge],
) -> tuple[dict[str, DagNode], dict[str, list[str]], dict[str, list[str]], dict[str, list[DagEdge]]]:
    """Validate nodes/edges and return (active_nodes, downstream, upstream, upstream_edges)."""
    all_ids: set[str] = set()
    for node in nodes:
        if not node.id or not node.id.strip():
            raise ValueError("Every DAG node must declare a non-empty 'id'.")
        if node.id in all_ids:
            raise ValueError(f"Duplicate DAG node id detected: '{node.id}'.")
        all_ids.add(node.id)

    active_nodes = {n.id: n for n in nodes if not n.disabled}
    downstream: dict[str, list[str]] = {nid: [] for nid in active_nodes}
    upstream: dict[str, list[str]] = {nid: [] for nid in active_nodes}
    upstream_edges: dict[str, list[DagEdge]] = {nid: [] for nid in active_nodes}

    for edge in edges:
        if not edge.source or not edge.target:
            raise ValueError("DAG edges must specify both 'source' and 'target'.")
        if edge.source == edge.target:
            raise ValueError(f"Self-loop detected on node '{edge.source}'.")
        if edge.source not in all_ids or edge.target not in all_ids:
            raise ValueError(f"Edge references unknown node: '{edge.source}' -> '{edge.target}'.")
        if edge.source in active_nodes and edge.target in active_nodes:
            if edge.target not in downstream[edge.source]:
                downstream[edge.source].append(edge.target)
                upstream[edge.target].append(edge.source)
                upstream_edges[edge.target].append(edge)

    return active_nodes, downstream, upstream, upstream_edges


def compile_dag_stages(nodes: list[DagNode], edges: list[DagEdge]) -> list[list[DagNode]]:
    """Compile execution stages via Kahn's topological sort, completely independent of UI coordinates."""
    active_nodes, downstream, upstream, _ = validate_and_build_adjacency(nodes, edges)
    in_degree = {nid: len(parents) for nid, parents in upstream.items()}

    queue = deque(sorted(nid for nid, deg in in_degree.items() if deg == 0))
    stages: list[list[DagNode]] = []
    visited = 0

    while queue:
        stage_ids = list(queue)
        queue.clear()
        stages.append([active_nodes[nid] for nid in stage_ids])
        visited += len(stage_ids)
        next_ready: list[str] = []
        for nid in stage_ids:
            for nxt in downstream[nid]:
                in_degree[nxt] -= 1
                if in_degree[nxt] == 0:
                    next_ready.append(nxt)
        queue.extend(sorted(next_ready))

    if visited != len(active_nodes):
        raise ValueError("Cycle detected in pipeline DAG.")
    return stages


def execute_dag(
    nodes: list[DagNode],
    edges: list[DagEdge],
    runner: Callable[[DagNode, dict[str, Any]], dict[str, Any]],
    *,
    is_cancelled: Callable[[], bool] | None = None,
    on_node_event: Callable[[DagNode, str, dict[str, Any]], None] | None = None,
    stop_on_failure: bool = True,
) -> dict[str, Any]:
    """Execute compiled DAG stages with branching, join inputs, failure propagation, and cancellation."""
    _, _, upstream, upstream_edges = validate_and_build_adjacency(nodes, edges)
    stages = compile_dag_stages(nodes, edges)

    node_results: dict[str, dict[str, Any]] = {}
    node_statuses: dict[str, str] = {}
    node_timings: dict[str, dict[str, Any]] = {}
    overall_status = "succeeded"
    failed_nodes: list[str] = []
    stages_executed = 0

    for stage in stages:
        stages_executed += 1
        for node in stage:
            if is_cancelled and is_cancelled():
                node_statuses[node.id] = "cancelled"
                if on_node_event:
                    on_node_event(node, "cancelled", {"status": "cancelled"})
                # Mark all remaining unexecuted nodes as cancelled.
                for rem_stage in stages[stages_executed - 1 :]:
                    for rem in rem_stage:
                        if rem.id not in node_statuses:
                            node_statuses[rem.id] = "cancelled"
                return {
                    "status": "cancelled",
                    "stages_executed": stages_executed,
                    "stage_count": len(stages),
                    "node_statuses": node_statuses,
                    "node_results": node_results,
                    "node_timings": node_timings,
                    "failed_nodes": failed_nodes,
                }

            # Failure propagation: skip any node whose upstream parent failed or was skipped due to failure.
            parent_ids = upstream.get(node.id, [])
            failed_parents = [
                pid
                for pid in parent_ids
                if node_statuses.get(pid) in ("failed", "skipped_upstream_failed")
            ]
            if failed_parents:
                reason = f"Skipped because upstream node(s) failed: {', '.join(failed_parents)}."
                node_statuses[node.id] = "skipped_upstream_failed"
                node_results[node.id] = {"status": "skipped_upstream_failed", "reason": reason}
                if on_node_event:
                    on_node_event(node, "skipped_upstream_failed", node_results[node.id])
                continue

            # Conditional edge branching: allow edges marked `when_non_empty` to skip cleanly.
            incoming = upstream_edges.get(node.id, [])
            if incoming and all(e.condition == "when_non_empty" for e in incoming):
                has_rows = any(
                    int((node_results.get(e.source) or {}).get("output_rows", 0)) > 0
                    for e in incoming
                )
                if not has_rows:
                    node_statuses[node.id] = "skipped_branch"
                    node_results[node.id] = {
                        "status": "skipped_branch",
                        "reason": "No upstream rows satisfied conditional branch.",
                    }
                    if on_node_event:
                        on_node_event(node, "skipped_branch", node_results[node.id])
                    continue

            started_at = _utc_now_iso()
            t0 = time.monotonic()
            node_statuses[node.id] = "running"
            if on_node_event:
                on_node_event(node, "running", {"status": "running", "started_at": started_at})

            # Pass explicit upstream parent outputs so join nodes can combine multiple parents.
            upstream_outputs = {pid: node_results[pid] for pid in parent_ids if pid in node_results}

            try:
                res = runner(node, upstream_outputs)
                duration_ms = max(0, int((time.monotonic() - t0) * 1000))
                finished_at = _utc_now_iso()
                status = str(res.get("status", "succeeded"))
                node_results[node.id] = res
                node_statuses[node.id] = status
                node_timings[node.id] = {
                    "started_at": started_at,
                    "finished_at": finished_at,
                    "duration_ms": duration_ms,
                }
                if on_node_event:
                    on_node_event(
                        node,
                        status,
                        {**res, "duration_ms": duration_ms, "finished_at": finished_at},
                    )

                if status == "partially_succeeded" and overall_status == "succeeded":
                    overall_status = "partially_succeeded"
                elif status == "failed":
                    failed_nodes.append(node.id)
                    overall_status = "failed"
                    if stop_on_failure:
                        # Mark downstream dependents explicitly before returning.
                        _mark_downstream_skipped(stages, node_statuses, node_results, upstream)
                        return {
                            "status": "failed",
                            "failed_node": node.id,
                            "failed_nodes": failed_nodes,
                            "stages_executed": stages_executed,
                            "stage_count": len(stages),
                            "node_statuses": node_statuses,
                            "node_results": node_results,
                            "node_timings": node_timings,
                        }
            except Exception as exc:
                from ..exceptions import ExecutionCancelledError

                duration_ms = max(0, int((time.monotonic() - t0) * 1000))
                finished_at = _utc_now_iso()
                err_msg = str(exc)
                if isinstance(exc, ExecutionCancelledError):
                    node_statuses[node.id] = "cancelled"
                    node_results[node.id] = {"status": "cancelled", "error": err_msg}
                    node_timings[node.id] = {
                        "started_at": started_at,
                        "finished_at": finished_at,
                        "duration_ms": duration_ms,
                    }
                    if on_node_event:
                        on_node_event(
                            node,
                            "cancelled",
                            {"status": "cancelled", "error": err_msg, "duration_ms": duration_ms},
                        )
                    for rem_stage in stages[stages_executed - 1 :]:
                        for rem in rem_stage:
                            if rem.id not in node_statuses:
                                node_statuses[rem.id] = "cancelled"
                    return {
                        "status": "cancelled",
                        "stages_executed": stages_executed,
                        "stage_count": len(stages),
                        "node_statuses": node_statuses,
                        "node_results": node_results,
                        "node_timings": node_timings,
                        "failed_nodes": failed_nodes,
                    }
                node_statuses[node.id] = "failed"
                node_results[node.id] = {"status": "failed", "error": err_msg}
                node_timings[node.id] = {
                    "started_at": started_at,
                    "finished_at": finished_at,
                    "duration_ms": duration_ms,
                }
                failed_nodes.append(node.id)
                overall_status = "failed"
                if on_node_event:
                    on_node_event(
                        node,
                        "failed",
                        {"status": "failed", "error": err_msg, "duration_ms": duration_ms},
                    )
                if stop_on_failure:
                    _mark_downstream_skipped(stages, node_statuses, node_results, upstream)
                    return {
                        "status": "failed",
                        "failed_node": node.id,
                        "failed_nodes": failed_nodes,
                        "stages_executed": stages_executed,
                        "stage_count": len(stages),
                        "node_statuses": node_statuses,
                        "node_results": node_results,
                        "node_timings": node_timings,
                    }

    return {
        "status": overall_status,
        "stages_executed": stages_executed,
        "stage_count": len(stages),
        "failed_nodes": failed_nodes,
        "node_statuses": node_statuses,
        "node_results": node_results,
        "node_timings": node_timings,
    }


def _mark_downstream_skipped(
    stages: list[list[DagNode]],
    node_statuses: dict[str, str],
    node_results: dict[str, dict[str, Any]],
    upstream: dict[str, list[str]],
) -> None:
    for stage in stages:
        for node in stage:
            if node.id in node_statuses:
                continue
            parents = upstream.get(node.id, [])
            if any(node_statuses.get(p) in ("failed", "skipped_upstream_failed") for p in parents):
                node_statuses[node.id] = "skipped_upstream_failed"
                node_results[node.id] = {
                    "status": "skipped_upstream_failed",
                    "reason": "Upstream node failed.",
                }
