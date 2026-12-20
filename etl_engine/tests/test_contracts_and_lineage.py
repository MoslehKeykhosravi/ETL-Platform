from __future__ import annotations

import unittest

from app.quality.contracts import evaluate_contract_schema, extract_column_lineage_from_steps


class ContractsAndLineageTests(unittest.TestCase):
    def test_contract_blocks_on_missing_column_and_type_mismatch(self) -> None:
        result = evaluate_contract_schema(
            required_columns=[
                {"name": "id", "dataType": "BIGINT", "nullable": False},
                {"name": "amount", "dataType": "DECIMAL(18,2)", "nullable": True},
                {"name": "batch_code", "dataType": "VARCHAR(32)", "nullable": True},
            ],
            observed_columns=[
                {"name": "id", "dataType": "BIGINT", "nullable": True},
                {"name": "amount", "dataType": "TEXT", "nullable": True},
            ],
            row_count=50,
            min_row_count=100,
            enforcement_mode="block_pipeline",
        )
        self.assertEqual(result["status"], "violated")
        self.assertTrue(result["blocked"])
        checks = {v["check"] for v in result["violations"]}
        self.assertIn("column:batch_code", checks)
        self.assertIn("column:amount:type", checks)
        self.assertIn("column:id:nullable", checks)
        self.assertIn("min_row_count", checks)

    def test_extract_column_lineage_from_steps(self) -> None:
        edges = extract_column_lineage_from_steps(
            "dbo.Orders",
            "analytics_dw.fact_orders",
            ["OrderID", "CustName", "Temp"],
            [
                {"op": "drop_columns", "columns": ["Temp"]},
                {"op": "rename", "mapping": {"CustName": "customer_name"}},
                {"op": "upper", "column": "customer_name"},
                {"op": "cast", "column": "OrderID", "dataType": "BIGINT"},
            ],
        )
        by_target = {e["target_column"]: e for e in edges}
        self.assertEqual(set(by_target.keys()), {"OrderID", "customer_name"})
        self.assertEqual(by_target["customer_name"]["source_column"], "CustName")
        self.assertEqual(by_target["customer_name"]["transform_type"], "string_clean")
        self.assertEqual(by_target["OrderID"]["transform_type"], "cast")


if __name__ == "__main__":
    unittest.main()
