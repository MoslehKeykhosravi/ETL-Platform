from __future__ import annotations

import base64
import hashlib
import hmac
import json
import tempfile
import time
import unittest

from app.config import EngineSettings
from app.execution.dag_executor import DagEdge, DagNode, execute_dag
from app.execution.engine import ExecutionEngine, ExecutionSpec
from app.execution.queue_consumer import DurableQueueConsumer
from app.execution.state_store import PersistentExecutionStateStore
from app.security_envelopes import (
    ENVELOPE_FORMAT,
    EnvelopeError,
    decrypt_credential_envelope,
    derive_envelope_key,
    redact_secrets,
)
from app.worker_services import reprocess_quarantine_service, test_connection_service


def _make_settings(tmp_dir: str) -> EngineSettings:
    return EngineSettings(
        worker_id="test-worker-01",
        parquet_storage_root=tmp_dir,
        checkpoint_dir=tmp_dir,
        parquet_compression="zstd",
        parquet_max_file_mb=64,
        default_batch_size=100,
        min_batch_size=10,
        max_batch_size=1000,
        memory_budget_mb=128,
        max_retries=1,
        retry_base_delay_ms=10,
        retry_max_delay_ms=50,
        watermark_overlap_minutes=5,
        query_timeout_seconds=10,
        control_plane_log_url=None,
        worker_api_token="unit-test-token",
        env="development",
    )


class _FakeQueueTransport:
    def __init__(self, jobs: list[dict], *, cancel_on_heartbeat: bool = False) -> None:
        self.jobs = list(jobs)
        self.cancel_on_heartbeat = cancel_on_heartbeat
        self.heartbeats: list[int] = []
        self.completions: list[dict] = []

    def claim_job(self, worker_id: str, lease_seconds: int):
        if not self.jobs:
            return None
        return self.jobs.pop(0)

    def heartbeat_job(self, job_id: int, worker_id: str, lease_seconds: int):
        self.heartbeats.append(job_id)
        return {"renewed": True, "cancelled": self.cancel_on_heartbeat, "status": "claimed"}

    def complete_job(
        self,
        job_id: int,
        worker_id: str,
        *,
        succeeded: bool,
        cancelled: bool = False,
        error_message: str | None = None,
    ):
        rec = {
            "job_id": job_id,
            "worker_id": worker_id,
            "succeeded": succeeded,
            "cancelled": cancelled,
            "error_message": error_message,
        }
        self.completions.append(rec)
        return {"job": rec, "alreadyCompleted": False}

    def fetch_credentials(self, execution_code: str, worker_id: str, ttl_seconds: int = 300):
        return {}


