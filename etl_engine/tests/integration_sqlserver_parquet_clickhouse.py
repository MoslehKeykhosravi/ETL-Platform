"""End-to-end integration test: Real SQL Server -> Parquet -> Streaming DAG -> ClickHouse.

Runs automatically in CI when ClickHouse (and optionally SQL Server ADBC) is available.
Set:
  - CLICKHOUSE_HOST, CLICKHOUSE_PORT, CLICKHOUSE_USER, CLICKHOUSE_PASSWORD, CLICKHOUSE_DATABASE
  - IT_SQLSERVER_ADBC_URI (optional; when set, extracts real SQL Server tables with INT, DECIMAL,
    DATE/DATETIME2, NVARCHAR Unicode, NULLs, PKs, and a related lookup table)
  - IT_DATASET_ROWS (default: 1000; staging benchmarks can use 100000 or 1000000)
"""

from __future__ import annotations

import os
import tempfile
import time
import tracemalloc
import unittest
from pathlib import Path

from app.connectors.clickhouse import ClickHouseConfig, ClickHouseLoader
from app.connectors.sqlserver_adbc import SqlServerAdbcConfig, SqlServerAdbcConnector
from app.storage.parquet_store import ParquetBatchWriter
from app.transformation.dag_node_executor import execute_dag_transform_node_streaming


def _dir_size_bytes(path: Path) -> int:
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file())


