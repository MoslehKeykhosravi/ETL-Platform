from __future__ import annotations

import hashlib
import json
import os
import shutil
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..exceptions import DependencyUnavailableError, PermanentConfigurationError
from ..security import ensure_within_root, validate_path_segment

_SUPPORTED_COMPRESSIONS = frozenset({"zstd", "snappy", "gzip", "none", "uncompressed"})


@dataclass(frozen=True)
class ParquetFileEntry:
    relative_path: str
    layer: str  # "landing" | "transformed" | "rejected"
    row_count: int
    size_bytes: int
    sha256: str


@dataclass
class ExecutionManifest:
    execution_code: str
    tenant_id: int
    pipeline_id: int
    compression: str
    created_at: str
    total_rows: int = 0
    total_bytes: int = 0
    schema_signature: list[str] = field(default_factory=list)
    files: list[ParquetFileEntry] = field(default_factory=list)

    def add_file(self, entry: ParquetFileEntry) -> None:
        self.files.append(entry)
        self.total_rows += entry.row_count
        self.total_bytes += entry.size_bytes

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, payload: dict[str, Any]) -> "ExecutionManifest":
        files = [ParquetFileEntry(**item) for item in payload.get("files", [])]
        return cls(
            execution_code=str(payload["execution_code"]),
            tenant_id=int(payload["tenant_id"]),
            pipeline_id=int(payload["pipeline_id"]),
            compression=str(payload["compression"]),
            created_at=str(payload["created_at"]),
            total_rows=int(payload.get("total_rows", 0)),
            total_bytes=int(payload.get("total_bytes", 0)),
            schema_signature=[str(c) for c in payload.get("schema_signature", [])],
            files=files,
        )


def build_execution_paths(
    storage_root: str,
    tenant_id: int,
    pipeline_id: int,
    execution_code: str,
) -> dict[str, Path]:
    """Build strictly confined tenant/pipeline/execution Parquet directory hierarchy."""
    if tenant_id <= 0 or pipeline_id <= 0:
        raise PermanentConfigurationError("tenant_id and pipeline_id must be positive integers.")
    safe_exec = validate_path_segment(execution_code, "execution_code")
    root = Path(storage_root)
    base = (
        root
        / "tenants"
        / str(int(tenant_id))
        / "pipelines"
        / str(int(pipeline_id))
        / "executions"
        / safe_exec
    )
    ensure_within_root(root, base)
    return {
        "base": base,
        "landing": base / "landing",
        "transformed": base / "transformed",
        "rejected": base / "rejected",
        "manifests": base / "manifests",
    }


def ensure_execution_dirs(paths: dict[str, Path]) -> None:
    for key in ("landing", "transformed", "rejected", "manifests"):
        paths[key].mkdir(parents=True, exist_ok=True)


def should_roll_file(current_bytes: int, incoming_bytes: int, max_file_mb: int) -> bool:
    """Return True when appending incoming_bytes would exceed the rolling Parquet file limit."""
    if max_file_mb <= 0:
        return False
    limit = max_file_mb * 1024 * 1024
    return current_bytes > 0 and (current_bytes + incoming_bytes) > limit


def compute_file_sha256(file_path: Path) -> str:
    digest = hashlib.sha256()
    with file_path.open("rb") as fh:
        while True:
            chunk = fh.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def write_manifest(manifest_path: Path, manifest: ExecutionManifest) -> Path:
    """Atomically write execution Parquet manifest using temp file + os.replace."""
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = manifest_path.with_suffix(".json.tmp")
    with tmp_path.open("w", encoding="utf-8") as fh:
        json.dump(manifest.to_dict(), fh, indent=2, sort_keys=True)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp_path, manifest_path)
    return manifest_path


def read_manifest(manifest_path: Path) -> ExecutionManifest | None:
    if not manifest_path.exists():
        return None
    with manifest_path.open("r", encoding="utf-8") as fh:
        payload = json.load(fh)
    return ExecutionManifest.from_dict(payload)


def cleanup_execution_storage(
    storage_root: str,
    tenant_id: int,
    pipeline_id: int,
    execution_code: str,
    *,
    execution_status: str,
    keep_manifest: bool = True,
) -> bool:
    """Clean up temporary Parquet files after success while preserving failed runs for forensics/recovery."""
    if execution_status.lower() != "succeeded":
        return False
    paths = build_execution_paths(storage_root, tenant_id, pipeline_id, execution_code)
    base = paths["base"]
    if not base.exists():
        return False
    ensure_within_root(Path(storage_root), base)
    if keep_manifest:
        for layer in ("landing", "transformed", "dag"):
            target = paths[layer] if layer in paths else paths["base"] / layer
            if target.exists():
                shutil.rmtree(target)
        # Retain rejected/ if quarantine rows exist so auditors can inspect them.
        rejected = paths["rejected"]
        if rejected.exists() and not any(rejected.iterdir()):
            shutil.rmtree(rejected)
    else:
        shutil.rmtree(base)
    return True


