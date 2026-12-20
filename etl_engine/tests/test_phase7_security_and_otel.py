import json
import unittest

from app.observability import (
    build_otlp_span,
    format_structured_log,
    parse_traceparent,
    verify_worker_bearer,
)


class Phase7SecurityAndOtelTests(unittest.TestCase):
    def test_verify_worker_bearer_fails_closed_in_production(self):
        ok, status, _ = verify_worker_bearer(None, None, env="production")
        self.assertFalse(ok)
        self.assertEqual(status, 503)

        ok_dev, status_dev, _ = verify_worker_bearer(None, None, env="development")
        self.assertTrue(ok_dev)
        self.assertEqual(status_dev, 200)

        ok_missing, status_missing, _ = verify_worker_bearer("tok123", None, env="production")
        self.assertFalse(ok_missing)
        self.assertEqual(status_missing, 401)

        ok_bad, status_bad, _ = verify_worker_bearer("tok123", "Bearer wrong", env="production")
        self.assertFalse(ok_bad)
        self.assertEqual(status_bad, 403)

        ok_good, status_good, _ = verify_worker_bearer("tok123", "Bearer tok123", env="production")
        self.assertTrue(ok_good)
        self.assertEqual(status_good, 200)

    def test_parse_traceparent_and_otlp_span(self):
        tp = parse_traceparent("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01")
        self.assertIsNotNone(tp)
        self.assertEqual(tp["trace_id"], "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertIsNone(parse_traceparent("00-" + "0" * 32 + "-00f067aa0ba902b7-01"))
        self.assertIsNone(parse_traceparent("not-valid"))

        span = build_otlp_span(
            "etl.extract",
            tp["trace_id"],
            tp["span_id"],
            1700000000.0,
            1700000001.5,
            {"rows": 100, "ok": True},
        )
        self.assertEqual(span["traceId"], "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertEqual(span["status"]["code"], 1)

    def test_structured_log_redacts_secrets(self):
        raw = format_structured_log(
            "info",
            "worker.heartbeat",
            trace_id="4bf92f3577b34da6a3ce929d0e0e4736",
            fields={"workerId": "w1", "apiToken": "super-secret", "dbPassword": "pw"},
        )
        data = json.loads(raw)
        self.assertEqual(data["workerId"], "w1")
        self.assertEqual(data["apiToken"], "[REDACTED]")
        self.assertEqual(data["dbPassword"], "[REDACTED]")
        self.assertNotIn("super-secret", raw)


if __name__ == "__main__":
    unittest.main()
