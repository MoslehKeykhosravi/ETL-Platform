import tempfile
import unittest

from app.storage.parquet_store import ParquetBatchWriter


class TestParquetBatchStreaming(unittest.TestCase):
    def test_iter_layer_batches_streams_staged_batches_in_order(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            writer = ParquetBatchWriter(
                storage_root=tmpdir,
                tenant_id=1,
                pipeline_id=42,
                execution_code="exec-stream-001",
                compression="zstd",
                require_pyarrow=False,
            )
            writer.write_batch("transformed", [{"id": 1, "v": "a"}, {"id": 2, "v": "b"}])
            writer.write_batch("transformed", [{"id": 3, "v": "c"}])
            writer.write_batch("rejected", [{"id": 99, "err": "bad"}])
            writer.finalize_manifest()

            streamed = list(writer.iter_layer_batches("transformed"))
            self.assertEqual(len(streamed), 2)
            self.assertEqual(streamed[0], [{"id": 1, "v": "a"}, {"id": 2, "v": "b"}])
            self.assertEqual(streamed[1], [{"id": 3, "v": "c"}])


if __name__ == "__main__":
    unittest.main()
