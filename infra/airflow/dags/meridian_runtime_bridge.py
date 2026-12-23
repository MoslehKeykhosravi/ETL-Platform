"""Optional Airflow bridge for Meridian.

Airflow is used only as an external scheduler. Pipeline execution remains on the
Meridian Python Data Plane worker. This DAG verifies that the control plane and
worker are reachable; it does not run a second ETL engine.
"""

from __future__ import annotations

import os
import urllib.request
from datetime import datetime

from airflow import DAG
from airflow.operators.python import PythonOperator


def _get(url: str) -> str:
    with urllib.request.urlopen(url, timeout=8) as response:
        return response.read().decode("utf-8")


def check_meridian_runtime() -> str:
    control_plane = os.environ.get("MERIDIAN_CONTROL_PLANE_URL", "http://host.docker.internal:3000").rstrip("/")
    worker = os.environ.get("MERIDIAN_WORKER_URL", "http://host.docker.internal:8080").rstrip("/")
    health = _get(f"{control_plane}/api/v1/health")
    worker_health = _get(f"{worker}/health")
    return f"control_plane={health[:180]} worker={worker_health[:180]}"


with DAG(
    dag_id="meridian_runtime_bridge",
    description="Verify Meridian control plane and Data Plane worker health without executing ETL.",
    start_date=datetime(2026, 1, 1),
    schedule="@hourly",
    catchup=False,
    tags=["meridian", "orchestration"],
) as dag:
    PythonOperator(
        task_id="check_meridian_runtime",
        python_callable=check_meridian_runtime,
    )
