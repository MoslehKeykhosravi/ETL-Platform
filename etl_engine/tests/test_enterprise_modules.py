import unittest
from pathlib import Path
import tempfile

from app.connectors.registry import build_default_registry
from app.execution.dag_executor import DagEdge, DagNode, compile_dag_stages, execute_dag, normalize_dag_category, parse_dag_dict
from app.quality.quarantine import (
    FieldExpectation,
    plan_targeted_reprocessing,
    validate_batch_with_quarantine,
)
from app.runtime.registry import inspect_installed_runtime
from app.sandbox.code_runner import run_sandboxed_python, validate_custom_python_ast
from app.transformation.duckdb_runner import validate_duckdb_sql


class TestEnterpriseModules(unittest.TestCase):
    def test_designer_categories_normalize_for_worker_execution(self):
        self.assertEqual(normalize_dag_category("sources", "src_sqlserver"), "source")
        self.assertEqual(normalize_dag_category("destinations", "dst_clickhouse"), "destination")
        nodes, _edges = parse_dag_dict(
            {
                "nodes": [
                    {"id": "src", "componentId": "src_sqlserver", "label": "Src", "category": "sources", "config": {}},
                    {"id": "dst", "componentId": "dst_parquet", "label": "Parquet", "category": "destinations", "config": {}},
                ],
                "edges": [{"source": "src", "target": "dst"}],
            }
        )
        self.assertEqual([node.category for node in nodes], ["source", "destination"])

    def test_connector_registry_supports_core_types(self):
        reg = build_default_registry()
        types = reg.list_types()
        for expected in ("sqlserver", "postgresql", "mysql", "clickhouse", "duckdb", "parquet", "csv", "json", "excel"):
            self.assertIn(expected, types)

    def test_csv_connector_streams_batches(self):
        reg = build_default_registry()
        with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False) as tf:
            tf.write("id,name\n1,alpha\n2,beta\n3,gamma\n")
            path = tf.name
        try:
            conn = reg.create("csv", {"path": path})
            ok, _ = conn.test_connection()
            self.assertTrue(ok)
            batches = list(conn.stream_batches(batch_size=2))
            self.assertEqual(len(batches), 2)
            self.assertEqual(len(batches[0]), 2)
            self.assertEqual(len(batches[1]), 1)
        finally:
            Path(path).unlink(missing_ok=True)

    def test_quarantine_isolates_invalid_rows_and_reprocesses_idempotently(self):
        schema = [
            FieldExpectation("RequestID", "BIGINT"),
            FieldExpectation("Amount", "DECIMAL(18,2)", min_value=0),
            FieldExpectation("RequestDate", "DATE"),
        ]
        rows = [
            {"RequestID": "1001", "Amount": "125.50", "RequestDate": "2026-12-01"},
            {"RequestID": "ABC123", "Amount": "50.00", "RequestDate": "2026-12-01"},
            {"RequestID": "1002", "Amount": "N/A", "RequestDate": "2026-12-01"},
            {"RequestID": "1003", "Amount": "80.00", "RequestDate": "2026-13-45"},
        ]
        res = validate_batch_with_quarantine(
            rows,
            schema,
            business_key_field="RequestID",
            policy="quarantine_and_continue",
        )
        self.assertEqual(res["status"], "partially_succeeded")
        self.assertEqual(len(res["valid_rows"]), 1)
        self.assertEqual(len(res["quarantined"]), 3)

        bad = res["quarantined"][0]
        bad.corrected_payload = {"RequestID": "2001", "Amount": "50.00", "RequestDate": "2026-12-01"}
        plan1 = plan_targeted_reprocessing(bad, schema, set())
        self.assertTrue(plan1["allowed"])
        plan2 = plan_targeted_reprocessing(bad, schema, {plan1["idempotency_key"]})
        self.assertFalse(plan2["allowed"])

    def test_quarantine_threshold_abort(self):
        schema = [FieldExpectation("RequestID", "BIGINT")]
        rows = [{"RequestID": "1"}, {"RequestID": "BAD"}]
        res = validate_batch_with_quarantine(
            rows,
            schema,
            business_key_field="RequestID",
            policy="quarantine_and_fail_threshold",
            max_error_percent=10.0,
        )
        self.assertEqual(res["status"], "failed")

    def test_dag_executor_detects_cycle_and_runs_topologically(self):
        nodes = [
            DagNode("a", "source_sqlserver", "Src", "sources", {}),
            DagNode("b", "tx_duckdb_sql", "Duck", "transformations", {}),
            DagNode("c", "dest_clickhouse", "Dst", "destinations", {}),
        ]
        edges = [DagEdge("a", "b"), DagEdge("b", "c")]
        stages = compile_dag_stages(nodes, edges)
        self.assertEqual([[n.id for n in s] for s in stages], [["a"], ["b"], ["c"]])

        seen = []
        out = execute_dag(nodes, edges, lambda n, _: (seen.append(n.id) or {"status": "succeeded"}))
        self.assertEqual(out["status"], "succeeded")
        self.assertEqual(seen, ["a", "b", "c"])

        with self.assertRaises(ValueError):
            compile_dag_stages(nodes, [DagEdge("a", "b"), DagEdge("b", "a")])

    def test_duckdb_sql_guardrails(self):
        ok, _ = validate_duckdb_sql("SELECT * FROM upstream_orders")
        self.assertTrue(ok)
        ok_fs, _ = validate_duckdb_sql("SELECT * FROM read_parquet('a.parquet')")
        self.assertFalse(ok_fs)
        ok_bad, _ = validate_duckdb_sql("DROP TABLE users")
        self.assertFalse(ok_bad)

    def test_runtime_inspector_returns_real_python_version(self):
        info = inspect_installed_runtime()
        self.assertIsInstance(info["python_version"], str)
        self.assertIn("duckdb", info["packages"])

    def test_sandbox_blocks_unsafe_imports_and_runs_safe_code(self):
        ok_bad, errs = validate_custom_python_ast("import os\nos.system('id')")
        self.assertFalse(ok_bad)
        self.assertTrue(any("os" in e for e in errs))

        res = run_sandboxed_python(
            "output_rows = [{**r, 'double': r['v'] * 2} for r in rows]",
            [{"v": 5}, {"v": 7}],
            timeout_seconds=5,
        )
        self.assertTrue(res["ok"])
        self.assertEqual([r["double"] for r in res["output_rows"]], [10, 14])


if __name__ == "__main__":
    unittest.main()
