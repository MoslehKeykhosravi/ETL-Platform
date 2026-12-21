from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any, Iterator, Sequence


class CsvConnector:
    """Zero-dependency streaming CSV source connector."""

    def __init__(self, config: dict[str, Any]) -> None:
        self.path = Path(str(config.get("path", "")))
        self.delimiter = str(config.get("delimiter", ",")) or ","
        self.encoding = str(config.get("encoding", "utf-8")) or "utf-8"

    def connect(self) -> None:
        if not self.path.exists():
            raise FileNotFoundError(f"CSV file not found: {self.path}")

    def disconnect(self) -> None:
        return None

    def test_connection(self) -> tuple[bool, str]:
        if self.path.exists() and self.path.is_file():
            return True, f"CSV readable ({self.path.name})."
        return False, f"CSV path does not exist: {self.path}"

    def stream_batches(
        self,
        query: str = "",
        batch_size: int = 50000,
        params: Sequence[Any] | None = None,
    ) -> Iterator[list[dict[str, Any]]]:
        self.connect()
        batch: list[dict[str, Any]] = []
        with self.path.open("r", encoding=self.encoding, newline="") as fh:
            reader = csv.DictReader(fh, delimiter=self.delimiter)
            for row in reader:
                batch.append(dict(row))
                if len(batch) >= max(1, batch_size):
                    yield batch
                    batch = []
        if batch:
            yield batch


class JsonConnector:
    """Zero-dependency JSON array / JSONL streaming source connector."""

    def __init__(self, config: dict[str, Any]) -> None:
        self.path = Path(str(config.get("path", "")))
        self.json_lines = bool(config.get("json_lines", True))

    def connect(self) -> None:
        if not self.path.exists():
            raise FileNotFoundError(f"JSON file not found: {self.path}")

    def disconnect(self) -> None:
        return None

    def test_connection(self) -> tuple[bool, str]:
        if self.path.exists() and self.path.is_file():
            return True, f"JSON readable ({self.path.name})."
        return False, f"JSON path does not exist: {self.path}"

    def stream_batches(
        self,
        query: str = "",
        batch_size: int = 50000,
        params: Sequence[Any] | None = None,
    ) -> Iterator[list[dict[str, Any]]]:
        self.connect()
        size = max(1, batch_size)
        if self.json_lines:
            batch: list[dict[str, Any]] = []
            with self.path.open("r", encoding="utf-8") as fh:
                for line in fh:
                    stripped = line.strip()
                    if not stripped:
                        continue
                    batch.append(json.loads(stripped))
                    if len(batch) >= size:
                        yield batch
                        batch = []
            if batch:
                yield batch
        else:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            rows = data if isinstance(data, list) else [data]
            for i in range(0, len(rows), size):
                yield rows[i : i + size]


class ParquetConnector:
    """Parquet connector using PyArrow with configurable compression and partition options."""

    def __init__(self, config: dict[str, Any]) -> None:
        self.path = str(config.get("path", ""))
        self.compression = str(config.get("compression", "zstd")).lower()
        self.partition_columns = list(config.get("partition_columns") or [])

    def connect(self) -> None:
        try:
            import pyarrow.parquet  # type: ignore[import-not-found]  # noqa: F401
        except ImportError as exc:
            raise RuntimeError("pyarrow is not installed in this Python runtime.") from exc

    def disconnect(self) -> None:
        return None

    def test_connection(self) -> tuple[bool, str]:
        p = Path(self.path)
        if p.exists():
            return True, f"Parquet path accessible ({self.path}, compression={self.compression})."
        return False, f"Parquet path not found: {self.path}"

    def stream_batches(
        self,
        query: str = "",
        batch_size: int = 50000,
        params: Sequence[Any] | None = None,
    ) -> Iterator[list[dict[str, Any]]]:
        self.connect()
        import pyarrow.parquet as pq  # type: ignore[import-not-found]

        pf = pq.ParquetFile(self.path)
        for rb in pf.iter_batches(batch_size=max(1, batch_size)):
            yield rb.to_pylist()


class ExcelConnector:
    """Excel workbook connector backed by openpyxl (lazy import)."""

    def __init__(self, config: dict[str, Any]) -> None:
        self.path = str(config.get("path", ""))
        self.sheet_name = config.get("sheet_name")

    def connect(self) -> None:
        try:
            import openpyxl  # type: ignore[import-not-found]  # noqa: F401
        except ImportError as exc:
            raise RuntimeError("openpyxl is not installed in this Python runtime.") from exc

    def disconnect(self) -> None:
        return None

    def test_connection(self) -> tuple[bool, str]:
        if Path(self.path).exists():
            return True, f"Excel workbook accessible ({Path(self.path).name})."
        return False, f"Excel workbook not found: {self.path}"

    def stream_batches(
        self,
        query: str = "",
        batch_size: int = 50000,
        params: Sequence[Any] | None = None,
    ) -> Iterator[list[dict[str, Any]]]:
        self.connect()
        import openpyxl  # type: ignore[import-not-found]

        wb = openpyxl.load_workbook(self.path, read_only=True, data_only=True)
        ws = wb[self.sheet_name] if self.sheet_name else wb.active
        rows_iter = ws.iter_rows(values_only=True)
        headers = [str(h) for h in next(rows_iter, ())]
        batch: list[dict[str, Any]] = []
        for values in rows_iter:
            batch.append(dict(zip(headers, values)))
            if len(batch) >= max(1, batch_size):
                yield batch
                batch = []
        if batch:
            yield batch
        wb.close()
