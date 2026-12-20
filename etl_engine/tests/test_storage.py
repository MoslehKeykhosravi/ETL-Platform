import json
import tempfile
import unittest
from pathlib import Path

from app.exceptions import PermanentConfigurationError
from app.storage.parquet_store import (
    ParquetBatchWriter,
    build_execution_paths,
    cleanup_execution_storage,
    read_manifest,
    should_roll_file,
)


class TestParquetStorage(unittest.TestCase):
    def test_parquet_paths_are_tenant_isolated(self):
        paths = build_execution_paths("/data", 10, 42, "EXE-001")
        self.assertEqual(str(paths["landing"]), "/data/tenants/10/pipelines/42/executions/EXE-001/landing")
        self.assertEqual(str(paths["rejected"]), "/data/tenants/10/pipelines/42/executions/EXE-001/rejected")
        self.assertEqual(str(paths["manifests"]), "/data/tenants/10/pipelines/42/executions/EXE-001/manifests")

    def test_path_traversal_is_blocked(self):
        with self.assertRaises(PermanentConfigurationError):
            build_execution_paths("/data", 10, 42, "../escape")
        with self.assertRaises(PermanentConfigurationError):
            build_execution_paths("/data", 10, 42, "EXE/001")

    def test_should_roll_file(self):
        mb = 1024 * 1024
        self.assertFalse(should_roll_file(0, 100 * mb, 256))
        self.assertFalse(should_roll_file(100 * mb, 100 * mb, 256))
        self.assertTrue(should_roll_file(200 * mb, 100 * mb, 256))

    def test_manifest_sha256_and_cleanup_preserves_failed_runs(self):
        with tempfile.TemporaryDirectory() as tmp:
            writer = ParquetBatchWriter(
                storage_root=tmp,
                tenant_id=7,
                pipeline_id=9,
                execution_code="EXE-FAIL",
                compression="zstd",
                require_pyarrow=False,
            )
            entry = writer.write_batch("landing", [{"id": 1, "name": "alpha"}, {"id": 2, "name": "beta"}])
            self.assertIsNotNone(entry)
            manifest_path = writer.finalize_manifest()
            loaded = read_manifest(manifest_path)
            self.assertIsNotNone(loaded)
            assert loaded is not None
            self.assertEqual(loaded.total_rows, 2)
            self.assertEqual(len(loaded.files[0].sha256), 64)

            # Failed runs MUST preserve landing/transformed artifacts for recovery.
            cleaned_fail = cleanup_execution_storage(
                tmp, 7, 9, "EXE-FAIL", execution_status="failed"
            )
            self.assertFalse(cleaned_fail)
            self.assertTrue((writer.paths["landing"]).exists())

            # Successful runs clean landing/transformed while preserving manifest.
            cleaned_ok = cleanup_execution_storage(
                tmp, 7, 9, "EXE-FAIL", execution_status="succeeded", keep_manifest=True
            )
            self.assertTrue(cleaned_ok)
            self.assertFalse((writer.paths["landing"]).exists())
            self.assertTrue(manifest_path.exists())
            with manifest_path.open("r", encoding="utf-8") as fh:
                parsed = json.load(fh)
            self.assertEqual(parsed["execution_code"], "EXE-FAIL")


if __name__ == "__main__":
    unittest.main()
