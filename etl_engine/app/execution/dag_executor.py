from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from typing import Any, Callable


@dataclass(frozen=True)
class DagNode:
    id: str
    component_id: str
    label: str
    category: str
    config: dict[str, Any]
    disabled: bool = False


@dataclass(frozen=True)
class DagEdge:
    source: str
    target: str


def compile_dag_stages(nodes: list[DagNode], edges: list[DagEdge]) -> list[list[DagNode]]:
    """Compile execution stages via Kahn's topological sort, completely independent of UI coordinates."""
    active_nodes = {n.id: n for n in nodes if not n.disabled}
    in_degree: dict[str, int] = {nid: 0 for nid in active_nodes}
    adjacency: dict[str, list[str]] = {nid: [] for nid in active_nodes}

    for edge in edges:
        if edge.source == edge.target:
            raise ValueError(f"Self-loop detected on node '{edge.source}'.")
        if edge.source in active_nodes and edge.target in active_nodes:
            adjacency[edge.source].append(edge.target)
            in_degree[edge.target] += 1

    queue = deque(nid for nid, deg in in_degree.items() if deg == 0)
    stages: list[list[DagNode]] = []
    visited = 0

    while queue:
        stage_ids = list(queue)
        queue.clear()
        stages.append([active_nodes[nid] for nid in stage_ids])
        visited += len(stage_ids)
        for nid in stage_ids:
            for nxt in adjacency[nid]:
                in_degree[nxt] -= 1
                if in_degree[nxt] == 0:
                    queue.append(nxt)

    if visited != len(active_nodes):
        raise ValueError("Cycle detected in pipeline DAG.")
    return stages


def execute_dag(
    nodes: list[DagNode],
    edges: list[DagEdge],
    runner: Callable[[DagNode, dict[str, Any]], dict[str, Any]],
    *,
    is_cancelled: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    """Execute compiled DAG stages sequentially with per-node status tracking and cancellation support."""
    stages = compile_dag_stages(nodes, edges)
    node_results: dict[str, dict[str, Any]] = {}
    node_statuses: dict[str, str] = {}
    overall_status = "succeeded"

    for stage in stages:
        for node in stage:
            if is_cancelled and is_cancelled():
                node_statuses[node.id] = "cancelled"
                return {
                    "status": "cancelled",
                    "stages_executed": len(stages),
                    "node_statuses": node_statuses,
                    "node_results": node_results,
                }
            try:
                node_statuses[node.id] = "running"
                res = runner(node, node_results)
                node_results[node.id] = res
                status = str(res.get("status", "succeeded"))
                node_statuses[node.id] = status
                if status == "partially_succeeded" and overall_status == "succeeded":
                    overall_status = "partially_succeeded"
                elif status == "failed":
                    return {
                        "status": "failed",
                        "failed_node": node.id,
                        "node_statuses": node_statuses,
                        "node_results": node_results,
                    }
            except Exception as exc:
                node_statuses[node.id] = "failed"
                node_results[node.id] = {"status": "failed", "error": str(exc)}
                return {
                    "status": "failed",
                    "failed_node": node.id,
                    "node_statuses": node_statuses,
                    "node_results": node_results,
                }

    return {
        "status": overall_status,
        "stages_executed": len(stages),
        "node_statuses": node_statuses,
        "node_results": node_results,
    }
