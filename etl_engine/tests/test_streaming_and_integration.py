from __future__ import annotations

import json
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from app.config import EngineSettings
from app.connectors.clickhouse import ClickHouseConfig, ClickHouseLoader
from app.connectors.sqlserver_adbc import SqlServerAdbcConfig, SqlServerAdbcConnector
from app.execution.engine import ExecutionEngine, ExecutionSpec
from app.execution.queue_consumer import ControlPlaneQueueClient, DurableQueueConsumer
from app.storage.parquet_store import read_manifest


class _MultiBatchSource:
    def __init__(self, batches: list[list[dict[str, Any]]]) -> None:
        self._batches = batches

    def connect(self) -> None:
        return None

    def disconnect(self) -> None:
        return None

    def stream_batches(self, query: str, batch_size: int, params: dict[str, Any] | None = None):
        for batch in self._batches:
            yield [dict(r) for r in batch]


class _CapturingDestination:
    def __init__(self, on_batch=None) -> None:
        self.loaded_rows: list[dict[str, Any]] = []
        self.batches_seen = 0
        self._on_batch = on_batch

    def connect(self) -> None:
        return None

    def disconnect(self) -> None:
        return None

    def load_batches(self, table: str, batches, **kwargs) -> dict[str, Any]:
        for batch in batches:
            self.batches_seen += 1
            if self._on_batch is not None:
                self._on_batch(self.batches_seen)
            if isinstance(batch, list):
                self.loaded_rows.extend(batch)
            elif hasattr(batch, "to_pylist"):
                self.loaded_rows.extend(batch.to_pylist())
        return {"rows_loaded": len(self.loaded_rows)}


class _FakeAdbcCursor:
    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self._rows = rows

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return None

    def execute(self, query: str, parameters=None):
        self._query = query

    def fetch_record_batch(self):
        class _Reader:
            def __init__(self, data):
                self._batches = [data] if data else []

            def __iter__(self):
                return iter(self._batches)

        return _Reader(self._rows)

    def close(self):
        return None


class _FakeAdbcConn:
    def __init__(self, rows):
        self._rows = rows

    def cursor(self):
        return _FakeAdbcCursor(self._rows)

    def close(self):
        return None


class _FakeAdbcDriver:
    def __init__(self, rows):
        self._rows = rows
        self.last_uri = None

    def connect(self, uri: str):
        self.last_uri = uri
        return _FakeAdbcConn(self._rows)


class _FakeClickHouseClient:
    def __init__(self) -> None:
        self.inserted: list[tuple[str, list[list[Any]], list[str]]] = []
        self.commands: list[str] = []

    def command(self, sql: str):
        self.commands.append(sql)
        return ""

    def insert(self, table: str, data, column_names=None):
        self.inserted.append((table, list(data), list(column_names or [])))

    def close(self):
        return None


