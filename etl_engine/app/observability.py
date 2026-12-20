"""Standard-library OpenTelemetry W3C Trace Context and structured log helpers."""

from __future__ import annotations

import json
import os
import re
import time
from datetime import datetime, timezone
from typing import Any

_TRACEPARENT_RE = re.compile(r"^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$")
_REDACTED_KEY_RE = re.compile(r"(secret|token|password|authorization|cookie|api[-_]?key|pat)", re.I)


def parse_traceparent(header_value: str | None) -> dict[str, str] | None:
    """Parse a W3C traceparent header, returning None for invalid or all-zero IDs."""
    if not header_value:
        return None
    match = _TRACEPARENT_RE.match(header_value.strip().lower())
    if not match:
        return None
    trace_id, span_id, flags = match.groups()
    if set(trace_id) == {"0"} or set(span_id) == {"0"}:
        return None
    return {"trace_id": trace_id, "span_id": span_id, "trace_flags": flags}


def verify_worker_bearer(
    expected_token: str | None,
    authorization: str | None,
    env: str = "development",
) -> tuple[bool, int, str]:
    """Pure fail-closed worker auth validator (503 when unset in production)."""
    import hmac

    if not expected_token or not expected_token.strip():
        if env.strip().lower() == "production":
            return (False, 503, "Worker authentication is not configured in production.")
        return (True, 200, "ok")

    if not authorization or not authorization.startswith("Bearer "):
        return (False, 401, "Missing worker bearer token.")

    provided = authorization[len("Bearer ") :].strip()
    if not hmac.compare_digest(provided, expected_token.strip()):
        return (False, 403, "Invalid worker bearer token.")

    return (True, 200, "ok")


def format_structured_log(
    level: str,
    event: str,
    service_name: str = "meridian-etl-engine",
    trace_id: str | None = None,
    fields: dict[str, Any] | None = None,
) -> str:
    """Serialize a structured JSON log line with sensitive keys redacted."""
    payload: dict[str, Any] = {
        "ts": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "level": level,
        "service": os.getenv("OTEL_SERVICE_NAME", service_name),
        "event": event,
    }
    if trace_id:
        payload["traceId"] = trace_id
    if fields:
        for key, value in fields.items():
            payload[key] = "[REDACTED]" if _REDACTED_KEY_RE.search(key) else value
    return json.dumps(payload, separators=(",", ":"))


def build_otlp_span(
    name: str,
    trace_id: str,
    span_id: str,
    start_time_s: float,
    end_time_s: float,
    attributes: dict[str, str | int | bool] | None = None,
    status_ok: bool = True,
) -> dict[str, Any]:
    """Build a single OTLP/HTTP JSON span dict for export to an OTel Collector."""
    encoded_attrs = []
    for key, value in (attributes or {}).items():
        if isinstance(value, bool):
            encoded_attrs.append({"key": key, "value": {"boolValue": value}})
        elif isinstance(value, int):
            encoded_attrs.append({"key": key, "value": {"intValue": str(value)}})
        else:
            encoded_attrs.append({"key": key, "value": {"stringValue": str(value)[:512]}})
    return {
        "traceId": trace_id,
        "spanId": span_id,
        "name": name,
        "kind": 2,
        "startTimeUnixNano": str(int(max(0.0, start_time_s) * 1_000_000_000)),
        "endTimeUnixNano": str(int(max(start_time_s, end_time_s) * 1_000_000_000)),
        "attributes": encoded_attrs,
        "status": {"code": 1 if status_ok else 2},
    }


def now_epoch_seconds() -> float:
    return time.time()
