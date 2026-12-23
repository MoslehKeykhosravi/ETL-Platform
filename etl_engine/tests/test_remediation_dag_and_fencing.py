from __future__ import annotations

import tempfile
import threading
import time
import unittest
from pathlib import Path

from app.config import EngineSettings
from app.connectors.clickhouse import ClickHouseConfig
from app.connectors.sqlserver_adbc import SqlServerAdbcConfig
from app.exceptions import PermanentConfigurationError
from app.execution.engine import ExecutionEngine, ExecutionSpec
from app.execution.queue_consumer import DurableQueueConsumer, spec_from_job_payload
from app.transformation.dag_node_executor import execute_dag_transform_node


def _make_settings(tmp_dir: str) -> EngineSettings:
    return EngineSettings(
        worker_id="worker-test-01",
        parquet_storage_root=tmp_dir,
        checkpoint_dir=str(Path(tmp_dir) / "checkpoints"),
        parquet_compression="zstd",
        parquet_max_file_mb=64,
        default_batch_size=100,
        min_batch_size=10,
        max_batch_size=1000,
        memory_budget_mb=128,
        max_retries=1,
        retry_base_delay_ms=10,
        retry_max_delay_ms=20,
        watermark_overlap_minutes=15,
        query_timeout_seconds=30,
        control_plane_log_url=None,
        worker_api_token="test-worker-token",
        env="test",
    )


class TestDagNodeTransformExecutor(unittest.TestCase):
    def test_filter_rename_derived_sort_and_aggregate(self) -> None:
        rows = [
            {"id": 1, "dept": "eng", "salary": 100, "name": " Alice "},
            {"id": 2, "dept": "sales", "salary": 80, "name": "Bob"},
            {"id": 3, "dept": "eng", "salary": 120, "name": "Carol"},
        ]

        filtered = execute_dag_transform_node(
            node_id="n1",
            component_id="filter_rows",
            config={"conditions": [{"column": "salary", "operator": "gte", "value": 100}]},
            upstream_batches=[rows],
        )
        self.assertEqual(filtered.output_rows, 2)

        renamed = execute_dag_transform_node(
            node_id="n2",
            component_id="rename_columns",
            config={"mapping": {"salary": "comp"}},
            upstream_batches=[filtered.rows],
        )
        self.assertIn("comp", renamed.rows[0])

        derived = execute_dag_transform_node(
            node_id="n3",
            component_id="derived_column",
            config={"derivations": [{"targetColumn": "bonus", "fn": "mul", "leftColumn": "comp", "rightValue": 0.1}]},
            upstream_batches=[renamed.rows],
        )
        self.assertAlmostEqual(derived.rows[0]["bonus"], 10.0)

        sorted_res = execute_dag_transform_node(
            node_id="n4",
            component_id="sort",
            config={"orderBy": [{"column": "comp", "direction": "desc"}]},
            upstream_batches=[derived.rows],
        )
        self.assertEqual(sorted_res.rows[0]["id"], 3)

        agg = execute_dag_transform_node(
            node_id="n5",
            component_id="aggregate",
            config={"groupBy": ["dept"], "aggregations": [{"fn": "sum", "column": "comp", "alias": "total_comp"}]},
            upstream_batches=[sorted_res.rows],
        )
        self.assertEqual(agg.rows[0]["total_comp"], 220.0)

    def test_join_union_conditional_and_data_quality(self) -> None:
        left = [{"order_id": 1, "cust_id": 10}, {"order_id": 2, "cust_id": 20}]
        right = [{"id": 10, "region": "EU"}]

        joined_inner = execute_dag_transform_node(
            node_id="j1",
            component_id="join",
            config={"leftKey": "cust_id", "rightKey": "id", "joinType": "inner"},
            upstream_batches=[left, right],
        )
        self.assertEqual(joined_inner.output_rows, 1)
        self.assertEqual(joined_inner.rows[0]["region"], "EU")

        joined_left = execute_dag_transform_node(
            node_id="j2",
            component_id="join",
            config={"leftKey": "cust_id", "rightKey": "id", "joinType": "left"},
            upstream_batches=[left, right],
        )
        self.assertEqual(joined_left.output_rows, 2)

        unioned = execute_dag_transform_node(
            node_id="u1",
            component_id="union",
            config={"distinct": True},
            upstream_batches=[[{"k": 1}], [{"k": 1}, {"k": 2}]],
        )
        self.assertEqual(unioned.output_rows, 2)

        cond = execute_dag_transform_node(
            node_id="c1",
            component_id="conditional",
            config={"targetColumn": "tier", "condition": {"column": "k", "operator": "gt", "value": 1}, "thenValue": "high", "elseValue": "low"},
            upstream_batches=[unioned.rows],
        )
        self.assertEqual([r["tier"] for r in cond.rows], ["low", "high"])

        dq = execute_dag_transform_node(
            node_id="q1",
            component_id="data_quality",
            config={"rules": [{"name": "non_null_k", "column": "k", "operator": "is_not_null"}]},
            upstream_batches=[[{"k": 1}, {"k": None}]],
        )
        self.assertEqual(dq.output_rows, 1)
        self.assertEqual(dq.rejected_count, 1)

    def test_unsupported_component_fails_closed(self) -> None:
        with self.assertRaises(PermanentConfigurationError) as ctx:
            execute_dag_transform_node(
                node_id="mystery-42",
                component_id="quantum_teleporter",
                config={},
                upstream_batches=[[{"a": 1}]],
            )
        self.assertIn("mystery-42", str(ctx.exception))
        self.assertIn("quantum_teleporter", str(ctx.exception))


