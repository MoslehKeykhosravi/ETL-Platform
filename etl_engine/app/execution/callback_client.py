from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from typing import Any

logger = logging.getLogger("meridian.etl.callback")


def emit_execution_event(
    callback_url: str | None,
    worker_api_token: str | None,
    payload: dict[str, Any],
    *,
    trace_id: str | None = None,
    timeout_seconds: float = 5.0,
) -> tuple[bool, str]:
    """Post a structured execution event to the control plane callback URL.

    Fail-safe by design: network or HTTP failures are logged and returned rather
    than crashing an in-flight ETL execution.
    """
    if not callback_url or not callback_url.strip():
        return False, "callback_url_unset"

    url = callback_url.strip()
    if not (url.startswith("http://") or url.startswith("https://")):
        return False, "invalid_callback_scheme"

    headers = {"Content-Type": "application/json"}
    if worker_api_token and worker_api_token.strip():
        headers["Authorization"] = f"Bearer {worker_api_token.strip()}"
    if trace_id and trace_id.strip():
        headers["traceparent"] = trace_id.strip()

    body = json.dumps(payload, default=str).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")

    try:
        with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
            code = getattr(resp, "status", 200)
            if 200 <= int(code) < 300:
                return True, f"http_{code}"
            return False, f"http_{code}"
    except urllib.error.HTTPError as exc:
        logger.warning("Control-plane callback HTTP %s for %s", exc.code, url)
        return False, f"http_{exc.code}"
    except Exception as exc:
        logger.warning("Control-plane callback failed for %s: %s", url, exc)
        return False, f"error:{exc}"
