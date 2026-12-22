"""Durable pull-based PostgreSQL queue consumer for the Python ETL worker.

Full lifecycle:
1. Atomically claim queued or lease-expired jobs via POST /api/internal/v1/jobs/claim
2. Maintain lease ownership via background heartbeat (POST /api/internal/v1/jobs/{id}/heartbeat)
   and propagate control-plane cancellation signals immediately
3. Fetch short-lived scoped credential envelopes (POST /api/internal/v1/executions/{code}/credentials)
   strictly in memory — never written to disk or logs
4. Execute job via ExecutionEngine (which persists state/logs/checkpoints to disk)
5. Report idempotent completion (POST /api/internal/v1/jobs/{id}/complete) with retry/dead-letter semantics
"""

from __future__ import annotations

import json
import logging
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Callable, Protocol

from ..security_envelopes import decrypt_credential_envelope
from .engine import ExecutionEngine, ExecutionSpec

logger = logging.getLogger("meridian.etl.queue_consumer")


class QueueTransport(Protocol):
    def claim_job(self, worker_id: str, lease_seconds: int) -> dict[str, Any] | None: ...
    def heartbeat_job(self, job_id: int, worker_id: str, lease_seconds: int) -> dict[str, Any]: ...
    def complete_job(
        self,
        job_id: int,
        worker_id: str,
        *,
        succeeded: bool,
        cancelled: bool = False,
        error_message: str | None = None,
    ) -> dict[str, Any]: ...
    def fetch_credentials(
        self,
        execution_code: str,
        worker_id: str,
        ttl_seconds: int = 300,
    ) -> dict[str, Any]: ...


class ControlPlaneQueueClient:
    """Stdlib HTTP client targeting Next.js control-plane /api/internal/v1/* endpoints."""

    def __init__(
        self,
        control_plane_url: str,
        worker_api_token: str,
        *,
        timeout_seconds: float = 15.0,
    ) -> None:
        self._base_url = control_plane_url.strip().rstrip("/")
        self._token = worker_api_token.strip()
        self._timeout = timeout_seconds

    def _post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        url = f"{self._base_url}{path}"
        data = json.dumps(body, default=str).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self._token}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self._timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw.strip() else {}

    def claim_job(self, worker_id: str, lease_seconds: int) -> dict[str, Any] | None:
        res = self._post(
            "/api/internal/v1/jobs/claim",
            {"workerId": worker_id, "leaseSeconds": lease_seconds},
        )
        job = res.get("job")
        return job if isinstance(job, dict) else None

    def heartbeat_job(self, job_id: int, worker_id: str, lease_seconds: int) -> dict[str, Any]:
        return self._post(
            f"/api/internal/v1/jobs/{int(job_id)}/heartbeat",
            {"workerId": worker_id, "leaseSeconds": lease_seconds},
        )

    def complete_job(
        self,
        job_id: int,
        worker_id: str,
        *,
        succeeded: bool,
        cancelled: bool = False,
        error_message: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "workerId": worker_id,
            "succeeded": bool(succeeded),
            "cancelled": bool(cancelled),
        }
        if error_message:
            payload["errorMessage"] = error_message[:1000]
        return self._post(f"/api/internal/v1/jobs/{int(job_id)}/complete", payload)

    def fetch_credentials(
        self,
        execution_code: str,
        worker_id: str,
        ttl_seconds: int = 300,
    ) -> dict[str, Any]:
        return self._post(
            f"/api/internal/v1/executions/{execution_code}/credentials",
            {"workerId": worker_id, "ttlSeconds": ttl_seconds},
        )


