from __future__ import annotations

import json
import os
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..exceptions import ExecutionLockError
from ..security import ensure_within_root, validate_path_segment

STAGE_ORDER = (
    "validated",
    "extracted",
    "transformed",
    "loaded",
    "reconciled",
    "watermark_committed",
)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


@dataclass
class ExecutionCheckpoint:
    execution_code: str
    tenant_id: int
    pipeline_id: int
    completed_stages: list[str] = field(default_factory=list)
    last_completed_batch: int = 0
    rows_extracted: int = 0
    rows_transformed: int = 0
    rows_loaded: int = 0
    rows_rejected: int = 0
    watermark_before: str | None = None
    watermark_candidate: str | None = None
    watermark_committed: bool = False
    manifest_path: str | None = None
    updated_at: str = field(default_factory=_utc_now_iso)

    def mark_stage(self, stage: str) -> None:
        if stage not in self.completed_stages:
            self.completed_stages.append(stage)
        self.updated_at = _utc_now_iso()

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ExecutionCheckpoint":
        return cls(
            execution_code=str(data["execution_code"]),
            tenant_id=int(data["tenant_id"]),
            pipeline_id=int(data["pipeline_id"]),
            completed_stages=[str(s) for s in data.get("completed_stages", [])],
            last_completed_batch=int(data.get("last_completed_batch", 0)),
            rows_extracted=int(data.get("rows_extracted", 0)),
            rows_transformed=int(data.get("rows_transformed", 0)),
            rows_loaded=int(data.get("rows_loaded", 0)),
            rows_rejected=int(data.get("rows_rejected", 0)),
            watermark_before=data.get("watermark_before"),
            watermark_candidate=data.get("watermark_candidate"),
            watermark_committed=bool(data.get("watermark_committed", False)),
            manifest_path=data.get("manifest_path"),
            updated_at=str(data.get("updated_at") or _utc_now_iso()),
        )


def determine_resume_stage(checkpoint: ExecutionCheckpoint | None) -> str:
    """Return the next incomplete lifecycle stage so retries resume safely without double work."""
    if checkpoint is None:
        return "validated"
    done = set(checkpoint.completed_stages)
    for stage in STAGE_ORDER:
        if stage not in done:
            return stage
    return "completed"


class CheckpointStore:
    """Atomic filesystem checkpoint store confined within checkpoint_dir."""

    def __init__(self, checkpoint_dir: str) -> None:
        self._root = Path(checkpoint_dir)
        self._root.mkdir(parents=True, exist_ok=True)

    def _path_for(self, tenant_id: int, pipeline_id: int, execution_code: str) -> Path:
        safe_exec = validate_path_segment(execution_code, "execution_code")
        target = self._root / f"tenant_{int(tenant_id)}" / f"pipeline_{int(pipeline_id)}" / f"{safe_exec}.json"
        return ensure_within_root(self._root, target)

    def save(self, checkpoint: ExecutionCheckpoint) -> Path:
        checkpoint.updated_at = _utc_now_iso()
        target = self._path_for(checkpoint.tenant_id, checkpoint.pipeline_id, checkpoint.execution_code)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".json.tmp")
        with tmp.open("w", encoding="utf-8") as fh:
            json.dump(checkpoint.to_dict(), fh, indent=2, sort_keys=True)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, target)
        return target

    def load(self, tenant_id: int, pipeline_id: int, execution_code: str) -> ExecutionCheckpoint | None:
        target = self._path_for(tenant_id, pipeline_id, execution_code)
        if not target.exists():
            return None
        with target.open("r", encoding="utf-8") as fh:
            return ExecutionCheckpoint.from_dict(json.load(fh))

    def delete(self, tenant_id: int, pipeline_id: int, execution_code: str) -> bool:
        target = self._path_for(tenant_id, pipeline_id, execution_code)
        if target.exists():
            target.unlink()
            return True
        return False


class ExecutionLock:
    """Exclusive per-execution lock file preventing duplicate concurrent runs with stale-lock recovery."""

    def __init__(
        self,
        checkpoint_dir: str,
        tenant_id: int,
        pipeline_id: int,
        execution_code: str,
        *,
        worker_id: str,
        stale_after_seconds: int = 1800,
    ) -> None:
        root = Path(checkpoint_dir) / "locks"
        root.mkdir(parents=True, exist_ok=True)
        safe_exec = validate_path_segment(execution_code, "execution_code")
        self._lock_path = ensure_within_root(
            root,
            root / f"t{int(tenant_id)}_p{int(pipeline_id)}_{safe_exec}.lock",
        )
        self._worker_id = worker_id
        self._stale_after_seconds = stale_after_seconds
        self._held = False

    def _is_stale(self) -> bool:
        try:
            with self._lock_path.open("r", encoding="utf-8") as fh:
                meta = json.load(fh)
            acquired_epoch = float(meta.get("acquired_epoch", 0))
            return (time.time() - acquired_epoch) > self._stale_after_seconds
        except Exception:
            # Corrupt or unreadable lock file older than 5 seconds can be reclaimed.
            try:
                return (time.time() - self._lock_path.stat().st_mtime) > 5
            except OSError:
                return True

    def acquire(self) -> None:
        payload = json.dumps(
            {
                "worker_id": self._worker_id,
                "pid": os.getpid(),
                "acquired_at": _utc_now_iso(),
                "acquired_epoch": time.time(),
            }
        )
        for attempt in range(2):
            try:
                fd = os.open(str(self._lock_path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    fh.write(payload)
                    fh.flush()
                    os.fsync(fh.fileno())
                self._held = True
                return
            except FileExistsError:
                if attempt == 0 and self._is_stale():
                    try:
                        self._lock_path.unlink()
                        continue
                    except OSError:
                        pass
                raise ExecutionLockError(
                    f"Execution lock '{self._lock_path.name}' is already held by another active worker."
                )

    def release(self) -> None:
        if not self._held:
            return
        try:
            if self._lock_path.exists():
                self._lock_path.unlink()
        finally:
            self._held = False

    def __enter__(self) -> "ExecutionLock":
        self.acquire()
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.release()
