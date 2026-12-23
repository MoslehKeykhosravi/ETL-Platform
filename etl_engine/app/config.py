from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class EngineSettings:
    """Environment-driven settings for the decoupled Python ETL worker."""

    worker_id: str
    parquet_storage_root: str
    checkpoint_dir: str
    parquet_compression: str
    parquet_max_file_mb: int
    default_batch_size: int
    min_batch_size: int
    max_batch_size: int
    memory_budget_mb: int
    max_retries: int
    retry_base_delay_ms: int
    retry_max_delay_ms: int
    watermark_overlap_minutes: int
    query_timeout_seconds: int
    control_plane_log_url: str | None
    worker_api_token: str | None
    env: str = "development"
    control_plane_url: str | None = None
    queue_consumer_enabled: bool = False
    queue_poll_interval_seconds: float = 2.0
    queue_lease_seconds: int = 300
    credential_envelope_key: str | None = None
    credential_envelope_previous_keys: tuple[str, ...] = ()

    @classmethod
    def from_env(cls) -> "EngineSettings":
        storage_root = os.getenv("PARQUET_STORAGE_ROOT", "/data").strip() or "/data"
        raw_enabled = os.getenv("ETL_QUEUE_CONSUMER_ENABLED", "").strip().lower()
        control_plane_url = (
            os.getenv("ETL_CONTROL_PLANE_URL") or os.getenv("APP_URL") or ""
        ).strip() or None
        return cls(
            worker_id=os.getenv("ETL_WORKER_ID", "python-worker-01").strip() or "python-worker-01",
            parquet_storage_root=storage_root,
            checkpoint_dir=os.getenv("ETL_CHECKPOINT_DIR", os.path.join(storage_root, "checkpoints")),
            parquet_compression=os.getenv("PARQUET_COMPRESSION", "zstd").lower(),
            parquet_max_file_mb=int(os.getenv("PARQUET_MAX_FILE_MB", "256")),
            default_batch_size=int(os.getenv("ETL_DEFAULT_BATCH_SIZE", "50000")),
            min_batch_size=int(os.getenv("ETL_MIN_BATCH_SIZE", "2000")),
            max_batch_size=int(os.getenv("ETL_MAX_BATCH_SIZE", "250000")),
            memory_budget_mb=int(os.getenv("ETL_MEMORY_BUDGET_MB", "1024")),
            max_retries=int(os.getenv("ETL_MAX_RETRIES", "3")),
            retry_base_delay_ms=int(os.getenv("ETL_RETRY_BASE_DELAY_MS", "500")),
            retry_max_delay_ms=int(os.getenv("ETL_RETRY_MAX_DELAY_MS", "30000")),
            watermark_overlap_minutes=int(os.getenv("ETL_WATERMARK_OVERLAP_MINUTES", "15")),
            query_timeout_seconds=int(os.getenv("ETL_QUERY_TIMEOUT_SECONDS", "300")),
            control_plane_log_url=os.getenv("CONTROL_PLANE_LOG_URL") or None,
            worker_api_token=(
                os.getenv("ETL_WORKER_TOKEN")
                or os.getenv("ETL_WORKER_API_TOKEN")
                or None
            ),
            env=(os.getenv("ETL_ENV", "development").strip().lower() or "development"),
            control_plane_url=control_plane_url,
            queue_consumer_enabled=raw_enabled in ("1", "true", "yes"),
            queue_poll_interval_seconds=float(os.getenv("ETL_QUEUE_POLL_INTERVAL_SECONDS", "2.0")),
            queue_lease_seconds=int(os.getenv("ETL_QUEUE_LEASE_SECONDS", "300")),
            credential_envelope_key=os.getenv("CREDENTIAL_ENVELOPE_KEY") or None,
            credential_envelope_previous_keys=tuple(
                part.strip()
                for part in (os.getenv("CREDENTIAL_ENVELOPE_PREVIOUS_KEYS") or "").split(",")
                if part.strip()
            ),
        )