def spec_from_job_payload(
    job: dict[str, Any],
    *,
    worker_api_token: str | None = None,
    source_credentials: dict[str, Any] | None = None,
    destination_credentials: dict[str, Any] | None = None,
) -> ExecutionSpec:
    """Build an ExecutionSpec from a durable execution_jobs row."""
    payload = job.get("payload_json") or job.get("payloadJson") or {}
    if not isinstance(payload, dict):
        payload = {}

    dag = payload.get("dag") if isinstance(payload.get("dag"), dict) else None
    execution_code = str(
        payload.get("executionCode") or job.get("execution_code") or job.get("executionCode")
    )
    tenant_id = int(payload.get("tenantId") or job.get("tenant_id") or job.get("tenantId") or 0)
    pipeline_id = int(payload.get("pipelineId") or 0)

    return ExecutionSpec(
        execution_code=execution_code,
        tenant_id=tenant_id,
        pipeline_id=pipeline_id,
        pipeline_version_number=int(payload.get("pipelineVersionNumber") or 1),
        extraction_strategy=str(payload.get("extractionStrategy") or "full"),
        load_strategy=str(payload.get("loadStrategy") or "append"),
        source_table=str(payload.get("sourceTable") or ""),
        destination_table=str(payload.get("destinationTable") or ""),
        watermark_column=payload.get("watermarkColumn"),
        primary_key_column=payload.get("primaryKeyColumn"),
        batch_size=int(payload.get("batchSize") or 50000),
        parallelism=int(payload.get("parallelism") or 2),
        dry_run=bool(payload.get("dryRun", False)),
        resume_from_checkpoint=bool(payload.get("resumeFromCheckpoint", True)),
        callback_url=payload.get("callbackUrl"),
        callback_token=worker_api_token,
        trace_id=payload.get("traceId"),
        dag=dag,
        source_credentials=source_credentials,
        destination_credentials=destination_credentials,
    )


