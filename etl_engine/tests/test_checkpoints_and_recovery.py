import tempfile
import unittest

from app.exceptions import ExecutionLockError, PermanentConfigurationError, TransientConnectorError
from app.execution.checkpoints import (
    CheckpointStore,
    ExecutionCheckpoint,
    ExecutionLock,
    determine_resume_stage,
)
from app.execution.retry import compute_backoff_ms, run_with_retry


class TestCheckpointsAndRecovery(unittest.TestCase):
    def test_checkpoint_roundtrip_and_resume_stage(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = CheckpointStore(tmp)
            cp = ExecutionCheckpoint(
                execution_code="EXE-200",
                tenant_id=1,
                pipeline_id=5,
                rows_extracted=100,
                watermark_before="2026-12-01T00:00:00Z",
                watermark_candidate="2026-12-02T00:00:00Z",
            )
            cp.mark_stage("validated")
            cp.mark_stage("extracted")
            store.save(cp)

            loaded = store.load(1, 5, "EXE-200")
            self.assertIsNotNone(loaded)
            assert loaded is not None
            self.assertEqual(loaded.rows_extracted, 100)
            self.assertEqual(determine_resume_stage(loaded), "transformed")
            loaded.mark_stage("transformed")
            loaded.mark_stage("loaded")
            loaded.mark_stage("reconciled")
            loaded.mark_stage("watermark_committed")
            self.assertEqual(determine_resume_stage(loaded), "completed")

    def test_execution_lock_prevents_concurrent_runs(self):
        with tempfile.TemporaryDirectory() as tmp:
            lock1 = ExecutionLock(tmp, 1, 5, "EXE-300", worker_id="w1")
            lock2 = ExecutionLock(tmp, 1, 5, "EXE-300", worker_id="w2")
            lock1.acquire()
            try:
                with self.assertRaises(ExecutionLockError):
                    lock2.acquire()
            finally:
                lock1.release()
            # Re-acquiring succeeds cleanly after release.
            lock2.acquire()
            lock2.release()

    def test_retry_only_retries_transient_errors(self):
        attempts = {"count": 0}
        sleeps = []

        def flaky():
            attempts["count"] += 1
            if attempts["count"] < 3:
                raise TransientConnectorError("deadlock detected")
            return "ok"

        out = run_with_retry(
            flaky,
            max_retries=3,
            base_delay_ms=100,
            sleep_fn=sleeps.append,
        )
        self.assertEqual(out, "ok")
        self.assertEqual(attempts["count"], 3)
        self.assertEqual(len(sleeps), 2)

        perm_attempts = {"count": 0}

        def bad_config():
            perm_attempts["count"] += 1
            raise PermanentConfigurationError("invalid SQL column")

        with self.assertRaises(PermanentConfigurationError):
            run_with_retry(bad_config, max_retries=3, sleep_fn=sleeps.append)
        self.assertEqual(perm_attempts["count"], 1)

        backoff = compute_backoff_ms(2, base_delay_ms=500, max_delay_ms=10000, jitter_ratio=0.0)
        self.assertEqual(backoff, 1000)


if __name__ == "__main__":
    unittest.main()
