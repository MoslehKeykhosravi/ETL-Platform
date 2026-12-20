from __future__ import annotations

import json
import unittest

from app.execution.heartbeat import build_heartbeat_payload, send_heartbeat


class _FakeResponse:
    def __init__(self, body: dict):
        self._body = json.dumps(body).encode("utf-8")

    def read(self) -> bytes:
        return self._body

    def __enter__(self) -> "_FakeResponse":
        return self

    def __exit__(self, *_args) -> None:
        return None


class HeartbeatTests(unittest.TestCase):
    def test_build_payload_shape_and_bounds(self) -> None:
        payload = build_heartbeat_payload(
            worker_id="py-worker-eu-1",
            queue="batch-high",
            active_jobs=3,
            cpu_percent=142.5,
            memory_mb=2048,
            hostname="worker-eu-01.internal",
        )
        self.assertEqual(payload["workerId"], "py-worker-eu-1")
        self.assertEqual(payload["hostname"], "worker-eu-01.internal")
        self.assertEqual(payload["queue"], "batch-high")
        self.assertEqual(payload["activeJobs"], 3)
        self.assertEqual(payload["cpuPercent"], 100.0)
        self.assertEqual(payload["memoryMb"], 2048.0)
        self.assertIn("sqlserver_adbc", payload["capabilities"])

    def test_send_heartbeat_posts_bearer_header(self) -> None:
        captured = {}

        def fake_opener(req, timeout=5.0):
            captured["url"] = req.full_url
            captured["method"] = req.get_method()
            captured["auth"] = req.get_header("Authorization")
            captured["body"] = json.loads(req.data.decode("utf-8"))
            captured["timeout"] = timeout
            return _FakeResponse({"worker": {"workerId": "py-1", "health": "online"}})

        payload = build_heartbeat_payload(worker_id="py-1", hostname="h1")
        res = send_heartbeat("https://control.example.com/", "secret-tok", payload, opener=fake_opener)
        self.assertEqual(captured["url"], "https://control.example.com/api/v1/workers/heartbeat")
        self.assertEqual(captured["method"], "POST")
        self.assertEqual(captured["auth"], "Bearer secret-tok")
        self.assertEqual(captured["body"]["workerId"], "py-1")
        self.assertEqual(res["worker"]["health"], "online")


if __name__ == "__main__":
    unittest.main()
