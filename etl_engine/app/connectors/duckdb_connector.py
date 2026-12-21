from __future__ import annotations

from typing import Any, Iterator, Sequence


class DuckDBConnector:
    """Embedded DuckDB connector supporting direct Parquet scans and configurable memory/threads."""

    def __init__(self, config: dict[str, Any]) -> None:
        self.database_path = str(config.get("database_path") or config.get("host") or ":memory:")
        self.read_only = bool(config.get("read_only", False))
        self.memory_limit = str(config.get("memory_limit", "2GB"))
        self.threads = int(config.get("threads", 4) or 4)
        self.temp_directory = str(config.get("temp_directory", "/tmp/duckdb"))
        self._conn: Any = None

    def connect(self) -> None:
        try:
            import duckdb  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError("duckdb is not installed in this Python runtime.") from exc
        self._conn = duckdb.connect(database=self.database_path, read_only=self.read_only)
        self._conn.execute(f"SET memory_limit = '{self.memory_limit.replace(chr(39), '')}'")
        self._conn.execute(f"SET threads = {max(1, min(self.threads, 64))}")
        if self.temp_directory:
            safe_tmp = self.temp_directory.replace("'", "")
            self._conn.execute(f"SET temp_directory = '{safe_tmp}'")

    def disconnect(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None

    def test_connection(self) -> tuple[bool, str]:
        try:
            self.connect()
            ver = self._conn.execute("SELECT version()").fetchone()
            return True, f"DuckDB ready (version {ver[0] if ver else 'unknown'}, path={self.database_path})."
        except Exception as exc:
            return False, str(exc)
        finally:
            self.disconnect()

    def stream_batches(
        self,
        query: str,
        batch_size: int = 50000,
        params: Sequence[Any] | None = None,
    ) -> Iterator[list[dict[str, Any]]]:
        if self._conn is None:
            self.connect()
        cur = self._conn.execute(query, list(params) if params else [])
        columns = [desc[0] for desc in cur.description] if cur.description else []
        while True:
            rows = cur.fetchmany(max(1, batch_size))
            if not rows:
                break
            yield [dict(zip(columns, row)) for row in rows]