class TestLeaseFencingAndCredentials(unittest.TestCase):
    def test_spec_from_job_payload_preserves_fencing_and_transforms(self) -> None:
        job = {
            "id": 7,
            "tenant_id": 12,
            "execution_code": "exec-007",
            "lease_token": "tok-xyz",
            "lease_generation": 4,
            "payload_json": {
                "pipelineId": 99,
                "pipelineVersionNumber": 3,
                "extractionStrategy": "incremental",
                "loadStrategy": "upsert",
                "sourceTable": "dbo.orders",
                "destinationTable": "analytics.orders",
                "watermarkColumn": "updated_at",
                "watermarkBefore": "2026-01-01T00:00:00Z",
                "transforms": [{"op": "select", "columns": ["id", "total"]}],
            },
        }
        spec = spec_from_job_payload(job, worker_api_token="w-tok")
        self.assertEqual(spec.lease_token, "tok-xyz")
        self.assertEqual(spec.lease_generation, 4)
        self.assertEqual(spec.watermark_before, "2026-01-01T00:00:00Z")
        self.assertEqual(len(spec.transforms), 1)
        self.assertEqual(spec.transforms[0].op, "select")

    def test_heartbeat_failure_aborts_execution_and_prevents_success_report(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            engine = ExecutionEngine(_make_settings(tmp))
            events: list[dict] = []

            class SlowFakeEngine:
                def __init__(self, real: ExecutionEngine) -> None:
                    self._real = real

                def request_cancel(self, code: str):
                    return self._real.request_cancel(code)

                def execute(self, spec: ExecutionSpec, *, retry_number: int = 0):
                    # Wait long enough for heartbeat loop to fire and fail.
                    time.sleep(0.25)
                    return type("State", (), {"status": "succeeded", "error_message": None})()

            class FailingHbTransport:
                def claim_job(self, worker_id: str, lease_seconds: int):
                    return {
                        "id": 11,
                        "tenant_id": 1,
                        "execution_code": "exec-hb-fail",
                        "lease_token": "tok-11",
                        "lease_generation": 2,
                        "attempt_count": 1,
                        "payload_json": {
                            "executionCode": "exec-hb-fail",
                            "tenantId": 1,
                            "pipelineId": 1,
                            "dryRun": True,
                        },
                    }

                def heartbeat_job(self, job_id, worker_id, lease_seconds, *, lease_token=None, lease_generation=None):
                    raise TimeoutError("control plane heartbeat timed out")

                def fetch_credentials(self, execution_code, worker_id, ttl_seconds=300, *, lease_token=None, lease_generation=None):
                    return {}

                def complete_job(self, job_id, worker_id, *, succeeded, cancelled=False, error_message=None, lease_token=None, lease_generation=None):
                    events.append(
                        {
                            "succeeded": succeeded,
                            "cancelled": cancelled,
                            "lease_token": lease_token,
                            "lease_generation": lease_generation,
                            "error_message": error_message,
                        }
                    )
                    return {"ok": True}

            consumer = DurableQueueConsumer(
                FailingHbTransport(),
                SlowFakeEngine(engine),  # type: ignore[arg-type]
                worker_id="worker-test-01",
                worker_api_token="tok",
                heartbeat_interval_seconds=0.05,
                max_consecutive_heartbeat_failures=1,
            )
            outcome = consumer.run_once()
            self.assertIsNotNone(outcome)
            assert outcome is not None
            self.assertEqual(outcome["status"], "lease_lost")
            self.assertFalse(outcome["succeeded"])
            self.assertEqual(len(events), 1)
            self.assertFalse(events[0]["succeeded"])
            self.assertEqual(events[0]["lease_token"], "tok-11")
            self.assertEqual(events[0]["lease_generation"], 2)

    def test_credential_fetch_error_fails_closed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            engine = ExecutionEngine(_make_settings(tmp))
            completions: list[dict] = []

            class BadCredTransport:
                def claim_job(self, worker_id: str, lease_seconds: int):
                    return {
                        "id": 15,
                        "tenant_id": 1,
                        "execution_code": "exec-cred-fail",
                        "lease_token": "tok-15",
                        "lease_generation": 1,
                        "attempt_count": 1,
                        "payload_json": {
                            "executionCode": "exec-cred-fail",
                            "tenantId": 1,
                            "pipelineId": 1,
                            "dryRun": False,
                        },
                    }

                def heartbeat_job(self, job_id, worker_id, lease_seconds, *, lease_token=None, lease_generation=None):
                    return {"renewed": True, "cancelled": False}

                def fetch_credentials(self, execution_code, worker_id, ttl_seconds=300, *, lease_token=None, lease_generation=None):
                    raise RuntimeError("vault unavailable")

                def complete_job(self, job_id, worker_id, *, succeeded, cancelled=False, error_message=None, lease_token=None, lease_generation=None):
                    completions.append({"succeeded": succeeded, "error": error_message})
                    return {"ok": True}

            consumer = DurableQueueConsumer(
                BadCredTransport(),
                engine,
                worker_id="worker-test-01",
                worker_api_token="tok",
                fail_closed_on_credential_error=True,
            )
            outcome = consumer.run_once()
            self.assertIsNotNone(outcome)
            assert outcome is not None
            self.assertFalse(outcome["succeeded"])
            self.assertEqual(len(completions), 1)
            self.assertFalse(completions[0]["succeeded"])

    def test_connectors_consume_in_memory_credentials_without_env_fallback(self) -> None:
        sql_cfg = SqlServerAdbcConfig(uri_env="NON_EXISTENT_VAR", direct_uri="sqlserver://u:p@host:1433/db")
        self.assertEqual(sql_cfg.resolve_uri(lambda _k: None), "sqlserver://u:p@host:1433/db")

        ch_cfg = ClickHouseConfig(
            env_prefix="NON_EXISTENT",
            override_params={
                "host": "ch.internal",
                "port": 8443,
                "username": "etl",
                "password": "pw",
                "databaseName": "warehouse",
                "sslEnabled": True,
            },
        )
        params = ch_cfg.resolve_params(lambda _k: None)
        self.assertEqual(params["host"], "ch.internal")
        self.assertEqual(params["port"], 8443)
        self.assertEqual(params["database"], "warehouse")
        self.assertTrue(params["secure"])


if __name__ == "__main__":
    unittest.main()