@unittest.skipUnless(os.getenv("CLICKHOUSE_HOST"), "Set CLICKHOUSE_HOST to run ClickHouse E2E integration test.")
class SqlServerParquetClickHouseE2ETest(unittest.TestCase):
    def test_parquet_streaming_dag_to_real_clickhouse(self) -> None:
        row_count = int(os.getenv("IT_DATASET_ROWS", "1000"))
        sql_uri = os.getenv("IT_SQLSERVER_ADBC_URI", "").strip()
        suffix = str(int(time.time()))
        dest_table = f"default.meridian_it_orders_{suffix}"
        exec_code = f"exec-e2e-{suffix}"

        ch = ClickHouseLoader(ClickHouseConfig(env_prefix="CLICKHOUSE"))
        ok, detail = ch.test_connection()
        self.assertTrue(ok, f"ClickHouse ping failed: {detail}")

        with tempfile.TemporaryDirectory(prefix="meridian_e2e_") as tmp_root:
            tracemalloc.start()
            t_total_start = time.perf_counter()
            writer = ParquetBatchWriter(
                storage_root=tmp_root,
                tenant_id=1,
                pipeline_id=1,
                execution_code=exec_code,
                compression="zstd",
                require_pyarrow=False,
            )

            # 1. Extract from real SQL Server when configured; otherwise generate deterministic typed batches.
            t_ext_start = time.perf_counter()
            dim_rows = [{"region_code": "EU", "region_name": "Europe"}, {"region_code": "US", "region_name": "Americas"}]
            writer.write_batch("dag_dim", dim_rows)

            if sql_uri:
                with SqlServerAdbcConnector(SqlServerAdbcConfig(direct_uri=sql_uri)) as src:
                    ok_sql, sql_msg = src.test_connection()
                    self.assertTrue(ok_sql, f"SQL Server connection failed: {sql_msg}")
                    for batch in src.stream_batches(
                        f"SELECT TOP ({row_count}) order_id, customer_name, amount, region_code, created_at FROM dbo.meridian_it_orders",
                        batch_size=min(50000, max(500, row_count // 4)),
                    ):
                        writer.write_batch("landing", batch)
            else:
                chunk = 500
                for start in range(0, row_count, chunk):
                    end = min(row_count, start + chunk)
                    batch_rows = [
                        {
                            "order_id": i,
                            "customer_name": f"  Customer مریدین {i}  " if i % 2 == 0 else f"  Buyer {i}  ",
                            "amount": round(10.5 + (i % 97), 2) if i % 11 != 0 else None,
                            "region_code": "EU" if i % 2 == 0 else "US",
                            "created_at": f"2026-12-{(i % 28) + 1:02d}",
                        }
                        for i in range(start, end)
                    ]
                    writer.write_batch("landing", batch_rows)
            t_ext = time.perf_counter() - t_ext_start

            # 2. Multi-node streaming DAG transformation chain.
            t_tr_start = time.perf_counter()
            r1 = execute_dag_transform_node_streaming(
                node_id="n_trim",
                component_id="trim",
                config={"columns": ["customer_name"]},
                upstream_sources=[{"staged_writer": writer, "staged_layer": "landing"}],
                output_writer=writer,
                chunk_size=1000,
            )
            r2 = execute_dag_transform_node_streaming(
                node_id="n_dedup",
                component_id="deduplicate",
                config={"subset": ["order_id"]},
                upstream_sources=[{"staged_writer": r1.staged_writer, "staged_layer": r1.staged_layer}],
                output_writer=writer,
                chunk_size=1000,
            )
            r3 = execute_dag_transform_node_streaming(
                node_id="n_dq",
                component_id="data_quality",
                config={"rules": [{"name": "amount_present", "column": "amount", "operator": "is_not_null"}]},
                upstream_sources=[{"staged_writer": r2.staged_writer, "staged_layer": r2.staged_layer}],
                output_writer=writer,
                chunk_size=1000,
            )
            r4 = execute_dag_transform_node_streaming(
                node_id="n_join",
                component_id="join",
                config={"leftKey": "region_code", "rightKey": "region_code", "joinType": "inner"},
                upstream_sources=[
                    {"staged_writer": r3.staged_writer, "staged_layer": r3.staged_layer},
                    {"staged_writer": writer, "staged_layer": "dag_dim"},
                ],
                output_writer=writer,
                chunk_size=1000,
            )
            t_tr = time.perf_counter() - t_tr_start

            # 3. Load to real ClickHouse with atomic swap (truncate_reload).
            t_load_start = time.perf_counter()
            ch.ensure_destination_table(
                dest_table,
                {
                    "order_id": "Int64",
                    "customer_name": "String",
                    "amount": "Float64",
                    "region_code": "String",
                    "created_at": "String",
                    "region_name": "String",
                },
                order_by=["order_id"],
            )
            try:
                load_res = ch.load_batches(
                    dest_table,
                    writer.iter_layer_batches(r4.staged_layer, as_dicts=True),
                    strategy="truncate_reload",
                    execution_code=exec_code,
                )
                # Re-running the same atomic swap must NOT duplicate rows.
                reload_res = ch.load_batches(
                    dest_table,
                    writer.iter_layer_batches(r4.staged_layer, as_dicts=True),
                    strategy="truncate_reload",
                    execution_code=f"{exec_code}-retry",
                )
                t_load = time.perf_counter() - t_load_start
                t_total = time.perf_counter() - t_total_start
                _, peak_bytes = tracemalloc.get_traced_memory()
                tracemalloc.stop()
                disk_bytes = _dir_size_bytes(Path(tmp_root))

                count_res = ch._require_client().query(f"SELECT count() FROM {dest_table}")
                actual_rows = int(count_res.result_rows[0][0])
                self.assertEqual(actual_rows, r4.output_rows)
                self.assertEqual(load_res["rows_loaded"], r4.output_rows)
                self.assertEqual(reload_res["rows_loaded"], r4.output_rows)
                print(
                    f"[E2E] rows_in={row_count} rows_loaded={actual_rows} rejected={r3.rejected_count} "
                    f"extract={t_ext:.3f}s transform={t_tr:.3f}s load={t_load:.3f}s total={t_total:.3f}s "
                    f"rps={actual_rows / max(t_total, 0.001):.1f} peak_mem_mb={peak_bytes / (1024*1024):.2f} "
                    f"temp_disk_mb={disk_bytes / (1024*1024):.2f}"
                )
            finally:
                ch._require_client().command(f"DROP TABLE IF EXISTS {dest_table}")
                ch.disconnect()


if __name__ == "__main__":
    unittest.main()
