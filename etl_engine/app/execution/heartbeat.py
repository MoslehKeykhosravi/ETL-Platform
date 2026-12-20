"""Optional stdlib heartbeat reporter for decoupled Meridian Python workers."""

from __future__ import annotations

import json
import socket
import urllib.request
from typing import Any, Callable


def build_heartbeat_payload(
    *,
    worker_id: str,
    version: str = "2.0.0",
    queue: str = "default",
    active_jobs: int = 0,
    cpu_percent: float = 0.0,
    memory_mb: float = 0.0,
    capabilities: list[str] | None = None,
    hostname: str | None = None,
) -> dict[str, Any]:
    return {
        "workerId": worker_id,
        "hostname": hostname or socket.gethostname(),
        "version": version,
        "queue": queue,
        "activeJobs": max(0, int(active_jobs)),
        "cpuPercent": max(0.0, min(100.0, float(cpu_percent))),
        "memoryMb": max(0.0, float(memory_mb)),
        "capabilities": capabilities
        if capabilities is not None
        else ["sqlserver_adbc", "polars", "parquet", "clickhouse"],
    }


def send_heartbeat(
    control_plane_url: str,
    token: str,
    payload: dict[str, Any],
    *,
    timeout_seconds: float = 5.0,
    opener: Callable[..., Any] = urllib.request.urlopen,
) -> dict[str, Any]:
    url = f"{control_plane_url.rstrip('/')}/api/v1/workers/heartbeat"
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        },
    )
    with opener(req, timeout=timeout_seconds) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {"ok": True}
