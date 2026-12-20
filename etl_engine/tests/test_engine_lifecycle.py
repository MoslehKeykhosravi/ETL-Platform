import tempfile
import unittest

from app.config import EngineSettings
from app.exceptions import TransientConnectorError
from app.execution.engine import ExecutionEngine, ExecutionSpec
from app.transformation.polars_runner import TransformStep


class _FakeSourceConnector:
    def __init__(self, rows, *, fail_connect_once=False):
        self._rows = rows
        self._fail_connect_once = fail_connect_once
        self.connected = False

    def connect(self):
        if self._fail_connect_once:
            self._fail_connect_once = False
            raise TransientConnectorError("temporary login timeout")
        self.connected = True

    def disconnect(self):
        self.connected = False

    def test_connection(self):
        return True, "ok"

    def count_query_rows(self, where_sql, qualified_table, params=None):
        return len(self._rows)

    def estimate_row_count(self, qualified_table):
        return len(self._rows)

    def stream_batches(self, query, batch_size, params=None):
        yield self._rows


class _FakeClickHouseLoader:
    def __init__(self, *, drop_rows=0, fail_load_once=False):
        self._drop_rows = drop_rows
        self._fail_load_once = fail_load_once
        self.loaded_rows = []
        self.last_strategy = None

    def connect(self):
        pass

    def disconnect(self):
        pass

    def test_connection(self):
        return True, "ok"

    def ensure_destination_table(self, qualified_table, schema_spec, order_by=None):
        pass

    def load_batches(
        self,
        qualified_table,
        batches,
        *,
        strategy,
        execution_code,
        partition_column=None,
        window_start=None,
        window_end=None,
        key_columns=None,
    ):
        if self._fail_load_once:
            self._fail_load_once = False
            raise TransientConnectorError("socket reset")
        self.last_strategy = strategy
        collected = []
        for b in batches:
            collected.extend(b)
        self.loaded_rows = collected
        return {"rows_loaded": max(0, len(collected) - self._drop_rows)}


class TestExecutionEngineLifecycle(unittest.TestCase):
    def _settings(self, root):
        return EngineSettings(
            worker_id="test-worker",
            parquet_storage_root=root,
            checkpoint_dir=f"{root}/checkpoints",
            parquet_compression="zstd",
            parquet_max_file_mb=64,
            default_batch_size=1000,
            min_batch_size=100,
            max_batch_size=5000,
            memory_budget_mb=256,
            max_retries=2,
            retry_base_delay_ms=1,
            retry_max_delay_ms=10,
            watermark_overlap_minutes=15,
            query_timeout_seconds=30,
            control_plane_log_url=None,
            worker_api_token=None,
        )

    def test_full_happy_path_with_retries_and_quarantine(self):
        rows = [
            {"id": 1, "code": " a1 ", "updated_at": "2026-12-20T01:00:00Z"},
            {"id": 2, "code": None, "updated_at": "2026-12-20T01:10:00Z"},
            {"id": 3, "code": " b2 ", "updated_at": "2026-12-20T01:20:00Z"},
        ]
        loader = _FakeClickHouseLoader(fail_load_once=True)
        with tempfile.TemporaryDirectory() as tmp:
            engine = ExecutionEngine(
                self._settings(tmp),
                source_connector_factory=lambda _spec: _FakeSourceConnector(rows, fail_connect_once=True),
                destination_loader_factory=lambda _spec: loader,
                sleep_fn=lambda _s: None,
            )
            state = engine.execute(
                ExecutionSpec(
                    execution_code="EXE-HAPPY",
                    tenant_id=2,
                    pipeline_id=10,
                    pipeline_version_number=1,
                    extraction_strategy="watermark",
                    load_strategy="upsert",
                    source_table="dbo.batches",
                    destination_table="analytics.batches",
                    watermark_column="updated_at",
                    watermark_before="2026-12-20T00:30:00Z",
                    transforms=[
                        TransformStep(op="not_null_filter", column="code"),
                        TransformStep(op="trim", columns=["code"]),
                        TransformStep(op="upper", columns=["code"]),
                    ],
                )
            )
            self.assertEqual(state.status, "succeeded")
            self.assertEqual(state.rows_extracted, 3)
            self.assertEqual(state.rows_loaded, 2)
            self.assertEqual(state.rows_rejected, 1)
            self.assertEqual(state.watermark_after, "2026-12-20T01:20:00Z")
            self.assertIn("watermark_committed", state.checkpoint_stages)
            self.assertEqual([r["code"] for r in loader.loaded_rows], ["A1", "B2"])

    def test_reconciliation_mismatch_blocks_watermark_commit(self):
        rows = [
            {"id": 1, "updated_at": "2026-12-20T02:00:00Z"},
            {"id": 2, "updated_at": "2026-12-20T02:10:00Z"},
        ]
        with tempfile.TemporaryDirectory() as tmp:
            engine = ExecutionEngine(
                self._settings(tmp),
                source_connector_factory=lambda _spec: _FakeSourceConnector(rows),
                destination_loader_factory=lambda _spec: _FakeClickHouseLoader(drop_rows=1),
                sleep_fn=lambda _s: None,
            )
            state = engine.execute(
                ExecutionSpec(
                    execution_code="EXE-RECON-FAIL",
                    tenant_id=2,
                    pipeline_id=10,
                    pipeline_version_number=1,
                    extraction_strategy="watermark",
                    load_strategy="append",
                    source_table="dbo.batches",
                    destination_table="analytics.batches",
                    watermark_column="updated_at",
                    watermark_before="2026-12-20T01:00:00Z",
                )
            )
            self.assertEqual(state.status, "failed")
            self.assertEqual(state.error_code, "RECONCILIATION_FAILED")
            # Watermark must stay at watermark_before when reconciliation fails.
            self.assertEqual(state.watermark_after, "2026-12-20T01:00:00Z")
            self.assertNotIn("watermark_committed", state.checkpoint_stages)

    def test_dry_run_skips_external_connectors(self):
        with tempfile.TemporaryDirectory() as tmp:
            engine = ExecutionEngine(self._settings(tmp))
            state = engine.execute(
                ExecutionSpec(
                    execution_code="EXE-DRY",
                    tenant_id=1,
                    pipeline_id=1,
                    pipeline_version_number=1,
                    extraction_strategy="full",
                    load_strategy="truncate_reload",
                    source_table="dbo.items",
                    destination_table="analytics.items",
                    dry_run=True,
                )
            )
            self.assertEqual(state.status, "succeeded")
            self.assertEqual(state.stage, "dry_run_validated")

    def test_unconfigured_connectors_fail_honestly(self):
        with tempfile.TemporaryDirectory() as tmp:
            engine = ExecutionEngine(self._settings(tmp))
            state = engine.execute(
                ExecutionSpec(
                    execution_code="EXE-UNCONF",
                    tenant_id=1,
                    pipeline_id=1,
                    pipeline_version_number=1,
                    extraction_strategy="full",
                    load_strategy="append",
                    source_table="dbo.items",
                    destination_table="analytics.items",
                )
            )
            self.assertEqual(state.status, "failed")
            self.assertEqual(state.error_code, "DEPENDENCY_UNAVAILABLE")


if __name__ == "__main__":
    unittest.main()
