from __future__ import annotations

from typing import Any, Iterator, Protocol, Sequence, runtime_checkable


@runtime_checkable
class BaseConnector(Protocol):
    """Core lifecycle and streaming contract for Data Plane connectors."""

    def connect(self) -> None: ...
    def disconnect(self) -> None: ...
    def test_connection(self) -> tuple[bool, str]: ...
    def stream_batches(
        self,
        query: str,
        batch_size: int,
        params: Sequence[Any] | None = None,
    ) -> Iterator[Any]: ...


@runtime_checkable
class MetadataCapability(Protocol):
    """Optional catalog introspection capability for relational sources."""

    def discover_databases(self) -> list[str]: ...
    def discover_schemas(self, database: str) -> list[str]: ...
    def discover_tables(self, database: str, schema: str) -> list[str]: ...
    def discover_columns(self, database: str, schema: str, table: str) -> list[dict[str, Any]]: ...
    def get_primary_keys(self, database: str, schema: str, table: str) -> list[str]: ...


@runtime_checkable
class RowCountCapability(Protocol):
    """Optional exact/estimated row count capability used for reconciliation and batch sizing."""

    def estimate_row_count(self, qualified_table: str) -> int: ...
    def count_query_rows(self, where_sql: str, qualified_table: str, params: Sequence[Any] | None = None) -> int: ...


@runtime_checkable
class WatermarkCapability(Protocol):
    """Optional watermark lookup capability for incremental extractions."""

    def get_max_watermark(
        self,
        qualified_table: str,
        watermark_column: str,
        where_sql: str = "",
        params: Sequence[Any] | None = None,
    ) -> Any | None: ...


@runtime_checkable
class WriteLoaderCapability(Protocol):
    """Destination analytical warehouse loading capability."""

    def connect(self) -> None: ...
    def disconnect(self) -> None: ...
    def test_connection(self) -> tuple[bool, str]: ...
    def ensure_destination_table(self, qualified_table: str, schema_spec: dict[str, str], order_by: list[str] | None = None) -> None: ...
    def load_batches(
        self,
        qualified_table: str,
        batches: Iterator[Any],
        *,
        strategy: str,
        execution_code: str,
        partition_column: str | None = None,
        window_start: str | None = None,
        window_end: str | None = None,
        key_columns: list[str] | None = None,
    ) -> dict[str, Any]: ...
