# Meridian DataOps — Python ETL Engine (`/etl_engine`)

Independent Data Plane worker service built with **FastAPI**, **ADBC**, **PyArrow**, **Polars**, **Parquet**, and **ClickHouse**.

## Architecture

- **Control Plane** (Node.js/Express + PostgreSQL): stores metadata, schedules, credentials references, and execution requests; dispatches jobs via REST to `/v1/executions`.
- **Data Plane** (this package): extracts batches from SQL Server over ADBC, stages immutable Parquet files + SHA-256 manifests, executes declarative metadata-driven transforms (quarantining rejected rows), loads ClickHouse atomically (`EXCHANGE TABLES` / `REPLACE PARTITION`), reconciles counts, and commits watermarks monotonically only after full reconciliation passes.

## Local Verification (stdlib unit tests)

```bash
python3 -m unittest discover -s etl_engine/tests -v
```

## Production Deployment

```bash
cd etl_engine
export ETL_WORKER_API_TOKEN="your-shared-secret"
export SOURCE_SQLSERVER_ADBC_URI="sqlserver://..."
docker compose up --build -d
```

Then configure `ETL_WORKER_API_URL` and `ETL_WORKER_API_TOKEN` on the Control Plane service.

## Required Environment Variables

| Variable | Purpose |
| --- | --- |
| `ETL_WORKER_ID` | Logical worker identity reported on status/logs |
| `ETL_WORKER_API_TOKEN` | Bearer token checked in constant time on `/v1/*` routes |
| `SOURCE_SQLSERVER_ADBC_URI` | Default SQL Server ADBC URI (override per job via `sourceConnectionUriEnv`) |
| `CLICKHOUSE_HOST`, `CLICKHOUSE_PORT`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_DATABASE`, `CLICKHOUSE_SECURE` | ClickHouse connection settings (override prefix via `destinationConnectionEnvPrefix`) |
| `PARQUET_STORAGE_ROOT` | Tenant-isolated Parquet landing/transformed/rejected storage root |
| `ETL_CHECKPOINT_DIR` | Atomic JSON checkpoint & lock directory |
| `PARQUET_COMPRESSION` | `zstd`, `snappy`, `gzip`, or `none` |
| `ETL_WATERMARK_OVERLAP_MINUTES` | Lookback window subtracted from incremental timestamps |

## Recovery & Safety Guarantees

- **Watermark Safety**: Watermarks never advance on failure, cancellation, empty runs, or failed reconciliation, and never regress backward. Watermark extraction alone does not detect source hard deletes; use CDC or periodic time-window/full reloads when hard deletes occur.
- **ClickHouse Atomicity**: `truncate_reload`/`replace` swap tables via `EXCHANGE TABLES`; `partition_replace`/`time_window_replace` use staging tables + `REPLACE PARTITION`. `upsert`/`merge`/`scd1` target `ReplacingMergeTree` engines (query with `FINAL` or `argMax()` for strict read-after-write deduplication).
- **Failure Preservation**: Temporary Parquet files are retained for failed/cancelled executions so operators can inspect manifests and quarantined rows or retry from checkpoints.
- **Security**: Strict SQL identifier allowlisting (`[...]` for SQL Server, `` `...` `` for ClickHouse), read-only `SELECT`/`WITH` guard on custom queries, parameterized values, path traversal confinement, and zero `eval`/`exec` in transform execution.
