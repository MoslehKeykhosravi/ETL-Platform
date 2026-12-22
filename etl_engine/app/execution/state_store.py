"""Atomic filesystem-backed persistent execution state store.

Ensures worker restarts never lose execution status, node progress, metrics,
specs, or structured logs. Credentials and envelopes are never persisted.
"""

from __future__ import annotations

import json
import os
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..security import ensure_within_root, validate_path_segment
from ..security_envelopes import redact_secrets


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _atomic_write_json(target: Path, payload: dict[str, Any]) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, indent=2, sort_keys=True, default=str)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp, target)


class PersistentExecutionStateStore:
    """Durable per-execution state, sanitized spec, and log store on disk."""

    def __init__(self, base_dir: str) -> None:
        self._root = Path(base_dir) / "executions"
        self._root.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()

    def _safe_file(self, execution_code: str, suffix: str) -> Path:
        safe = validate_path_segment(execution_code, "execution_code")
        return ensure_within_root(self._root, self._root / f"{safe}{suffix}")

    def save_state(self, execution_code: str, state_dict: dict[str, Any]) -> Path:
        target = self._safe_file(execution_code, ".state.json")
        sanitized = redact_secrets(state_dict)
        with self._lock:
            _atomic_write_json(target, sanitized)
        return target

    def load_state(self, execution_code: str) -> dict[str, Any] | None:
        try:
            target = self._safe_file(execution_code, ".state.json")
        except Exception:
            return None
        if not target.exists():
            return None
        with self._lock:
            with target.open("r", encoding="utf-8") as fh:
                return json.load(fh)

    def list_states(self) -> list[dict[str, Any]]:
        results: list[dict[str, Any]] = []
        with self._lock:
            for path in sorted(self._root.glob("*.state.json")):
                try:
                    with path.open("r", encoding="utf-8") as fh:
                        results.append(json.load(fh))
                except Exception:
                    continue
        return results

    def save_spec(self, execution_code: str, spec_dict: dict[str, Any]) -> Path:
        """Persist non-sensitive execution specification metadata for retry/reload durability."""
        target = self._safe_file(execution_code, ".spec.json")
        sanitized = redact_secrets(spec_dict)
        with self._lock:
            _atomic_write_json(target, sanitized)
        return target

    def load_spec(self, execution_code: str) -> dict[str, Any] | None:
        try:
            target = self._safe_file(execution_code, ".spec.json")
        except Exception:
            return None
        if not target.exists():
            return None
        with self._lock:
            with target.open("r", encoding="utf-8") as fh:
                return json.load(fh)

    def append_log(self, execution_code: str, event_dict: dict[str, Any]) -> Path:
        target = self._safe_file(execution_code, ".logs.jsonl")
        sanitized = redact_secrets(event_dict)
        line = json.dumps(sanitized, default=str) + "\n"
        with self._lock:
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("a", encoding="utf-8") as fh:
                fh.write(line)
                fh.flush()
                os.fsync(fh.fileno())
        return target

    def load_logs(self, execution_code: str) -> list[dict[str, Any]]:
        try:
            target = self._safe_file(execution_code, ".logs.jsonl")
        except Exception:
            return []
        if not target.exists():
            return []
        events: list[dict[str, Any]] = []
        with self._lock:
            with target.open("r", encoding="utf-8") as fh:
                for line in fh:
                    stripped = line.strip()
                    if not stripped:
                        continue
                    try:
                        events.append(json.loads(stripped))
                    except Exception:
                        continue
        return events

    def recover_interrupted_states(self, worker_id: str) -> list[str]:
        """Mark any executions left in active states from a prior process crash as failed.

        This preserves full audit history and lets the durable queue / control plane retry safely.
        """
        recovered: list[str] = []
        active_statuses = {"running", "cancelling", "retrying"}
        for state in self.list_states():
            code = state.get("execution_code")
            status = state.get("status")
            if not code or status not in active_statuses:
                continue
            state["status"] = "failed"
            state["stage"] = "interrupted_by_restart"
            state["error_code"] = "WORKER_RESTART_INTERRUPTED"
            state["error_message"] = (
                f"Worker '{worker_id}' restarted while execution was in status '{status}'. "
                "Checkpoints preserved for safe retry."
            )
            state["updated_at"] = _utc_now_iso()
            self.save_state(str(code), state)
            self.append_log(
                str(code),
                {
                    "timestamp": _utc_now_iso(),
                    "execution_code": str(code),
                    "level": "WARNING",
                    "event_code": "WORKER_RESTART_RECOVERY",
                    "message": state["error_message"],
                    "metadata": {"previous_status": status, "worker_id": worker_id},
                },
            )
            recovered.append(str(code))
        return recovered
