from __future__ import annotations

from typing import Any, Iterator, Sequence


class _BaseRelationalConnector:
    engine_name: str = "relational"
    default_port: int = 0
    required_package: str = ""

    def __init__(self, config: dict[str, Any]) -> None:
        self.host = str(config.get("host", ""))
        self.port = int(config.get("port", self.default_port) or self.default_port)
        self.database = str(config.get("database", ""))
        self.username = str(config.get("username", ""))
        self.password = str(config.get("password", ""))
        self.ssl_enabled = bool(config.get("ssl_enabled", True))
        self.timeout_seconds = int(config.get("timeout_seconds", 30) or 30)
        self._conn: Any = None

    def connect(self) -> None:
        raise RuntimeError(
            f"{self.engine_name} driver package ({self.required_package}) is not installed in this Python runtime."
        )

    def disconnect(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None

    def test_connection(self) -> tuple[bool, str]:
        try:
            self.connect()
            return True, f"{self.engine_name} connected ({self.host}:{self.port})."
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


class PostgreSQLConnector(_BaseRelationalConnector):
    engine_name = "PostgreSQL"
    default_port = 5432
    required_package = "adbc-driver-postgresql / psycopg"

    def connect(self) -> None:
        try:
            import psycopg  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError(
                "PostgreSQL driver (psycopg or adbc-driver-postgresql) is not installed in this Python runtime."
            ) from exc
        sslmode = "require" if self.ssl_enabled else "prefer"
        self._conn = psycopg.connect(
            host=self.host,
            port=self.port,
            dbname=self.database or "postgres",
            user=self.username,
            password=self.password,
            sslmode=sslmode,
            connect_timeout=self.timeout_seconds,
        )


class MySQLConnector(_BaseRelationalConnector):
    engine_name = "MySQL"
    default_port = 3306
    required_package = "pymysql"

    def connect(self) -> None:
        try:
            import pymysql  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError("pymysql is not installed in this Python runtime.") from exc
        self._conn = pymysql.connect(
            host=self.host,
            port=self.port,
            database=self.database or None,
            user=self.username,
            password=self.password,
            connect_timeout=self.timeout_seconds,
        )


class ClickHouseSourceConnector(_BaseRelationalConnector):
    engine_name = "ClickHouse"
    default_port = 8123
    required_package = "clickhouse-connect"

    def connect(self) -> None:
        try:
            import clickhouse_connect  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError("clickhouse-connect is not installed in this Python runtime.") from exc
        self._conn = clickhouse_connect.get_client(
            host=self.host,
            port=self.port,
            database=self.database or "default",
            username=self.username or "default",
            password=self.password,
            secure=self.ssl_enabled,
            connect_timeout=self.timeout_seconds,
        )
