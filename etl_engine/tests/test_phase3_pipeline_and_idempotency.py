"""Phase 3 local tests for 11-node disk-backed DAG, Parquet atomic writes/recovery,
ClickHouse destination idempotency/cancellation, and hardened DuckDB SQL validation.
"""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from app.connectors.clickhouse import (
    DELIVERY_GUARANTEES,
    ClickHouseConfig,
    ClickHouseLoader,
    compute_destination_idempotency_key,
)
from app.exceptions import ExecutionCancelledError
from app.storage.parquet_store import ParquetBatchWriter, read_manifest
from app.transformation.dag_node_executor import execute_dag_transform_node_streaming
from app.transformation.duckdb_runner import validate_duckdb_sql


class _RecordingClickHouseClient:
    def __init__(self) -> None:
        self.commands: list[str] = []
        self.inserts: list[tuple[str, int, dict[str, str] | None]] = []

    def command(self, sql: str) -> None:
        self.commands.append(sql)

    def insert(self, table: str, rows: list, column_names=None, settings=None) -> None:
        _ = column_names
        self.inserts.append((table, len(rows), settings))

    def close(self) -> None:
        pass


class Phase3PipelineAndIdempotencyTest(unittest.TestCase):
    def test_parquet_atomic_write_empty_dataset_and_temp_cleanup(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            writer = ParquetBatchWriter(
                storage_root=tmp,
                tenant_id=1,
                pipeline_id=9,
                execution_code="exec-p3-parquet",
            )
            # Empty dataset produces valid empty manifest.
            self.assertIsNone(writer.write_batch("landing", []))
            manifest_path = writer.finalize_manifest()
            loaded = read_manifest(manifest_path)
            self.assertIsNotNone(loaded)
            assert loaded is not None
            self.assertEqual(loaded.total_rows, 0)

            # Simulate interrupted orphaned temp file and verify cleanup_temp_files removes it.
            orphan = writer.paths["landing"] / "part-00001.parquet.tmp"
            orphan.write_text("partial-write", encoding="utf-8")
            self.assertEqual(writer.cleanup_temp_files(), 1)
            self.assertFalse(orphan.exists())

            # Normal multi-batch write leaves zero .tmp files.
            writer.write_batch("landing", [{"id": 1, "name": "α"}, {"id": 2, "name": "مریدین"}])
            writer.write_batch("landing", [{"id": 3, "name": "γ"}])
            self.assertEqual(writer.cleanup_temp_files(), 0)
            self.assertEqual(writer.manifest.total_rows, 3)

    def test_eleven_node_disk_backed_streaming_dag(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            writer = ParquetBatchWriter(
                storage_root=tmp,
                tenant_id=1,
                pipeline_id=42,
                execution_code="exec-p3-11node",
            )
            # 1. Source nodes (orders + duplicate + invalid null + customers dim).
            orders = [
                {"id": i, "cust_id": (i % 5) + 1, "amt": float(i * 10), "note": f"مریدین-{i}", "raw_flag": "ok"}
                for i in range(1, 201)
            ]
            # Add duplicate row and null-amount row for dedup + data_quality nodes.
            orders.append({"id": 1, "cust_id": 2, "amt": 10.0, "note": "dup", "raw_flag": "ok"})
            orders.append({"id": 999, "cust_id": 2, "amt": None, "note": "bad", "raw_flag": "ok"})
            customers = [{"cust_id": i, "tier": "vip" if i <= 2 else "std"} for i in range(1, 6)]

            writer.write_batch("landing", orders[:100])
            writer.write_batch("landing", orders[100:])
            writer.write_batch("dag_customers", customers)

            # 2. Select columns
            s1 = execute_dag_transform_node_streaming(
                node_id="n2_select",
                component_id="select",
                config={"columns": ["id", "cust_id", "amt", "note"]},
                upstream_sources=[{"staged_writer": writer, "staged_layer": "landing"}],
                output_writer=writer,
                chunk_size=50,
            )
            # 3. Rename columns
            s2 = execute_dag_transform_node_streaming(
                node_id="n3_rename",
                component_id="rename",
                config={"mapping": {"amt": "amount"}},
                upstream_sources=[{"staged_writer": s1.staged_writer, "staged_layer": s1.staged_layer}],
                output_writer=writer,
                chunk_size=50,
            )
            # 4. Cast types
            s3 = execute_dag_transform_node_streaming(
                node_id="n4_cast",
                component_id="cast",
                config={"mapping": {"amount": "float"}},
                upstream_sources=[{"staged_writer": s2.staged_writer, "staged_layer": s2.staged_layer}],
                output_writer=writer,
                chunk_size=50,
            )
            # 5. Deduplicate
            s4 = execute_dag_transform_node_streaming(
                node_id="n5_dedup",
                component_id="deduplicate",
                config={"subset": ["id"]},
                upstream_sources=[{"staged_writer": s3.staged_writer, "staged_layer": s3.staged_layer}],
                output_writer=writer,
                chunk_size=50,
            )
            # 6. Data quality validation (quarantines null amount)
            s5 = execute_dag_transform_node_streaming(
                node_id="n6_dq",
                component_id="data_quality",
                config={"rules": [{"name": "not_null_amt", "column": "amount", "operator": "is_not_null"}]},
                upstream_sources=[{"staged_writer": s4.staged_writer, "staged_layer": s4.staged_layer}],
                output_writer=writer,
                chunk_size=50,
            )
            self.assertEqual(s5.rejected_count, 1)
            # 7. Filter rows
            s6 = execute_dag_transform_node_streaming(
                node_id="n7_filter",
                component_id="filter",
                config={"conditions": [{"column": "amount", "operator": "gte", "value": 100.0}]},
                upstream_sources=[{"staged_writer": s5.staged_writer, "staged_layer": s5.staged_layer}],
                output_writer=writer,
                chunk_size=50,
            )
            # 8. Derived column
            s7 = execute_dag_transform_node_streaming(
                node_id="n8_derived",
                component_id="derived_column",
                config={"derivations": [{"targetColumn": "gross", "fn": "mul", "leftColumn": "amount", "rightValue": 1.1}]},
                upstream_sources=[{"staged_writer": s6.staged_writer, "staged_layer": s6.staged_layer}],
                output_writer=writer,
                chunk_size=50,
            )
            # 9. Join two datasets
            s8 = execute_dag_transform_node_streaming(
                node_id="n9_join",
                component_id="join",
                config={"leftKey": "cust_id", "rightKey": "cust_id", "joinType": "inner"},
                upstream_sources=[
                    {"staged_writer": s7.staged_writer, "staged_layer": s7.staged_layer},
                    {"staged_writer": writer, "staged_layer": "dag_customers"},
                ],
                output_writer=writer,
                chunk_size=50,
            )
            # 10. Aggregate
            s9 = execute_dag_transform_node_streaming(
                node_id="n10_agg",
                component_id="aggregate",
                config={
                    "groupBy": ["tier"],
                    "aggregations": [
                        {"fn": "count", "alias": "orders"},
                        {"fn": "sum", "column": "amount", "alias": "total_amount"},
                    ],
                },
                upstream_sources=[{"staged_writer": s8.staged_writer, "staged_layer": s8.staged_layer}],
                output_writer=writer,
                chunk_size=50,
            )
            # 11. Verify final destination batches
            out_rows = [row for batch in writer.iter_layer_batches(s9.staged_layer, as_dicts=True) for row in batch]
            self.assertEqual(len(out_rows), 2)
            total_orders = sum(int(r["orders"]) for r in out_rows)
            self.assertEqual(total_orders, 191)  # IDs 10..200 inclusive

    def test_clickhouse_idempotency_token_and_mid_write_cancellation(self) -> None:
        tok1 = compute_destination_idempotency_key(
            execution_code="exec-1", pipeline_version=2, target_table="analytics.orders", batch_index=0
        )
        tok2 = compute_destination_idempotency_key(
            execution_code="exec-1", pipeline_version=2, target_table="analytics.orders", batch_index=0
        )
        tok3 = compute_destination_idempotency_key(
            execution_code="exec-1", pipeline_version=2, target_table="analytics.orders", batch_index=1
        )
        self.assertEqual(tok1, tok2)
        self.assertNotEqual(tok1, tok3)
        self.assertEqual(DELIVERY_GUARANTEES["truncate_reload"], "effectively_once_atomic_swap")

        client = _RecordingClickHouseClient()
        loader = ClickHouseLoader(ClickHouseConfig(override_params={"host": "127.0.0.1"}), client=client)

        res = loader.load_batches(
            "analytics.orders",
            iter([[{"id": 1}], [{"id": 2}]]),
            strategy="truncate_reload",
            execution_code="exec-idem-1",
            pipeline_version=3,
        )
        self.assertEqual(res["rows_loaded"], 2)
        self.assertEqual(res["batches_loaded"], 2)
        self.assertEqual(res["delivery_guarantee"], "effectively_once_atomic_swap")
        self.assertIn("insert_deduplication_token", client.inserts[0][2] or {})
        self.assertTrue(any("EXCHANGE TABLES" in cmd for cmd in client.commands))

        # Mid-write cancellation stops before next batch AND skips EXCHANGE TABLES while still dropping staging!
        cancel_client = _RecordingClickHouseClient()
        cancel_loader = ClickHouseLoader(ClickHouseConfig(override_params={"host": "127.0.0.1"}), client=cancel_client)
        checks = {"count": 0}

        def _cancel_after_first() -> None:
            checks["count"] += 1
            if checks["count"] >= 4:
                raise ExecutionCancelledError("Operator cancelled mid-write")

        with self.assertRaises(ExecutionCancelledError):
            cancel_loader.load_batches(
                "analytics.orders",
                iter([[{"id": 1}], [{"id": 2}], [{"id": 3}]]),
                strategy="truncate_reload",
                execution_code="exec-cancel-1",
                cancel_check=_cancel_after_first,
            )
        self.assertEqual(len(cancel_client.inserts), 1)
        self.assertFalse(any("EXCHANGE TABLES" in cmd for cmd in cancel_client.commands))
        self.assertTrue(any("DROP TABLE IF EXISTS" in cmd for cmd in cancel_client.commands))

    def test_duckdb_sql_validation_blocks_external_access_dml_and_stacked_queries(self) -> None:
        ok, errs = validate_duckdb_sql("SELECT region, COUNT(*) AS cnt FROM upstream GROUP BY region")
        self.assertTrue(ok, f"Expected valid SQL, got: {errs}")

        for bad_sql in [
            "SELECT * FROM read_csv_auto('/etc/passwd')",
            "SELECT * FROM read_parquet('s3://bucket/secret.parquet')",
            "SELECT * FROM upstream; DROP TABLE users",
            "COPY upstream TO '/tmp/leak.csv'",
            "ATTACH '/tmp/other.db' AS other",
            "DELETE FROM upstream",
            "PRAGMA database_list",
            "SELECT * FROM 'https://evil.example/data.json'",
        ]:
            valid, _ = validate_duckdb_sql(bad_sql)
            self.assertFalse(valid, f"Expected SQL to be blocked: {bad_sql}")

    def test_credential_envelope_previous_keys_rotation(self) -> None:
        import base64
        import hashlib
        import hmac
        import json
        import time
        from app.security_envelopes import (
            ENVELOPE_FORMAT,
            EnvelopeError,
            decrypt_credential_envelope,
            derive_envelope_key,
        )

        def _make_signed_envelope(secret: str, payload: dict[str, object]) -> dict[str, object]:
            now = int(time.time())
            env: dict[str, object] = {
                "format": ENVELOPE_FORMAT,
                "tenantId": 7,
                "purpose": "execution",
                "subject": "exec-rot-1",
                "iat": now - 5,
                "exp": now + 120,
                "jti": "jti-rot-1",
                "iv": base64.b64encode(b"\x01" * 12).decode("ascii"),
                "authTag": base64.b64encode(b"\x02" * 16).decode("ascii"),
                "cipherText": base64.b64encode(json.dumps(payload).encode("utf-8")).decode("ascii"),
            }
            aad = (
                f"{env['format']}|{env['tenantId']}|{env['purpose']}|"
                f"{env['subject']}|{env['iat']}|{env['exp']}|{env['jti']}"
            ).encode("utf-8")
            key = derive_envelope_key(secret)
            msg = (
                aad
                + b"."
                + base64.b64decode(str(env["iv"]))
                + b"."
                + base64.b64decode(str(env["authTag"]))
                + b"."
                + base64.b64decode(str(env["cipherText"]))
            )
            env["signature"] = base64.b64encode(hmac.new(key, msg, hashlib.sha256).digest()).decode("ascii")
            return env

        old_key = "old-envelope-master-key-0123456789abcdef"
        new_key = "new-envelope-master-key-fedcba9876543210"
        wrong_key = "wrong-envelope-master-key-00000000000000"
        fake_decrypt = lambda _k, _iv, data, _aad: data[:-16]

        old_env = _make_signed_envelope(old_key, {"host": "db.internal"})
        new_env = _make_signed_envelope(new_key, {"host": "db-v2.internal"})

        # Active key works directly.
        decoded_new = decrypt_credential_envelope(
            new_env,
            expected_tenant_id=7,
            expected_purpose="execution",
            expected_subject="exec-rot-1",
            master_secret=new_key,
            aesgcm_decrypt_fn=fake_decrypt,
        )
        self.assertEqual(decoded_new["host"], "db-v2.internal")

        # Previous key decrypts cleanly during rolling rotation.
        decoded_old = decrypt_credential_envelope(
            old_env,
            expected_tenant_id=7,
            expected_purpose="execution",
            expected_subject="exec-rot-1",
            master_secret=new_key,
            previous_master_secrets=(old_key,),
            aesgcm_decrypt_fn=fake_decrypt,
        )
        self.assertEqual(decoded_old["host"], "db.internal")

        # Removing old key rejects old envelopes.
        with self.assertRaises(EnvelopeError):
            decrypt_credential_envelope(
                old_env,
                expected_tenant_id=7,
                expected_purpose="execution",
                expected_subject="exec-rot-1",
                master_secret=new_key,
                aesgcm_decrypt_fn=fake_decrypt,
            )

        # Wrong key always fails.
        with self.assertRaises(EnvelopeError):
            decrypt_credential_envelope(
                new_env,
                expected_tenant_id=7,
                expected_purpose="execution",
                expected_subject="exec-rot-1",
                master_secret=wrong_key,
                aesgcm_decrypt_fn=fake_decrypt,
            )


if __name__ == "__main__":
    unittest.main()
