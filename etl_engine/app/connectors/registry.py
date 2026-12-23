from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

from app.connectors.base import BaseConnector


@dataclass(frozen=True)
class ConnectorSpec:
    connector_type: str
    display_name: str
    drivers: tuple[str, ...]
    supports_incremental: bool
    supports_parallel: bool
    supports_destination: bool
    required_packages: tuple[str, ...]


CONNECTOR_SPECS: dict[str, ConnectorSpec] = {
    "sqlserver": ConnectorSpec(
        connector_type="sqlserver",
        display_name="SQL Server",
        drivers=("adbc", "pyodbc"),
        supports_incremental=True,
        supports_parallel=True,
        supports_destination=True,
        required_packages=("adbc-driver-manager", "pyodbc"),
    ),
    "postgresql": ConnectorSpec(
        connector_type="postgresql",
        display_name="PostgreSQL",
        drivers=("adbc", "psycopg"),
        supports_incremental=True,
        supports_parallel=True,
        supports_destination=True,
        required_packages=("psycopg",),
    ),
    "mysql": ConnectorSpec(
        connector_type="mysql",
        display_name="MySQL / MariaDB",
        drivers=("pymysql", "mysqlclient"),
        supports_incremental=True,
        supports_parallel=False,
        supports_destination=True,
        required_packages=("pymysql",),
    ),
    "clickhouse": ConnectorSpec(
        connector_type="clickhouse",
        display_name="ClickHouse",
        drivers=("clickhouse-connect", "http"),
        supports_incremental=True,
        supports_parallel=True,
        supports_destination=True,
        required_packages=("clickhouse-connect",),
    ),
    "duckdb": ConnectorSpec(
        connector_type="duckdb",
        display_name="DuckDB",
        drivers=("duckdb",),
        supports_incremental=True,
        supports_parallel=True,
        supports_destination=True,
        required_packages=("duckdb",),
    ),
    "parquet": ConnectorSpec(
        connector_type="parquet",
        display_name="Parquet Files",
        drivers=("pyarrow", "duckdb", "polars"),
        supports_incremental=False,
        supports_parallel=True,
        supports_destination=True,
        required_packages=("pyarrow",),
    ),
    "csv": ConnectorSpec(
        connector_type="csv",
        display_name="CSV Files",
        drivers=("stdlib", "polars", "pyarrow"),
        supports_incremental=False,
        supports_parallel=False,
        supports_destination=True,
        required_packages=(),
    ),
    "json": ConnectorSpec(
        connector_type="json",
        display_name="JSON / JSONL Files",
        drivers=("stdlib", "polars"),
        supports_incremental=False,
        supports_parallel=False,
        supports_destination=False,
        required_packages=(),
    ),
    "excel": ConnectorSpec(
        connector_type="excel",
        display_name="Excel Workbooks",
        drivers=("openpyxl", "polars"),
        supports_incremental=False,
        supports_parallel=False,
        supports_destination=False,
        required_packages=("openpyxl",),
    ),
}


class ConnectorRegistry:
    """Central registry mapping connection types to modular connector factories."""

    def __init__(self) -> None:
        self._factories: dict[str, Callable[[dict[str, Any]], BaseConnector]] = {}

    def register(self, connector_type: str, factory: Callable[[dict[str, Any]], BaseConnector]) -> None:
        key = connector_type.strip().lower()
        self._factories[key] = factory

    def list_types(self) -> list[str]:
        return sorted(set(CONNECTOR_SPECS.keys()) | set(self._factories.keys()))

    def get_spec(self, connector_type: str) -> ConnectorSpec | None:
        return CONNECTOR_SPECS.get(connector_type.strip().lower())

    def create(self, connector_type: str, config: dict[str, Any]) -> BaseConnector:
        key = connector_type.strip().lower()
        factory = self._factories.get(key)
        if factory is None:
            raise ValueError(f"Unsupported connector type: {connector_type}")
        return factory(config)


def build_default_registry() -> ConnectorRegistry:
    from app.connectors.duckdb_connector import DuckDBConnector
    from app.connectors.file_connectors import CsvConnector, ExcelConnector, JsonConnector, ParquetConnector
    from app.connectors.relational import ClickHouseSourceConnector, MySQLConnector, PostgreSQLConnector
    from app.connectors.sqlserver_pyodbc import SqlServerPyodbcConnector

    reg = ConnectorRegistry()
    reg.register("sqlserver", lambda cfg: SqlServerPyodbcConnector(cfg))
    reg.register("postgresql", lambda cfg: PostgreSQLConnector(cfg))
    reg.register("mysql", lambda cfg: MySQLConnector(cfg))
    reg.register("clickhouse", lambda cfg: ClickHouseSourceConnector(cfg))
    reg.register("duckdb", lambda cfg: DuckDBConnector(cfg))
    reg.register("parquet", lambda cfg: ParquetConnector(cfg))
    reg.register("csv", lambda cfg: CsvConnector(cfg))
    reg.register("json", lambda cfg: JsonConnector(cfg))
    reg.register("excel", lambda cfg: ExcelConnector(cfg))
    return reg
