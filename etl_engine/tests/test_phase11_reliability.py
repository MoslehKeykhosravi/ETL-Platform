from __future__ import annotations

import threading
import time
import unittest

from app.benchmarks import run_pipeline_benchmark
from app.execution.planner import (
    PlannedNode,
    TenantQuota,
    check_lineage_connected,
    evaluate_backpressure,
    execute_parallel_dag,
)
from app.extraction.strategies import (
    build_extraction_plan,
    deduplicate_overlap_rows,
    should_commit_watermark,
)
from app.loading import StagingFirstWriter
from app.observability_anomaly import evaluate_volume_anomaly
from app.plugins import PluginRegistry, register_example_plugins
from app.schema import ColumnSpec, compare_schemas


class Phase11ReliabilityTests(unittest.TestCase):
    def test_01_incremental_extraction_and_late_arriving_overlap(self) -> None:
        plan = build_extraction_plan(
            strategy="composite_watermark",
            source_table="dbo.PurchaseRequests",
            watermark_column="ModifiedAt",
            primary_key_column="RequestID",
            watermark_before="2026-12-20T04:00:00Z",
            overlap_minutes=15,
        )
        self.assertEqual(plan.effective_window_start, "2026-12-20T03:45:00Z")
        self.assertIn("ORDER BY [ModifiedAt] ASC, [RequestID] ASC", plan.query)

        keyset = build_extraction_plan(
            strategy="keyset_pagination",
            source_table="dbo.PurchaseRequests",
            primary_key_column="RequestID",
            key_range_start=5000,
        )
        self.assertIn("[RequestID] > ?", keyset.query)

        ok, _ = should_commit_watermark(
            previous_watermark="2026-12-20T04:00:00Z",
            candidate_watermark="2026-12-20T06:00:00Z",
            staged_and_verified=False,
        )
        self.assertFalse(ok)

    def test_02_overlapping_window_deduplication(self) -> None:
        rows = [
            {"id": 101, "ModifiedAt": "2026-12-20T03:50:00Z", "amount": 50},
            {"id": 101, "ModifiedAt": "2026-12-20T04:12:00Z", "amount": 75},
            {"id": 102, "ModifiedAt": "2026-12-20T04:01:00Z", "amount": 20},
        ]
        deduped, removed = deduplicate_overlap_rows(rows, key_columns=["id"], watermark_column="ModifiedAt")
        self.assertEqual(len(deduped), 2)
        self.assertEqual(removed, 1)
        by_id = {r["id"]: r for r in deduped}
        self.assertEqual(by_id[101]["amount"], 75)

    def test_03_schema_evolution_never_auto_drops(self) -> None:
        diff = compare_schemas(
            source_columns=[
                ColumnSpec("id", "BIGINT", nullable=False, primary_key=True),
                ColumnSpec("amount_eur", "DECIMAL(18,2)", nullable=False),
                ColumnSpec("region", "VARCHAR(32)", nullable=True),
            ],
            target_columns=[
                ColumnSpec("id", "BIGINT", nullable=False, primary_key=True),
                ColumnSpec("amount_usd", "DECIMAL(18,2)", nullable=False),
                ColumnSpec("deprecated_col", "BOOLEAN", nullable=True),
            ],
        )
        self.assertFalse(diff.safe_auto_apply)
        self.assertIn("deprecated_col", diff.preserved_destination_columns)
        self.assertTrue(any(c.kind == "renamed_candidate" for c in diff.changes))

    def test_04_staging_writer_idempotency_and_retries(self) -> None:
        writer = StagingFirstWriter("dw.fact_requests", mode="upsert", key_columns=["id"])
        batch = [{"id": 1, "amt": 10}, {"id": 2, "amt": 20}]
        r1 = writer.load_batch(batch, idempotency_key="exec1_b1")
        r2 = writer.load_batch(batch, idempotency_key="exec1_b1")  # retried batch
        self.assertEqual(r1.published_rows, 2)
        self.assertEqual(r2.published_rows, 0)
        self.assertEqual(len(writer.current_records()), 2)

        with self.assertRaises(RuntimeError):
            writer.load_batch([{"id": 3, "amt": -1}], idempotency_key="exec1_b2", validator=lambda rs: False)
        self.assertEqual(len(writer.current_records()), 2)

    def test_05_parallel_dag_execution_checkpoint_resume_and_quotas(self) -> None:
        nodes = [
            PlannedNode("src", (), 128),
            PlannedNode("branch_a", ("src",), 256),
            PlannedNode("branch_b", ("src",), 256),
            PlannedNode("join", ("branch_a", "branch_b"), 128),
        ]
        active = 0
        peak = 0
        lock = threading.Lock()

        def run_node(nid: str) -> str:
            nonlocal active, peak
            with lock:
                active += 1
                peak = max(peak, active)
            time.sleep(0.03)
            with lock:
                active -= 1
            return f"ok:{nid}"

        res = execute_parallel_dag(nodes, run_node, quota=TenantQuota(worker_count=4, memory_limit_mb=1024))
        self.assertGreaterEqual(res.peak_parallelism, 2)
        self.assertEqual(len(res.executed_nodes), 4)

        resumed = execute_parallel_dag(
            nodes,
            run_node,
            completed_checkpoint_nodes={"src", "branch_a"},
        )
        self.assertIn("src", resumed.skipped_from_checkpoint)
        self.assertIn("branch_a", resumed.skipped_from_checkpoint)
        self.assertNotIn("src", resumed.executed_nodes)

        with self.assertRaises(RuntimeError):
            execute_parallel_dag(nodes, run_node, quota=TenantQuota(max_concurrent_pipelines=2), active_tenant_pipelines=2)

    def test_06_backpressure_and_lineage_and_observability(self) -> None:
        bp = evaluate_backpressure(
            queue_depth=16,
            memory_used_mb=3800,
            quota=TenantQuota(memory_limit_mb=4096, backpressure_queue_max=16),
            configured_batch_size=50000,
        )
        self.assertTrue(bp.throttle)
        self.assertLess(bp.recommended_batch_size, 50000)

        self.assertTrue(check_lineage_connected({"src": ["tx"], "tx": ["dq"], "dq": ["dst"]}, "src", "dst"))
        self.assertFalse(check_lineage_connected({"src": ["tx"]}, "src", "other"))

        anomaly = evaluate_volume_anomaly(
            dataset_name="dbo.FactBatchSales",
            current_row_count=500,
            historical_row_counts=[100000, 99000, 101000],
        )
        self.assertTrue(anomaly.anomaly_flag)
        self.assertEqual(anomaly.severity, "warning")

    def test_07_plugin_sdk_and_benchmark_runner(self) -> None:
        reg = register_example_plugins(PluginRegistry(engine_version="1.2.0"))
        src = reg.get("plugin_http_json_source")
        tx = reg.get("plugin_currency_normalizer")
        dst = reg.get("plugin_jsonl_audit_sink")
        assert src is not None and tx is not None and dst is not None

        rows = list(src.read({"records": [{"id": 1, "amount": 100, "currency": "EUR"}], "cursor_prefix": "ln"}))
        self.assertEqual(rows[0]["_row_lineage_id"], "ln:0")
        out = tx.transform(rows, {"fx_rates": {"EUR": 1.1}})
        self.assertEqual(out[0]["amount_normalized"], 110.0)
        receipt = dst.write(out, {"load_mode": "append"})
        self.assertEqual(receipt["rows_written"], 1)
        self.assertTrue(reg.validate_compatibility("plugin_currency_normalizer")["compatible"])

        sample = [{"id": i, "amount": i * 1.5, "currency": "EUR"} for i in range(500)]
        bench = run_pipeline_benchmark(
            suite_name="unit_test_suite",
            engine_label="stdlib_example",
            driver="stdlib",
            rows=sample,
            transform_fn=lambda chunk: tx.transform(chunk, {"fx_rates": {"EUR": 1.1}}),
            batch_size=100,
        )
        self.assertEqual(bench.rows_count, 500)
        self.assertGreater(bench.rows_per_sec, 0)
        self.assertGreaterEqual(bench.total_ms, 0)


if __name__ == "__main__":
    unittest.main()
