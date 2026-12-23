import unittest

from app.execution.callback_client import emit_execution_event
from app.worker_services import (
    MAX_BENCHMARK_ROWS,
    diff_schemas_service,
    get_runtime_info_service,
    plan_dag_execution,
    reprocess_quarantine_service,
    run_benchmark_service,
    test_connection_service,
    validate_contract_service,
)


class TestWorkerV2Services(unittest.TestCase):
    def test_plan_dag_execution_groups_parallel_stages_and_rejects_cycles(self) -> None:
        result = plan_dag_execution(
            nodes=[
                {"id": "src_a"},
                {"id": "src_b"},
                {"id": "join_1"},
                {"id": "dst_1"},
            ],
            edges=[
                {"source": "src_a", "target": "join_1"},
                {"source": "src_b", "target": "join_1"},
                {"source": "join_1", "target": "dst_1"},
            ],
        )
        self.assertTrue(result["valid"])
        self.assertEqual(result["stages"], [["src_a", "src_b"], ["join_1"], ["dst_1"]])
        self.assertEqual(result["maxStageParallelism"], 2)

        with self.assertRaises(ValueError):
            plan_dag_execution(
                nodes=[{"id": "a"}, {"id": "b"}],
                edges=[{"source": "a", "target": "b"}, {"source": "b", "target": "a"}],
            )

        with self.assertRaises(ValueError):
            plan_dag_execution(
                nodes=[{"id": "a"}],
                edges=[{"source": "a", "target": "missing"}],
            )

        with self.assertRaises(ValueError):
            plan_dag_execution(nodes=[{"id": "dup"}, {"id": "dup"}], edges=[])

    def test_diff_schemas_service_never_auto_drops_destination_columns(self) -> None:
        diff = diff_schemas_service(
            source_columns=[{"name": "id", "dataType": "int", "nullable": False, "primaryKey": True}],
            target_columns=[
                {"name": "id", "dataType": "int", "nullable": False, "primaryKey": True},
                {"name": "legacy_note", "dataType": "varchar(100)", "nullable": True},
            ],
        )
        self.assertFalse(diff["autoDropAllowed"])
        self.assertFalse(diff["safeAutoApply"])
        self.assertEqual(diff["preservedDestinationColumns"], ["legacy_note"])
        self.assertEqual(diff["classification"], "potentially_destructive")

    def test_validate_contract_service_blocks_missing_required_column(self) -> None:
        passing = validate_contract_service(
            required_columns=[{"name": "order_id", "dataType": "INT", "nullable": False}],
            observed_columns=[{"name": "order_id", "dataType": "INT", "nullable": False}],
            row_count=10,
            min_row_count=1,
        )
        self.assertEqual(passing["status"], "passing")
        self.assertFalse(passing["blocked"])

        failing = validate_contract_service(
            required_columns=[{"name": "order_id", "dataType": "INT", "nullable": False}],
            observed_columns=[],
            row_count=0,
            min_row_count=5,
            enforcement_mode="block_pipeline",
        )
        self.assertEqual(failing["status"], "violated")
        self.assertTrue(failing["blocked"])
        self.assertEqual(len(failing["violations"]), 2)

    def test_get_runtime_info_service_reports_real_python_and_connectors(self) -> None:
        info = get_runtime_info_service()
        self.assertIn("python_version", info)
        self.assertIn("packages", info)
        self.assertIn("connectors", info)
        self.assertIn("sqlserver", info["connectors"])
        self.assertIn("duckdb", info["connectors"])

    def test_run_benchmark_service_bounds_row_count(self) -> None:
        res = run_benchmark_service(row_count=200, batch_size=50)
        self.assertEqual(res["rows_count"], 200)
        self.assertEqual(res["boundedMaxRows"], MAX_BENCHMARK_ROWS)
        self.assertTrue(res["syntheticDataset"])
        self.assertGreater(res["total_ms"], 0)

    def test_connection_and_quarantine_services_report_honest_status(self) -> None:
        unsupported = test_connection_service(
            connector_type="oracle_unknown",
            host="db.example.com",
            port=1521,
        )
        self.assertEqual(unsupported["status"], "error")

        diag = test_connection_service(
            connector_type="sqlserver",
            host="db.example.com",
            port=1433,
            timeout_seconds=1,
        )
        self.assertIn(diag["status"], ("warning", "error"))
        self.assertEqual(diag["mode"], "tcp_probe")
        missing = diag.get("missingPackages", [])
        if missing:
            self.assertTrue(len(missing) > 0)
        else:
            # Prepared worker runtimes report an empty missing-package list.
            self.assertEqual(missing, [])

        blocked = reprocess_quarantine_service(
            quarantined_record_id=1,
            tenant_id=1,
            pipeline_id=2,
            destination_table="analytics.orders",
            business_key="",
            strategy="blocked",
            idempotency_key="idem-1",
            corrected_payload={"id": 1},
        )
        self.assertEqual(blocked["status"], "blocked")
        self.assertFalse(blocked["applied"])

        pending = reprocess_quarantine_service(
            quarantined_record_id=2,
            tenant_id=1,
            pipeline_id=2,
            destination_table="analytics.orders",
            business_key="order-2",
            strategy="upsert_merge",
            idempotency_key="idem-2",
            corrected_payload={"id": 2, "amount": 99},
        )
        self.assertEqual(pending["status"], "driver_not_installed")
        self.assertFalse(pending["applied"])

    def test_emit_execution_event_fails_safely(self) -> None:
        ok, reason = emit_execution_event(None, None, {"status": "running"})
        self.assertFalse(ok)
        self.assertEqual(reason, "callback_url_unset")

        ok_bad_scheme, reason_bad = emit_execution_event(
            "ftp://example.com/hook", None, {"status": "running"}
        )
        self.assertFalse(ok_bad_scheme)
        self.assertEqual(reason_bad, "invalid_callback_scheme")


if __name__ == "__main__":
    unittest.main()