class TestStage2Reliability(unittest.TestCase):
    def test_persistent_state_store_survives_restart_and_recovers_interrupted(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            settings = _make_settings(tmp)
            engine1 = ExecutionEngine(settings)
            spec = ExecutionSpec(
                execution_code="exec-persist-1",
                tenant_id=1,
                pipeline_id=10,
                pipeline_version_number=1,
                extraction_strategy="full",
                load_strategy="append",
                source_table="public.src",
                destination_table="analytics.dst",
                dry_run=True,
                source_credentials={"password": "do-not-persist-me"},
            )
            state1 = engine1.execute(spec)
            self.assertEqual(state1.status, "succeeded")

            # Simulate worker restart with a brand-new ExecutionEngine instance
            engine2 = ExecutionEngine(settings)
            hydrated = engine2.get_state("exec-persist-1")
            self.assertIsNotNone(hydrated)
            assert hydrated is not None
            self.assertEqual(hydrated.status, "succeeded")
            self.assertGreater(len(engine2.get_logs("exec-persist-1")), 0)

            # Verify credentials were NEVER persisted in the spec JSON
            store = PersistentExecutionStateStore(tmp)
            saved_spec = store.load_spec("exec-persist-1")
            self.assertIsNotNone(saved_spec)
            self.assertNotIn("do-not-persist-me", json.dumps(saved_spec))

            # Simulate crash leaving an execution stuck in 'running'
            store.save_state(
                "exec-crashed-99",
                {"execution_code": "exec-crashed-99", "worker_id": "test-worker-01", "status": "running", "stage": "extracting"},
            )
            recovered = engine2.recover_interrupted_executions()
            self.assertEqual(recovered, ["exec-crashed-99"])
            crashed = engine2.get_state("exec-crashed-99")
            self.assertIsNotNone(crashed)
            assert crashed is not None
            self.assertEqual(crashed.status, "failed")
            self.assertEqual(crashed.error_code, "WORKER_RESTART_INTERRUPTED")

    def test_queue_consumer_claims_executes_dag_and_completes_idempotently(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            settings = _make_settings(tmp)
            engine = ExecutionEngine(settings)
            executed_order: list[str] = []

            def _runner(node: DagNode, upstream: dict, _spec: ExecutionSpec) -> dict:
                executed_order.append(node.id)
                if node.id == "src":
                    return {"status": "succeeded", "output_rows": 2, "rows": [{"id": 1}, {"id": 2}]}
                if node.id == "join":
                    total = sum(int(u.get("output_rows", 0)) for u in upstream.values())
                    return {"status": "succeeded", "input_rows": total, "output_rows": total}
                return {"status": "succeeded", "input_rows": 2, "output_rows": 2}

            engine.set_dag_node_runner(_runner)

            job = {
                "id": 77,
                "attempt_count": 1,
                "execution_code": "exec-dag-77",
                "tenant_id": 1,
                "payload_json": {
                    "executionCode": "exec-dag-77",
                    "tenantId": 1,
                    "pipelineId": 5,
                    "extractionStrategy": "full",
                    "loadStrategy": "append",
                    "sourceTable": "public.a",
                    "destinationTable": "analytics.b",
                    "dryRun": False,
                    "dag": {
                        "nodes": [
                            {"id": "src", "category": "source", "label": "Source"},
                            {"id": "left", "category": "transform", "label": "Left"},
                            {"id": "right", "category": "transform", "label": "Right"},
                            {"id": "join", "category": "transform", "label": "Join"},
                            {"id": "dst", "category": "destination", "label": "Sink"},
                        ],
                        "edges": [
                            {"source": "src", "target": "left"},
                            {"source": "src", "target": "right"},
                            {"source": "left", "target": "join"},
                            {"source": "right", "target": "join"},
                            {"source": "join", "target": "dst"},
                        ],
                    },
                },
            }

            transport = _FakeQueueTransport([job])
            consumer = DurableQueueConsumer(
                transport,
                engine,
                worker_id="test-worker-01",
                worker_api_token="unit-test-token",
                poll_interval_seconds=0.05,
                heartbeat_interval_seconds=5.0,
            )
            outcome = consumer.run_once()
            self.assertIsNotNone(outcome)
            assert outcome is not None
            self.assertTrue(outcome["succeeded"])
            self.assertEqual(executed_order[0], "src")
            self.assertEqual(executed_order[-1], "dst")
            self.assertLess(executed_order.index("left"), executed_order.index("join"))
            self.assertLess(executed_order.index("right"), executed_order.index("join"))
            self.assertEqual(len(transport.completions), 1)
            self.assertTrue(transport.completions[0]["succeeded"])

            # Idle poll returns None cleanly
            self.assertIsNone(consumer.run_once())

    def test_dag_failure_propagation_and_cycle_rejection(self) -> None:
        nodes = [
            DagNode("a", "src", "A", "source"),
            DagNode("b", "tx", "B", "transform"),
            DagNode("c", "dst", "C", "destination"),
        ]
        edges = [DagEdge("a", "b"), DagEdge("b", "c")]

        def _fail_on_b(node: DagNode, _upstream: dict) -> dict:
            if node.id == "b":
                raise RuntimeError("boom")
            return {"status": "succeeded", "output_rows": 1}

        res = execute_dag(nodes, edges, _fail_on_b)
        self.assertEqual(res["status"], "failed")
        self.assertEqual(res["node_statuses"]["a"], "succeeded")
        self.assertEqual(res["node_statuses"]["b"], "failed")
        self.assertEqual(res["node_statuses"]["c"], "skipped_upstream_failed")

        # Cycle rejected
        with self.assertRaises(ValueError):
            execute_dag(nodes, [DagEdge("a", "b"), DagEdge("b", "a")], _fail_on_b)

    def test_credential_envelope_verification_and_redaction(self) -> None:
        secret = "envelope-secret-abc"
        now = int(time.time())
        key = derive_envelope_key(secret)
        iv = b"\x01" * 12
        payload_bytes = json.dumps({"password": "pw-123"}).encode("utf-8")
        # Fake reversible stream for stdlib test injection
        ct = bytes(b ^ 0x5A for b in payload_bytes)
        tag = b"\x02" * 16
        header = {
            "format": ENVELOPE_FORMAT,
            "jti": "test-jti",
            "tenantId": 3,
            "purpose": "execution",
            "subject": "exec-1",
            "iat": now,
            "exp": now + 120,
        }
        aad = f"{header['format']}|{header['tenantId']}|{header['purpose']}|{header['subject']}|{header['iat']}|{header['exp']}|{header['jti']}".encode("utf-8")
        sig = hmac.new(key, aad + b"." + iv + b"." + tag + b"." + ct, hashlib.sha256).digest()
        envelope = {
            **header,
            "iv": base64.b64encode(iv).decode(),
            "authTag": base64.b64encode(tag).decode(),
            "cipherText": base64.b64encode(ct).decode(),
            "signature": base64.b64encode(sig).decode(),
        }

        decoded = decrypt_credential_envelope(
            envelope,
            expected_tenant_id=3,
            expected_purpose="execution",
            expected_subject="exec-1",
            master_secret=secret,
            now_epoch=now + 10,
            aesgcm_decrypt_fn=lambda _k, _iv, data, _aad: bytes(b ^ 0x5A for b in data[:-16]),
        )
        self.assertEqual(decoded["password"], "pw-123")

        # Expired envelope rejected
        with self.assertRaises(EnvelopeError):
            decrypt_credential_envelope(
                envelope,
                expected_tenant_id=3,
                expected_purpose="execution",
                expected_subject="exec-1",
                master_secret=secret,
                now_epoch=now + 121,
                aesgcm_decrypt_fn=lambda _k, _iv, data, _aad: bytes(b ^ 0x5A for b in data[:-16]),
            )

        # Scope mismatch rejected
        with self.assertRaises(EnvelopeError):
            decrypt_credential_envelope(
                envelope,
                expected_tenant_id=9,
                expected_purpose="execution",
                expected_subject="exec-1",
                master_secret=secret,
                now_epoch=now + 10,
            )

        redacted = redact_secrets({"user": "svc", "password": "secret", "nested": {"api_token": "tok"}})
        self.assertEqual(redacted["password"], "[REDACTED]")
        self.assertEqual(redacted["nested"]["api_token"], "[REDACTED]")
        self.assertEqual(redacted["user"], "svc")

    def test_connection_probe_and_quarantine_reprocess_honesty(self) -> None:
        # Authenticated ping success
        ok = test_connection_service(
            connector_type="postgresql",
            host="db.internal",
            port=5432,
            database_name="meridian",
            username="etl",
            password="very-secret-password",
            ping_executor=lambda **_kw: (True, 14, "SELECT 1 ok", "psycopg"),
        )
        self.assertEqual(ok["status"], "healthy")
        self.assertEqual(ok["mode"], "worker_driver_auth")
        self.assertEqual(ok["latencyMs"], 14)

        # Failure redacts password
        def _boom(**_kw):
            raise RuntimeError("auth failed for very-secret-password")

        err = test_connection_service(
            connector_type="postgresql",
            host="db.internal",
            port=5432,
            password="very-secret-password",
            ping_executor=_boom,
        )
        self.assertEqual(err["status"], "error")
        self.assertNotIn("very-secret-password", err["message"])
        self.assertIn("[REDACTED]", err["message"])

        # Unsafe table identifier blocked
        bad_tbl = reprocess_quarantine_service(
            quarantined_record_id=1,
            tenant_id=1,
            pipeline_id=1,
            destination_table="public.orders; DROP TABLE users;--",
            business_key="id",
            strategy="upsert_merge",
            idempotency_key="k1",
            corrected_payload={"id": 1},
        )
        self.assertEqual(bad_tbl["status"], "error")
        self.assertFalse(bad_tbl["applied"])

        # Verified destination write succeeds
        reproc_ok = reprocess_quarantine_service(
            quarantined_record_id=2,
            tenant_id=1,
            pipeline_id=1,
            destination_table="public.orders",
            business_key="id",
            strategy="upsert_merge",
            idempotency_key="k2",
            corrected_payload={"id": 2, "amount": 99},
            destination_credentials={"type": "postgresql", "host": "db.local", "password": "pw"},
            destination_writer=lambda **_kw: {"rowsAffected": 1, "verified": True, "driver": "psycopg"},
        )
        self.assertEqual(reproc_ok["status"], "succeeded")
        self.assertTrue(reproc_ok["applied"])
        self.assertTrue(reproc_ok["verified"])
        self.assertEqual(reproc_ok["rowsAffected"], 1)

        # Zero affected rows never reports succeeded
        reproc_unverified = reprocess_quarantine_service(
            quarantined_record_id=3,
            tenant_id=1,
            pipeline_id=1,
            destination_table="public.orders",
            business_key="id",
            strategy="upsert_merge",
            idempotency_key="k3",
            corrected_payload={"id": 3},
            destination_credentials={"type": "postgresql", "host": "db.local", "password": "pw"},
            destination_writer=lambda **_kw: {"rowsAffected": 0, "verified": False, "driver": "psycopg"},
        )
        self.assertEqual(reproc_unverified["status"], "failed")
        self.assertFalse(reproc_unverified["applied"])
        self.assertFalse(reproc_unverified["verified"])


if __name__ == "__main__":
    unittest.main()
