from __future__ import annotations

from typing import Any, Iterator, Sequence


class SqlServerPyodbcConnector:
    """SQL Server connector backed by PyODBC with lazy driver loading and read-only intent."""

    def __init__(self, config: dict[str, Any]) -> None:
        self.host = str(config.get("host", ""))
        self.port = int(config.get("port", 1433) or 1433)
        self.database = str(config.get("database", ""))
        self.username = str(config.get("username", ""))
        self.password = str(config.get("password", ""))
        self.driver = str(config.get("odbc_driver", "ODBC Driver 18 for SQL Server"))
        self.encrypt = bool(config.get("ssl_enabled", True))
        self.timeout_seconds = int(config.get("timeout_seconds", 30) or 30)
        self.read_only = bool(config.get("read_only", True))
        self._conn: Any = None

    def _build_conn_str(self) -> str:
        encrypt_flag = "yes" if self.encrypt else "no"
        intent = "ReadOnly" if self.read_only else "ReadWrite"
        parts = [
            f"DRIVER={{{self.driver}}}",
            f"SERVER={self.host},{self.port}",
            f"Encrypt={encrypt_flag}",
            f"ApplicationIntent={intent}",
            f"Connection Timeout={self.timeout_seconds}",
        ]
        if self.database:
            parts.append(f"DATABASE={self.database}")
        if self.username:
            parts.append(f"UID={self.username}")
        if self.password:
            parts.append(f"PWD={self.password}")
        return ";".join(parts)

    def connect(self) -> None:
        try:
            import pyodbc  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError("pyodbc is not installed in this Python runtime.") from exc
        self._conn = pyodbc.connect(self._build_conn_str(), timeout=self.timeout_seconds)

    def disconnect(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None

    def test_connection(self) -> tuple[bool, str]:
        try:
            self.connect()
            cur = self._conn.cursor()
            cur.execute("SELECT 1")
            cur.fetchone()
            return True, f"SQL Server PyODBC handshake succeeded ({self.host}:{self.port})."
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
        cur = self._conn.cursor()
        cur.execute(query, list(params) if params else [])
        columns = [col[0] for col in cur.description] if cur.description else []
        while True:
            rows = cur.fetchmany(max(1, batch_size))
            if not rows:
                break
            yield [dict(zip(columns, row)) for row in rows]
