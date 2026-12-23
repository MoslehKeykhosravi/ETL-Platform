"""Durable pull-based PostgreSQL queue consumer for the Python ETL worker.

Full lifecycle with lease fencing:
1. Atomically claim queued or lease-expired jobs via POST /api/internal/v1/jobs/claim
   receiving a monotonic `lease_generation` and cryptographic `lease_token`.
2. Maintain lease ownership via background heartbeat (POST /api/internal/v1/jobs/{id}/heartbeat).
   Any heartbeat rejection, lease mismatch, or network failure interrupts execution immediately
   (fail-closed) so the worker never writes or reports success after losing its lease.
3. Fetch short-lived scoped credential envelopes (POST /api/internal/v1/executions/{code}/credentials)
   strictly in memory — fail closed on error instead of falling back to global env vars.
4. Execute job via ExecutionEngine with lease fencing metadata propagated to callbacks.
5. Report idempotent completion (POST /api/internal/v1/jobs/{id}/complete) with retry/dead-letter semantics.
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
from ..transformation.polars_runner import TransformStep
from .engine import ExecutionEngine, ExecutionSpec

logger = logging.getLogger("meridian.etl.queue_consumer")


class QueueTransport(Protocol):
    def claim_job(self, worker_id: str, lease_seconds: int) -> dict[str, Any] | None: ...
    def heartbeat_job(
        self,
        job_id: int,
        worker_id: str,
        lease_seconds: int,
        *,
        lease_token: str | None = None,
        lease_generation: int | None = None,
    ) -> dict[str, Any]: ...
    def complete_job(
        self,
        job_id: int,
        worker_id: str,
        *,
        succeeded: bool,
        cancelled: bool = False,
        error_message: str | None = None,
        lease_token: str | None = None,
        lease_generation: int | None = None,
    ) -> dict[str, Any]: ...
    def fetch_credentials(
        self,
        execution_code: str,
        worker_id: str,
        ttl_seconds: int = 300,
        *,
        lease_token: str | None = None,
        lease_generation: int | None = None,
    ) -> dict[str, Any]: ...


class ControlPlaneQueueClient:
    """Stdlib HTTP client targeting Next.js control-plane /api/internal/v1/* endpoints."""

    def __init__(
        self,
        control_plane_url: str,
        worker_api_token: str,
        *,
        worker_id: str | None = None,
        timeout_seconds: float = 15.0,
    ) -> None:
        self._base_url = control_plane_url.strip().rstrip("/")
        self._token = worker_api_token.strip()
        self._worker_id = worker_id.strip() if worker_id else None
        self._timeout = timeout_seconds

    def _post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        url = f"{self._base_url}{path}"
        data = json.dumps(body, default=str).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self._token}",
        }
        if self._worker_id:
            headers["X-Worker-Id"] = self._worker_id
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")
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

    def heartbeat_job(
        self,
        job_id: int,
        worker_id: str,
        lease_seconds: int,
        *,
        lease_token: str | None = None,
        lease_generation: int | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"workerId": worker_id, "leaseSeconds": lease_seconds}
        if lease_token:
            body["leaseToken"] = lease_token
        if lease_generation is not None:
            body["leaseGeneration"] = int(lease_generation)
        return self._post(f"/api/internal/v1/jobs/{int(job_id)}/heartbeat", body)

    def complete_job(
        self,
        job_id: int,
        worker_id: str,
        *,
        succeeded: bool,
        cancelled: bool = False,
        error_message: str | None = None,
        lease_token: str | None = None,
        lease_generation: int | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "workerId": worker_id,
            "succeeded": bool(succeeded),
            "cancelled": bool(cancelled),
        }
        if lease_token:
            payload["leaseToken"] = lease_token
        if lease_generation is not None:
            payload["leaseGeneration"] = int(lease_generation)
        if error_message:
            payload["errorMessage"] = error_message[:1000]
        return self._post(f"/api/internal/v1/jobs/{int(job_id)}/complete", payload)

    def fetch_credentials(
        self,
        execution_code: str,
        worker_id: str,
        ttl_seconds: int = 300,
        *,
        lease_token: str | None = None,
        lease_generation: int | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"workerId": worker_id, "ttlSeconds": ttl_seconds}
        if lease_token:
            body["leaseToken"] = lease_token
        if lease_generation is not None:
            body["leaseGeneration"] = int(lease_generation)
        return self._post(
            f"/api/internal/v1/executions/{execution_code}/credentials",
            body,
        )


def _parse_transforms_list(raw_transforms: Any) -> list[TransformStep]:
    if not isinstance(raw_transforms, list):
        return []
    steps: list[TransformStep] = []
    for item in raw_transforms:
        if not isinstance(item, dict) or not item.get("op"):
            continue
        steps.append(
            TransformStep(
                op=str(item["op"]),
                columns=[str(c) for c in (item.get("columns") or [])],
                mapping={str(k): str(v) for k, v in (item.get("mapping") or {}).items()}
                if isinstance(item.get("mapping"), dict)
                else {},
                subset=[str(c) for c in (item.get("subset") or [])],
                keep=str(item.get("keep") or "last"),
                column=str(item["column"]) if item.get("column") else None,
                min_value=item.get("minValue", item.get("min_value")),
                max_value=item.get("maxValue", item.get("max_value")),
            )
        )
    return steps


def spec_from_job_payload(
    job: dict[str, Any],
    *,
    worker_api_token: str | None = None,
    source_credentials: dict[str, Any] | None = None,
    destination_credentials: dict[str, Any] | None = None,
) -> ExecutionSpec:
    """Build an ExecutionSpec from a durable execution_jobs row, preserving full versioned config."""
    payload = job.get("payload_json") or job.get("payloadJson") or {}
    if not isinstance(payload, dict):
        payload = {}

    dag = payload.get("dag") if isinstance(payload.get("dag"), dict) else None
    execution_code = str(
        payload.get("executionCode") or job.get("execution_code") or job.get("executionCode")
    )
    tenant_id = int(payload.get("tenantId") or job.get("tenant_id") or job.get("tenantId") or 0)
    pipeline_id = int(payload.get("pipelineId") or 0)
    lease_token = job.get("lease_token") or job.get("leaseToken")
    raw_gen = job.get("lease_generation") if "lease_generation" in job else job.get("leaseGeneration")
    lease_generation = int(raw_gen) if raw_gen is not None else None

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
        partition_column=payload.get("partitionColumn"),
        watermark_before=payload.get("watermarkBefore"),
        watermark_end=payload.get("watermarkEnd"),
        custom_query=payload.get("customQuery"),
        overlap_minutes=int(payload.get("overlapMinutes") or 15),
        transforms=_parse_transforms_list(payload.get("transforms")),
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
        lease_token=str(lease_token) if lease_token else None,
        lease_generation=lease_generation,
    )


class DurableQueueConsumer:
    """Background polling consumer with lease fencing, fail-closed heartbeats, and crash recovery."""

    def __init__(
        self,
        transport: QueueTransport,
        engine: ExecutionEngine,
        *,
        worker_id: str,
        worker_api_token: str | None = None,
        envelope_master_secret: str | None = None,
        envelope_previous_secrets: tuple[str, ...] | list[str] | None = None,
        lease_seconds: int = 300,
        poll_interval_seconds: float = 2.0,
        heartbeat_interval_seconds: float | None = None,
        max_consecutive_heartbeat_failures: int = 1,
        fail_closed_on_credential_error: bool = True,
        sleep_fn: Callable[[float], None] = time.sleep,
    ) -> None:
        self._transport = transport
        self._engine = engine
        self._worker_id = worker_id
        self._worker_api_token = worker_api_token
        self._envelope_secret = envelope_master_secret or worker_api_token
        self._envelope_previous_secrets = tuple(
            s.strip() for s in (envelope_previous_secrets or ()) if s and s.strip()
        )
        self._lease_seconds = max(30, min(int(lease_seconds), 3600))
        self._poll_interval = max(0.05, float(poll_interval_seconds))
        self._heartbeat_interval = (
            max(0.05, float(heartbeat_interval_seconds))
            if heartbeat_interval_seconds is not None
            else max(10.0, self._lease_seconds / 3.0)
        )
        self._max_hb_failures = max(1, int(max_consecutive_heartbeat_failures))
        self._fail_closed_creds = fail_closed_on_credential_error
        self._sleep_fn = sleep_fn
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def _call_heartbeat(
        self,
        job_id: int,
        lease_token: str | None,
        lease_generation: int | None,
    ) -> dict[str, Any]:
        try:
            return self._transport.heartbeat_job(
                job_id,
                self._worker_id,
                self._lease_seconds,
                lease_token=lease_token,
                lease_generation=lease_generation,
            )
        except TypeError:
            # Backward compatibility with custom minimal test transports.
            return self._transport.heartbeat_job(job_id, self._worker_id, self._lease_seconds)

    def _call_complete(
        self,
        job_id: int,
        *,
        succeeded: bool,
        cancelled: bool,
        error_message: str | None,
        lease_token: str | None,
        lease_generation: int | None,
    ) -> dict[str, Any]:
        try:
            return self._transport.complete_job(
                job_id,
                self._worker_id,
                succeeded=succeeded,
                cancelled=cancelled,
                error_message=error_message,
                lease_token=lease_token,
                lease_generation=lease_generation,
            )
        except TypeError:
            return self._transport.complete_job(
                job_id,
                self._worker_id,
                succeeded=succeeded,
                cancelled=cancelled,
                error_message=error_message,
            )

    def _call_fetch_credentials(
        self,
        execution_code: str,
        lease_token: str | None,
        lease_generation: int | None,
    ) -> dict[str, Any]:
        try:
            return self._transport.fetch_credentials(
                execution_code,
                self._worker_id,
                lease_token=lease_token,
                lease_generation=lease_generation,
            )
        except TypeError:
            return self._transport.fetch_credentials(execution_code, self._worker_id)

    def _run_heartbeat_loop(
        self,
        job_id: int,
        execution_code: str,
        done: threading.Event,
        lease_lost: threading.Event,
        lease_token: str | None,
        lease_generation: int | None,
    ) -> None:
        consecutive_failures = 0
        while not done.wait(self._heartbeat_interval):
            try:
                hb = self._call_heartbeat(job_id, lease_token, lease_generation)
                consecutive_failures = 0
                if isinstance(hb, dict) and hb.get("cancelled"):
                    self._engine.request_cancel(execution_code)
                    return
                if isinstance(hb, dict) and hb.get("renewed") is False:
                    logger.warning(
                        "Lease heartbeat stopped renewing for job=%s exec=%s: %s",
                        job_id,
                        execution_code,
                        hb.get("reason"),
                    )
                    lease_lost.set()
                    self._engine.request_cancel(execution_code)
                    return
            except Exception as exc:
                consecutive_failures += 1
                logger.warning(
                    "Heartbeat failure %d/%d for job=%s exec=%s: %s",
                    consecutive_failures,
                    self._max_hb_failures,
                    job_id,
                    execution_code,
                    exc,
                )
                if consecutive_failures >= self._max_hb_failures:
                    # Fail closed: never assume lease remains valid after failed heartbeat.
                    lease_lost.set()
                    self._engine.request_cancel(execution_code)
                    return

    def _resolve_credentials(
        self,
        execution_code: str,
        tenant_id: int,
        *,
        lease_token: str | None = None,
        lease_generation: int | None = None,
        dry_run: bool = False,
    ) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
        if not self._envelope_secret:
            return None, None
        try:
            res = self._call_fetch_credentials(execution_code, lease_token, lease_generation)
        except Exception as exc:
            logger.warning("Credential envelope fetch failed for %s: %s", execution_code, exc)
            if self._fail_closed_creds and not dry_run:
                raise RuntimeError(
                    f"Credential retrieval failed for execution '{execution_code}'; refusing to fall back to global credentials."
                ) from exc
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
                previous_master_secrets=self._envelope_previous_secrets,
            )
        if isinstance(dst_env, dict):
            dest_creds = decrypt_credential_envelope(
                dst_env,
                expected_tenant_id=tenant_id,
                expected_purpose="execution",
                expected_subject=execution_code,
                master_secret=self._envelope_secret,
                previous_master_secrets=self._envelope_previous_secrets,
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
        dry_run = bool(payload.get("dryRun", False)) if isinstance(payload, dict) else False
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
        raw_token = job.get("lease_token") or job.get("leaseToken")
        lease_token = str(raw_token) if raw_token else None
        raw_gen = job.get("lease_generation") if "lease_generation" in job else job.get("leaseGeneration")
        lease_generation = int(raw_gen) if raw_gen is not None else None

        hb_done = threading.Event()
        lease_lost = threading.Event()
        hb_thread = threading.Thread(
            target=self._run_heartbeat_loop,
            args=(job_id, execution_code, hb_done, lease_lost, lease_token, lease_generation),
            daemon=True,
            name=f"meridian-hb-{job_id}",
        )
        hb_thread.start()

        try:
            source_creds, dest_creds = self._resolve_credentials(
                execution_code,
                tenant_id,
                lease_token=lease_token,
                lease_generation=lease_generation,
                dry_run=dry_run,
            )
            spec = spec_from_job_payload(
                job,
                worker_api_token=self._worker_api_token,
                source_credentials=source_creds,
                destination_credentials=dest_creds,
            )
            state = self._engine.execute(spec, retry_number=max(0, attempt_count - 1))

            # If heartbeat failed or lease was lost during execution, never report success.
            if lease_lost.is_set():
                err_msg = f"Lease lost while executing '{execution_code}'; execution aborted to prevent split-brain writes."
                completion = self._call_complete(
                    job_id,
                    succeeded=False,
                    cancelled=False,
                    error_message=err_msg,
                    lease_token=lease_token,
                    lease_generation=lease_generation,
                )
                return {
                    "job_id": job_id,
                    "execution_code": execution_code,
                    "status": "lease_lost",
                    "succeeded": False,
                    "cancelled": False,
                    "lease_lost": True,
                    "error": err_msg,
                    "completion": completion,
                }

            succeeded = state.status in ("succeeded", "partially_succeeded")
            cancelled = state.status == "cancelled"
            completion = self._call_complete(
                job_id,
                succeeded=succeeded,
                cancelled=cancelled,
                error_message=None if succeeded or cancelled else state.error_message,
                lease_token=lease_token,
                lease_generation=lease_generation,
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
            completion = self._call_complete(
                job_id,
                succeeded=False,
                cancelled=False,
                error_message=err_msg,
                lease_token=lease_token,
                lease_generation=lease_generation,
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
        self._thread = threading.Thread(
            target=self._loop,
            daemon=True,
            name=f"meridian-consumer-{self._worker_id}",
        )
        self._thread.start()

    def stop(self, timeout_seconds: float = 5.0) -> None:
        self._stop_event.set()
        if self._thread:
            self._thread.join(timeout=timeout_seconds)
            self._thread = None
