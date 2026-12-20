import unittest

from app.quality.reconciliation import can_commit_watermark, partitioned_checksum_diff, reconcile_counts


class TestReconciliation(unittest.TestCase):
    def test_reconcile_counts_passes_with_quarantine(self):
        report = reconcile_counts(
            source_count=100,
            extracted_count=100,
            loaded_count=96,
            rejected_count=4,
        )
        self.assertTrue(report.passed)
        self.assertEqual(report.discrepancy, 0)

    def test_reconcile_counts_fails_on_mismatch(self):
        report = reconcile_counts(
            source_count=100,
            extracted_count=98,
            loaded_count=95,
            rejected_count=2,
        )
        self.assertFalse(report.passed)
        self.assertEqual(len(report.notes), 2)

    def test_partitioned_checksum_diff(self):
        matched, diff = partitioned_checksum_diff(
            {"202611": "aaa", "202612": "bbb"},
            {"202611": "aaa", "202612": "ccc"},
        )
        self.assertFalse(matched)
        self.assertEqual(diff, ["202612"])

    def test_watermark_commit_guard(self):
        ok_report = reconcile_counts(source_count=10, extracted_count=10, loaded_count=10, rejected_count=0)
        bad_report = reconcile_counts(source_count=10, extracted_count=9, loaded_count=8, rejected_count=0)

        allowed, _ = can_commit_watermark(
            execution_status="succeeded",
            reconciliation=ok_report,
            watermark_before="2026-12-01T00:00:00Z",
            watermark_candidate="2026-12-02T00:00:00Z",
            rows_extracted=10,
        )
        self.assertTrue(allowed)

        # Never commit on failure or failed reconciliation.
        self.assertFalse(
            can_commit_watermark(
                execution_status="failed",
                reconciliation=ok_report,
                watermark_before="2026-12-01T00:00:00Z",
                watermark_candidate="2026-12-02T00:00:00Z",
                rows_extracted=10,
            )[0]
        )
        self.assertFalse(
            can_commit_watermark(
                execution_status="succeeded",
                reconciliation=bad_report,
                watermark_before="2026-12-01T00:00:00Z",
                watermark_candidate="2026-12-02T00:00:00Z",
                rows_extracted=9,
            )[0]
        )
        # Never regress watermark backward.
        self.assertFalse(
            can_commit_watermark(
                execution_status="succeeded",
                reconciliation=ok_report,
                watermark_before="2026-12-05T00:00:00Z",
                watermark_candidate="2026-12-02T00:00:00Z",
                rows_extracted=10,
            )[0]
        )


if __name__ == "__main__":
    unittest.main()