class ParquetBatchWriter:
    """Rolling Parquet writer supporting PyArrow native batches with JSONL-compatible test fallback."""

    def __init__(
        self,
        *,
        storage_root: str,
        tenant_id: int,
        pipeline_id: int,
        execution_code: str,
        compression: str = "zstd",
        max_file_mb: int = 256,
        require_pyarrow: bool = False,
    ) -> None:
        comp = compression.lower()
        if comp not in _SUPPORTED_COMPRESSIONS:
            raise PermanentConfigurationError(f"Unsupported Parquet compression codec '{compression}'.")
        self._storage_root = storage_root
        self._compression = comp
        self._max_file_mb = max_file_mb
        self._require_pyarrow = require_pyarrow
        self.paths = build_execution_paths(storage_root, tenant_id, pipeline_id, execution_code)
        ensure_execution_dirs(self.paths)
        self._part_counters: dict[str, int] = {"landing": 0, "transformed": 0, "rejected": 0}
        self._layer_bytes: dict[str, int] = {"landing": 0, "transformed": 0, "rejected": 0}
        self.manifest = ExecutionManifest(
            execution_code=execution_code,
            tenant_id=tenant_id,
            pipeline_id=pipeline_id,
            compression=comp,
            created_at=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        )

    def _resolve_layer_dir(self, layer: str) -> Path:
        if layer in ("landing", "transformed", "rejected"):
            target = self.paths[layer]
        elif layer.startswith("dag_"):
            safe_sub = validate_path_segment(layer, "layer")
            target = self.paths["base"] / "dag" / safe_sub
        else:
            raise PermanentConfigurationError(f"Invalid storage layer '{layer}'.")
        ensure_within_root(Path(self._storage_root), target)
        target.mkdir(parents=True, exist_ok=True)
        self._part_counters.setdefault(layer, 0)
        self._layer_bytes.setdefault(layer, 0)
        return target

    def _next_part_path(self, layer: str, ext: str) -> Path:
        layer_dir = self._resolve_layer_dir(layer)
        self._part_counters[layer] += 1
        idx = self._part_counters[layer]
        target = layer_dir / f"part-{idx:05d}.{ext}"
        ensure_within_root(Path(self._storage_root), target)
        return target

    def write_batch(self, layer: str, batch: Any) -> ParquetFileEntry | None:
        self._resolve_layer_dir(layer)
        if batch is None:
            return None

        row_count = int(batch.num_rows) if hasattr(batch, "num_rows") else len(batch)
        if row_count == 0:
            return None

        if not self.manifest.schema_signature:
            if hasattr(batch, "column_names"):
                self.manifest.schema_signature = [str(c) for c in batch.column_names]
            elif isinstance(batch, list) and batch and isinstance(batch[0], dict):
                self.manifest.schema_signature = [str(k) for k in batch[0].keys()]

        tmp_path: Path | None = None
        try:
            import pyarrow as pa  # type: ignore[import-not-found]
            import pyarrow.parquet as pq  # type: ignore[import-not-found]

            table = pa.Table.from_pylist(batch) if isinstance(batch, list) else (
                pa.Table.from_batches([batch]) if isinstance(batch, pa.RecordBatch) else batch
            )
            file_path = self._next_part_path(layer, "parquet")
            tmp_path = file_path.with_suffix(file_path.suffix + ".tmp")
            pq.write_table(table, str(tmp_path), compression=None if self._compression == "none" else self._compression)
            os.replace(tmp_path, file_path)
            tmp_path = None
        except ImportError as exc:
            if self._require_pyarrow:
                raise DependencyUnavailableError(
                    "PyArrow is required to write Parquet files in production mode."
                ) from exc
            # Lightweight local-test serialization when running outside Docker image.
            file_path = self._next_part_path(layer, "ndjson")
            tmp_path = file_path.with_suffix(file_path.suffix + ".tmp")
            rows = batch.to_pylist() if hasattr(batch, "to_pylist") else batch
            with tmp_path.open("w", encoding="utf-8") as fh:
                for row in rows:
                    fh.write(json.dumps(row, default=str) + "\n")
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(tmp_path, file_path)
            tmp_path = None
        finally:
            if tmp_path is not None and tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass

        size_bytes = file_path.stat().st_size
        self._layer_bytes[layer] += size_bytes
        sha = compute_file_sha256(file_path)
        entry = ParquetFileEntry(
            relative_path=str(file_path.relative_to(self.paths["base"])),
            layer=layer,
            row_count=row_count,
            size_bytes=size_bytes,
            sha256=sha,
        )
        self.manifest.add_file(entry)
        return entry

    def cleanup_temp_files(self) -> int:
        """Remove orphaned `.tmp` staging files left behind by interrupted writes."""
        removed = 0
        base = self.paths["base"]
        if not base.exists():
            return 0
        for tmp in base.rglob("*.tmp"):
            if tmp.is_file():
                ensure_within_root(Path(self._storage_root), tmp)
                tmp.unlink()
                removed += 1
        return removed

    def finalize_manifest(self) -> Path:
        manifest_file = self.paths["manifests"] / "manifest.json"
        return write_manifest(manifest_file, self.manifest)

    def iter_layer_batches(self, layer: str, *, as_dicts: bool = False):
        """Stream previously staged batches one file at a time to avoid unbounded RAM growth."""
        self._resolve_layer_dir(layer)
        for entry in self.manifest.files:
            if entry.layer != layer:
                continue
            file_path = self.paths["base"] / entry.relative_path
            ensure_within_root(Path(self._storage_root), file_path)
            if file_path.suffix == ".parquet":
                import pyarrow.parquet as pq  # type: ignore[import-not-found]

                parquet_file = pq.ParquetFile(str(file_path))
                for record_batch in parquet_file.iter_batches():
                    yield record_batch.to_pylist() if as_dicts else record_batch
            else:
                rows: list[dict[str, Any]] = []
                with file_path.open("r", encoding="utf-8") as fh:
                    for line in fh:
                        stripped = line.strip()
                        if stripped:
                            rows.append(json.loads(stripped))
                if rows:
                    yield rows