class DurableQueueConsumer:
    """Background polling consumer with lease heartbeats, cancellation propagation, and crash recovery."""

    def __init__(
        self,
        transport: QueueTransport,
        engine: ExecutionEngine,
        *,
        worker_id: str,
        worker_api_token: str | None = None,
        envelope_master_secret: str | None = None,
        lease_seconds: int = 300,
        poll_interval_seconds: float = 2.0,
        heartbeat_interval_seconds: float | None = None,
        sleep_fn: Callable[[float], None] = time.sleep,
    ) -> None:
        self._transport = transport
        self._engine = engine
        self._worker_id = worker_id
        self._worker_api_token = worker_api_token
        self._envelope_secret = envelope_master_secret or worker_api_token
        self._lease_seconds = max(30, min(int(lease_seconds), 3600))
        self._poll_interval = max(0.05, float(poll_interval_seconds))
        self._heartbeat_interval = (
            max(0.05, float(heartbeat_interval_seconds))
            if heartbeat_interval_seconds is not None
            else max(10.0, self._lease_seconds / 3.0)
        )
        self._sleep_fn = sleep_fn
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def _run_heartbeat_loop(self, job_id: int, execution_code: str, done: threading.Event) -> None:
        while not done.wait(self._heartbeat_interval):
            try:
                hb = self._transport.heartbeat_job(job_id, self._worker_id, self._lease_seconds)
                if isinstance(hb, dict) and hb.get("cancelled"):
                    self._engine.request_cancel(execution_code)
                if isinstance(hb, dict) and hb.get("renewed") is False:
                    logger.warning(
                        "Lease heartbeat stopped renewing for job=%s exec=%s: %s",
                        job_id,
                        execution_code,
                        hb.get("reason"),
                    )
                    self._engine.request_cancel(execution_code)
                    return
            except Exception as exc:
                logger.warning("Heartbeat failed for job=%s exec=%s: %s", job_id, execution_code, exc)

    def _resolve_credentials(self, execution_code: str, tenant_id: int) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
        if not self._envelope_secret:
            return None, None
        try:
            res = self._transport.fetch_credentials(execution_code, self._worker_id)
        except Exception as exc:
            logger.warning("Credential envelope fetch failed for %s: %s", execution_code, exc)
            return None, None

        source_creds: dict[str, Any] | None = None
        dest_creds: dict[str, Any] | None = None
        src_env = res.get("sourceEnvelope")
        dst_env = res.get("destinationEnvelope")

        if isinstance(src_env, dict):
            source_creds = decrypt_credential_envelope(
                src_env,
                expected_tenant_id=tenant_id,
                expected_purpose="execution",
                expected_subject=execution_code,
                master_secret=self._envelope_secret,
            )
        if isinstance(dst_env, dict):
            dest_creds = decrypt_credential_envelope(
                dst_env,
                expected_tenant_id=tenant_id,
                expected_purpose="execution",
                expected_subject=execution_code,
                master_secret=self._envelope_secret,
            )
        return source_creds, dest_creds

    def run_once(self) -> dict[str, Any] | None:
        """Attempt to claim and execute a single durable job. Returns completion summary or None if idle."""
        job = self._transport.claim_job(self._worker_id, self._lease_seconds)
        if not job:
            return None

        job_id = int(job["id"])
        attempt_count = int(job.get("attempt_count") or job.get("attemptCount") or 1)
        payload = job.get("payload_json") or job.get("payloadJson") or {}
        execution_code = str(
            (payload.get("executionCode") if isinstance(payload, dict) else None)
            or job.get("execution_code")
            or job.get("executionCode")
        )
        tenant_id = int(
            (payload.get("tenantId") if isinstance(payload, dict) else None)
            or job.get("tenant_id")
            or job.get("tenantId")
            or 0
        )

        hb_done = threading.Event()
        hb_thread = threading.Thread(
            target=self._run_heartbeat_loop,
            args=(job_id, execution_code, hb_done),
            daemon=True,
            name=f"meridian-hb-{job_id}",
        )
        hb_thread.start()

        try:
            source_creds, dest_creds = self._resolve_credentials(execution_code, tenant_id)
            spec = spec_from_job_payload(
                job,
                worker_api_token=self._worker_api_token,
                source_credentials=source_creds,
                destination_credentials=dest_creds,
            )
            state = self._engine.execute(spec, retry_number=max(0, attempt_count - 1))
            succeeded = state.status in ("succeeded", "partially_succeeded")
            cancelled = state.status == "cancelled"
            completion = self._transport.complete_job(
                job_id,
                self._worker_id,
                succeeded=succeeded,
                cancelled=cancelled,
                error_message=None if succeeded or cancelled else state.error_message,
            )
            return {
                "job_id": job_id,
                "execution_code": execution_code,
                "status": state.status,
                "succeeded": succeeded,
                "cancelled": cancelled,
                "completion": completion,
            }
        except Exception as exc:
            err_msg = str(exc)
            logger.exception("Unhandled consumer failure for job=%s exec=%s", job_id, execution_code)
            completion = self._transport.complete_job(
                job_id,
                self._worker_id,
                succeeded=False,
                cancelled=False,
                error_message=err_msg,
            )
            return {
                "job_id": job_id,
                "execution_code": execution_code,
                "status": "failed",
                "succeeded": False,
                "cancelled": False,
                "error": err_msg,
                "completion": completion,
            }
        finally:
            hb_done.set()
            hb_thread.join(timeout=2.0)

    def _loop(self) -> None:
        backoff = self._poll_interval
        while not self._stop_event.is_set():
            try:
                outcome = self.run_once()
                if outcome is None:
                    backoff = self._poll_interval
                    self._stop_event.wait(self._poll_interval)
                else:
                    backoff = self._poll_interval
            except urllib.error.HTTPError as exc:
                logger.warning("Queue poll HTTP %s; backing off %.1fs", exc.code, backoff)
                self._stop_event.wait(backoff)
                backoff = min(30.0, backoff * 2.0)
            except Exception as exc:
                logger.warning("Queue poll failed (%s); backing off %.1fs", exc, backoff)
                self._stop_event.wait(backoff)
                backoff = min(30.0, backoff * 2.0)

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._loop, daemon=True, name=f"meridian-consumer-{self._worker_id}")
        self._thread.start()

    def stop(self, timeout_seconds: float = 5.0) -> None:
        self._stop_event.set()
        if self._thread:
            self._thread.join(timeout=timeout_seconds)
            self._thread = None