class StreamingDagIntegrationTests(unittest.TestCase):
    def _make_settings(self, tmpdir: str, worker_id: str = "worker-it-01") -> EngineSettings:
        return EngineSettings(
            worker_id=worker_id,
            parquet_storage_root=str(Path(tmpdir) / "parquet"),
            checkpoint_dir=str(Path(tmpdir) / "checkpoints"),
            parquet_compression="zstd",
            parquet_max_file_mb=64,
            default_batch_size=2,
            min_batch_size=1,
            max_batch_size=100,
            memory_budget_mb=128,
            max_retries=1,
            retry_base_delay_ms=1,
            retry_max_delay_ms=5,
            watermark_overlap_minutes=5,
            query_timeout_seconds=30,
            control_plane_log_url=None,
            worker_api_token="mwrk_worker-it-01_secret",
        )

    def test_streaming_parquet_staged_transformation_chain(self) -> None:
        """Forces spill to disk (max_in_memory_rows=2) and executes:
        source_orders (staged) -> filter -> derived_column -> join (with customers)
        -> aggregate -> sort (external merge) -> data_quality -> destination (streamed)."""
        with tempfile.TemporaryDirectory() as tmpdir:
            order_batches = [
                [
                    {"order_id": 1, "customer_id": "c1", "amount": 100.0},
                    {"order_id": 2, "customer_id": "c2", "amount": -5.0},
                ],
                [
                    {"order_id": 3, "customer_id": "c1", "amount": 50.0},
                    {"order_id": 4, "customer_id": "c3", "amount": 200.0},
                ],
                [
                    {"order_id": 5, "customer_id": "c2", "amount": 80.0},
                    {"order_id": 6, "customer_id": "c3", "amount": 20.0},
                ],
            ]
            customer_batches = [
                [
                    {"customer_id": "c1", "region": "west"},
                    {"customer_id": "c2", "region": "east"},
                    {"customer_id": "c3", "region": "north"},
                ]
            ]
            class _QueryRoutedSource:
                def connect(self) -> None:
                    return None

                def disconnect(self) -> None:
                    return None

                def stream_batches(self, query: str, batch_size: int, params: dict[str, Any] | None = None):
                    rows = customer_batches if "customers" in query.lower() else order_batches
                    for batch in rows:
                        yield [dict(r) for r in batch]

            dest = _CapturingDestination()

            def _source_factory(_spec):
                return _QueryRoutedSource()

            engine = ExecutionEngine(
                self._make_settings(tmpdir),
                source_connector_factory=_source_factory,
                destination_loader_factory=lambda _spec: dest,
            )

            spec = ExecutionSpec(
                execution_code="exec-stream-chain-01",
                tenant_id=7,
                pipeline_id=12,
                pipeline_version_number=3,
                extraction_strategy="full",
                load_strategy="append",
                source_table="dbo.orders",
                destination_table="analytics.region_sales",
                batch_size=2,
                max_in_memory_rows=3,  # Forces 6-row orders stream to spill to disk while fitting 3-row lookup build side.
                dag={
                    "nodes": [
                        {"id": "src_orders", "componentId": "src_sqlserver", "label": "Orders", "category": "source", "config": {"table": "dbo.orders"}},
                        {"id": "src_customers", "componentId": "src_sqlserver", "label": "Customers", "category": "source", "config": {"table": "dbo.customers"}},
                        {"id": "flt_pos", "componentId": "filter_rows", "label": "Positive", "category": "transform", "config": {"conditions": [{"column": "amount", "operator": "gt", "value": 0}]}},
                        {"id": "drv_gross", "componentId": "derived_column", "label": "Gross", "category": "transform", "config": {"targetColumn": "gross", "fn": "mul", "leftColumn": "amount", "rightValue": 1.1}},
                        {"id": "join_cust", "componentId": "join", "label": "Join", "category": "transform", "config": {"leftKey": "customer_id", "rightKey": "customer_id", "joinType": "inner"}},
                        {"id": "agg_region", "componentId": "aggregate", "label": "Aggregate", "category": "transform", "config": {"groupBy": ["region"], "aggregations": [{"fn": "sum", "column": "gross", "alias": "total_gross"}, {"fn": "count", "column": "order_id", "alias": "orders"}]}},
                        {"id": "sort_region", "componentId": "sort", "label": "Sort", "category": "transform", "config": {"orderBy": [{"column": "region", "direction": "asc"}]}},
                        {"id": "dq_check", "componentId": "data_quality", "label": "Quality", "category": "transform", "config": {"rules": [{"name": "min_gross", "column": "total_gross", "operator": "gte", "value": 100}]}},
                        {"id": "dst_ch", "componentId": "dst_clickhouse", "label": "ClickHouse", "category": "destination", "config": {"table": "analytics.region_sales"}},
                    ],
                    "edges": [
                        {"id": "e1", "source": "src_orders", "target": "flt_pos"},
                        {"id": "e2", "source": "flt_pos", "target": "drv_gross"},
                        {"id": "e3", "source": "drv_gross", "target": "join_cust"},
                        {"id": "e4", "source": "src_customers", "target": "join_cust"},
                        {"id": "e5", "source": "join_cust", "target": "agg_region"},
                        {"id": "e6", "source": "agg_region", "target": "sort_region"},
                        {"id": "e7", "source": "sort_region", "target": "dq_check"},
                        {"id": "e8", "source": "dq_check", "target": "dst_ch"},
                    ],
                },
            )

            state = engine.execute(spec)
            self.assertEqual(state.status, "partially_succeeded", state.error_message)
            self.assertEqual(state.rows_rejected, 1)  # east (88.0) quarantined by dq_check (< 100)
            self.assertEqual(len(dest.loaded_rows), 2)
            self.assertEqual(dest.loaded_rows[0]["region"], "north")
            self.assertAlmostEqual(dest.loaded_rows[0]["total_gross"], 242.0, places=3)
            self.assertEqual(dest.loaded_rows[0]["orders"], 2)
            self.assertEqual(dest.loaded_rows[1]["region"], "west")
            self.assertAlmostEqual(dest.loaded_rows[1]["total_gross"], 165.0, places=3)
            self.assertEqual(dest.loaded_rows[1]["orders"], 2)

            # Confirm staged NDJSON/Parquet DAG files were written under tenant-confined dir.
            dag_dir = (
                Path(tmpdir)
                / "parquet"
                / "tenants"
                / "7"
                / "pipelines"
                / "12"
                / "executions"
                / "exec-stream-chain-01"
                / "dag"
            )
            self.assertTrue(dag_dir.exists())
            self.assertTrue((dag_dir / "dag_src_orders").exists())
            self.assertTrue((dag_dir / "dag_sort_region").exists())
            self.assertFalse((dag_dir / "_sort_sort_region").exists())

    def test_sqlserver_adbc_extraction_to_clickhouse_loader_end_to_end(self) -> None:
        source_rows = [
            {"id": 1, "sku": "A1", "qty": 4},
            {"id": 2, "sku": "B2", "qty": 9},
        ]
        fake_driver = _FakeAdbcDriver(source_rows)
        fake_ch = _FakeClickHouseClient()

        src = SqlServerAdbcConnector(
            SqlServerAdbcConfig(
                uri_env="UNUSED",
                direct_uri="mssql://user:pass@sql.internal:1433/erp",
            ),
            dbapi_module=fake_driver,
        )
        dst = ClickHouseLoader(
            ClickHouseConfig(
                override_params={
                    "host": "ch.internal",
                    "port": 8123,
                    "username": "writer",
                    "password": "secret",
                    "database": "analytics",
                    "secure": False,
                },
            ),
            client_factory=lambda **_kwargs: fake_ch,
        )

        src.connect()
        dst.connect()
        try:
            batches = list(src.stream_batches("SELECT id, sku, qty FROM dbo.inv", batch_size=2))
            summary = dst.load_batches(
                "analytics.inv",
                batches,
                strategy="append",
                execution_code="exec-ch-e2e",
            )
        finally:
            src.disconnect()
            dst.disconnect()

        self.assertEqual(fake_driver.last_uri, "mssql://user:pass@sql.internal:1433/erp")
        self.assertEqual(summary["rows_loaded"], 2)
        self.assertEqual(len(fake_ch.inserted), 1)
        self.assertEqual(fake_ch.inserted[0][0], "analytics.inv")
        self.assertEqual(fake_ch.inserted[0][2], ["id", "sku", "qty"])

    def test_cancellation_mid_write_stops_remaining_batches_and_skips_watermark(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            batches = [
                [{"id": 1, "val": "b1"}],
                [{"id": 2, "val": "b2"}],
                [{"id": 3, "val": "b3"}],
            ]
            holder: dict[str, ExecutionEngine] = {}

            def _cancel_after_first(batch_num: int) -> None:
                if batch_num == 1:
                    holder["engine"].request_cancel("exec-cancel-write")

            dest = _CapturingDestination(on_batch=_cancel_after_first)
            engine = ExecutionEngine(
                self._make_settings(tmpdir),
                source_connector_factory=lambda _spec: _MultiBatchSource(batches),
                destination_loader_factory=lambda _spec: dest,
            )
            holder["engine"] = engine

            spec = ExecutionSpec(
                execution_code="exec-cancel-write",
                tenant_id=1,
                pipeline_id=1,
                pipeline_version_number=1,
                extraction_strategy="full",
                load_strategy="append",
                source_table="dbo.big",
                destination_table="analytics.big",
                batch_size=1,
                dag={
                    "nodes": [
                        {"id": "src", "componentId": "src_sqlserver", "label": "Src", "category": "source", "config": {"table": "dbo.big"}},
                        {"id": "dst", "componentId": "dst_clickhouse", "label": "Dst", "category": "destination", "config": {"table": "analytics.big"}},
                    ],
                    "edges": [{"id": "e1", "source": "src", "target": "dst"}],
                },
            )
            state = engine.execute(spec)
            self.assertEqual(state.status, "cancelled")
            self.assertEqual(dest.batches_seen, 1)
            self.assertEqual(len(dest.loaded_rows), 1)
            self.assertIsNone(state.watermark_after)


class CompetingWorkersHttpIntegrationTests(unittest.TestCase):
    def test_two_competing_workers_and_revoked_token_over_real_http(self) -> None:
        lock = threading.Lock()
        state: dict[str, Any] = {
            "tokens": {
                "worker-a": "mwrk_worker-a_secret",
                "worker-b": "mwrk_worker-b_secret",
            },
            "revoked": {"worker-revoked": "mwrk_worker-revoked_old"},
            "job": {
                "id": 42,
                "execution_code": "exec-race-42",
                "status": "queued",
                "claimed_by": None,
                "lease_generation": 0,
                "lease_token": None,
                "payload_json": {
                    "executionCode": "exec-race-42",
                    "tenantId": 1,
                    "pipelineId": 2,
                    "versionNumber": 1,
                    "extractionStrategy": "full",
                    "loadStrategy": "append",
                    "sourceTable": "dbo.t",
                    "destinationTable": "analytics.t",
                    "dryRun": True,
                },
            },
            "claims": [],
            "completions": [],
        }

        class _Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                return None

            def _send(self, code: int, body: dict[str, Any]):
                raw = json.dumps(body).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def _auth(self) -> str | None:
                hdr = self.headers.get("Authorization") or ""
                if not hdr.startswith("Bearer "):
                    return None
                tok = hdr[7:].strip()
                for wid, expected in state["tokens"].items():
                    if tok == expected:
                        return wid
                return None

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or "0")
                payload = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
                wid = self._auth()
                if wid is None:
                    return self._send(401, {"error": "revoked or invalid worker credential"})
                if payload.get("workerId") and payload["workerId"] != wid:
                    return self._send(403, {"error": "worker identity mismatch"})

                with lock:
                    job = state["job"]
                    if self.path == "/api/internal/v1/jobs/claim":
                        if job["status"] == "queued":
                            job["status"] = "claimed"
                            job["claimed_by"] = wid
                            job["lease_generation"] += 1
                            job["lease_token"] = f"ltok-{wid}-{job['lease_generation']}"
                            state["claims"].append(wid)
                            return self._send(200, {"job": dict(job)})
                        return self._send(200, {"job": None})

                    if self.path.endswith("/heartbeat"):
                        if (
                            job["status"] != "claimed"
                            or job["claimed_by"] != wid
                            or payload.get("leaseToken") != job["lease_token"]
                            or payload.get("leaseGeneration") != job["lease_generation"]
                        ):
                            return self._send(409, {"error": "lease conflict"})
                        return self._send(200, {"renewed": True, "cancelled": False})

                    if self.path.endswith("/complete"):
                        if (
                            job["status"] != "claimed"
                            or job["claimed_by"] != wid
                            or payload.get("leaseToken") != job["lease_token"]
                            or payload.get("leaseGeneration") != job["lease_generation"]
                        ):
                            return self._send(409, {"error": "lease conflict"})
                        job["status"] = "succeeded" if payload.get("succeeded") else "queued"
                        state["completions"].append((wid, payload.get("succeeded"), payload.get("leaseGeneration")))
                        return self._send(200, {"job": dict(job), "alreadyCompleted": False})

                return self._send(404, {"error": "not found"})

        server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base_url = f"http://127.0.0.1:{port}"
            # 1. Revoked worker credential returns 401.
            revoked_client = ControlPlaneQueueClient(
                base_url, "mwrk_worker-revoked_old", worker_id="worker-revoked"
            )
            import urllib.error

            with self.assertRaises(urllib.error.HTTPError) as ctx:
                revoked_client.claim_job("worker-revoked", 60)
            self.assertEqual(ctx.exception.code, 401)

            # 2. Two competing valid workers race over real HTTP; exactly one claims & completes.
            with tempfile.TemporaryDirectory() as tmpdir:
                def _make_consumer(wid: str):
                    settings = EngineSettings(
                        worker_id=wid,
                        parquet_storage_root=str(Path(tmpdir) / wid / "p"),
                        checkpoint_dir=str(Path(tmpdir) / wid / "c"),
                        parquet_compression="zstd",
                        parquet_max_file_mb=64,
                        default_batch_size=10,
                        min_batch_size=1,
                        max_batch_size=100,
                        memory_budget_mb=64,
                        max_retries=1,
                        retry_base_delay_ms=1,
                        retry_max_delay_ms=5,
                        watermark_overlap_minutes=5,
                        query_timeout_seconds=10,
                        control_plane_log_url=None,
                        worker_api_token=state["tokens"][wid],
                        control_plane_url=base_url,
                    )
                    eng = ExecutionEngine(settings)
                    transport = ControlPlaneQueueClient(
                        base_url, state["tokens"][wid], worker_id=wid
                    )
                    return DurableQueueConsumer(
                        transport,
                        eng,
                        worker_id=wid,
                        lease_seconds=60,
                        heartbeat_interval_seconds=10.0,
                    )

                c_a = _make_consumer("worker-a")
                c_b = _make_consumer("worker-b")
                results: list[dict[str, Any] | None] = []
                res_lock = threading.Lock()

                def _run(consumer):
                    r = consumer.run_once()
                    with res_lock:
                        results.append(r)

                t1 = threading.Thread(target=_run, args=(c_a,))
                t2 = threading.Thread(target=_run, args=(c_b,))
                t1.start()
                t2.start()
                t1.join(timeout=5)
                t2.join(timeout=5)

                self.assertEqual(len(state["claims"]), 1)
                self.assertEqual(len(state["completions"]), 1)
                self.assertEqual(state["completions"][0][1], True)
                self.assertEqual(state["completions"][0][2], 1)
                self.assertEqual(sum(1 for r in results if r is not None), 1)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
