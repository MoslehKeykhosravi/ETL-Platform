# Meridian — Python ETL Engine (`/etl_engine`)

Independent Data Plane worker service built with **FastAPI**, **ADBC**, **PyArrow**, **Polars**, **Parquet**, and **ClickHouse**.

## Architecture

- **Control Plane** (Node.js/Express + PostgreSQL): stores metadata, schedules, credentials references, and execution requests; dispatches jobs via REST to `/v1/executions`.
- **Data Plane** (this package): extracts batches from SQL Server over ADBC, stages immutable Parquet files + SHA-256 manifests, executes declarative metadata-driven transforms (quarantining rejected rows), loads ClickHouse atomically (`EXCHANGE TABLES` / `REPLACE PARTITION`), reconciles counts, and commits watermarks monotonically only after full reconciliation passes.

## Local Runtime Setup

The Control Plane inspects `etl_engine/.venv` first, then `python` on Windows and `python3` elsewhere. Install the execution extras into that venv so workers can import the same drivers:

```bash
cd etl_engine
python -m venv .venv
# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -e ".[all-connectors]"
pip install dbc
dbc install mssql
```

SQL Server also needs a system ODBC driver (`ODBC Driver 18 for SQL Server` on Windows, `msodbcsql18` in the worker image). The MSSQL ADBC driver is installed with `dbc` because it is not published on PyPI.

Required extras:

| Connector / engine | Packages |
| --- | --- |
| SQL Server | `pyodbc`, `adbc-driver-manager`, MSSQL ADBC driver, Microsoft ODBC Driver 18 |
| PostgreSQL | `psycopg`, `adbc-driver-postgresql` |
| MySQL | `pymysql` |
| ClickHouse | `clickhouse-connect` |
| DuckDB / transforms | `duckdb==2.0.1`, `polars`, `pyarrow` |
| Excel | `openpyxl` |
| CSV / JSON / Parquet | stdlib + `pyarrow` / `polars` |

## Local Verification (stdlib unit tests)

```bash
python3 -m unittest discover -s etl_engine/tests -v
```

Driver and engine checks should run with the worker interpreter:

```bash
etl_engine/.venv/Scripts/python -m unittest etl_engine.tests.test_enterprise_modules -v
```

Start the local worker from the venv so execution uses the same drivers. On some Windows hosts, port `8080` is reserved by Hyper-V; bind another free port and point `ETL_WORKER_API_URL` at that address.

```bash
cd etl_engine
.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8090
```

## Production Deployment

```bash
cd etl_engine
export ETL_WORKER_API_TOKEN="your-shared-secret"
export SOURCE_SQLSERVER_ADBC_URI="sqlserver://..."
docker compose up --build -d
```

Then configure `ETL_WORKER_API_URL` and `ETL_WORKER_API_TOKEN` on the Control Plane service.

## Optional Airflow Orchestration

Meridian keeps pipeline execution on the Python Data Plane worker. Apache Airflow is an optional external scheduler for DAG sync, trigger, and pause/resume. It does not run a second ETL engine.

```bash
docker compose -f docker-compose.yml -f docker-compose.airflow.yml --profile airflow up -d
```

Then set `AIRFLOW_API_URL=http://127.0.0.1:8088` and Airflow basic-auth credentials on the Control Plane. The bridge DAG `meridian_runtime_bridge` only checks control-plane and worker health.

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
