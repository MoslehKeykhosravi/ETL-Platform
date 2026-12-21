# Execution Engine & Python Data Plane Audit

This audit traces the **actual code path** from browser click through API handler, database record, dispatcher, Python worker, source read, transformation, data quality, destination write, and observability log.

---

## 1. End-to-End Lifecycle Trace (As Implemented Today)

### Path A — Active Express Control Plane (`src/` → `etl_engine/`)
1. **UI**: User clicks Run on a pipeline in Designer (`PipelineDesignerPage.tsx`) or Pipelines (`PipelinesPage.tsx`).
2. **API**: Express handler (`v1-router.ts` / `enterprise-router.ts`) inserts a `pipeline_executions` row with status `queued`.
3. **Dispatcher**: Calls `src/server/infrastructure/worker-client.ts`.
   - If `ETL_WORKER_API_URL` is unset (`worker-client.ts:50-57`), returns an honest notice that the worker is unconfigured and leaves the row as `queued` without simulating execution.
   - If `ETL_WORKER_API_URL` is set, sends a `POST /v1/executions` request with a **flat legacy payload** (`WorkerExecutionSubmitPayload`): **it omits `nodes`, `edges`, `executionPlan`, connection references, transforms, `watermarkBefore`, `watermarkColumn`, `primaryKeyColumn`, `partitionColumn`, and `overlapMinutes`.**
4. **Python Worker (`etl_engine/app/main.py`)**:
   - Exposes **8 HTTP routes** (`GET /health`, `POST /v1/executions`, plus 6 execution status/log/cancel/retry endpoints between lines 174–255).
   - Verifies bearer token via `_verify_worker_token` (`main.py:159`).
   - Schedules `ExecutionEngine.execute()` inside **FastAPI `BackgroundTasks`** (in-process, non-durable — **no Redis/queue consumer**).
5. **Source Extraction (`etl_engine/app/execution/engine.py`)**:
   - Only instantiates `SqlServerAdbcConnector` + `ClickHouseLoader`.
   - Credentials are resolved **strictly from environment variable names** (`sourceConnectionUriEnv`, `destinationConnectionEnvPrefix`) — no encrypted-credential bridge from PostgreSQL `secret_references`.
6. **Transformation & Data Quality**:
   - Accumulates **every transformed batch in memory** inside `transformed_batches: list[Any] = []` (`engine.py:317,375`) before loading (`iter(transformed_batches)` at line 414).
   - Does **not** stream batches directly into the destination with backpressure.
7. **State, Cancellation & Logs**:
   - Stored solely in process-local Python dicts (`_states`, `_specs`, `_logs`, `_cancel_flags` at `engine.py:134-137`).
   - **All state, logs, and retry specs are lost when the worker container restarts.**
   - No callback writes updated execution status, `node_executions`, `extraction_checkpoints`, `data_quality_results`, or `execution_logs` back to PostgreSQL.

### Path B — Parallel Next.js Control Plane (`apps/web/`)
1. **UI / API**: `POST /api/v1/pipelines/:id/execute` invokes `apps/web/src/server/modules/executions/repository.ts`.
2. **Dispatcher**: **Completely missing.**
   - Lines `84` and `185` only check `Boolean(process.env['ETL_WORKER_URL']?.trim())`.
   - Sets `currentStage: workerConfigured ? 'awaiting_dispatch' : 'waiting_for_worker'` (lines `96` and `197`).
   - `grep -rn "v1/executions" apps/web/src/server/` returns **`NONE FOUND`**. Zero HTTP requests ever leave `apps/web` to the Python worker.

---

## 2. Wired vs Unwired Python Modules (`etl_engine/app/`)

The Python directory contains substantial, unit-tested library code (`51/51` `unittest` checks pass), **but almost none of the Phase 2–11 modules are wired into `etl_engine/app/main.py`**:

| Module | Unit Tested | Wired into `main.py` HTTP API? | Status / Blocker |
| :--- | :--- | :--- | :--- |
| `execution/engine.py` | Yes | **Yes** | Linear only; in-memory state (`_states`/`_specs`/`_logs`/`_cancel_flags`); buffers all batches in memory |
| `connectors/sqlserver_adbc.py` | Yes | **Yes** | Requires `adbc-driver-manager` & env URI |
| `connectors/clickhouse.py` | Yes | **Yes** | Requires `clickhouse-connect` & env credentials |
| `execution/planner.py` | Yes | No | *Not inspected verbatim; absent from `main.py` wiring* |
| `execution/dag_executor.py` | Yes | No | *Not inspected verbatim; absent from `main.py` wiring* |
| `execution/checkpoints.py` | Yes | No | Not persisted back to Postgres `extraction_checkpoints` |
| `execution/heartbeat.py` | Yes | No | Not registered to push heartbeats to control plane |
| `connectors/duckdb_connector.py` | Yes | No | `duckdb` also missing from `pyproject.toml` |
| `connectors/sqlserver_pyodbc.py` | Yes | No | `pyodbc` also missing from `pyproject.toml` |
| `connectors/relational.py` | Yes | No | PG/MySQL/ClickHouse source connectors unwired |
| `connectors/file_connectors.py` | Yes | No | CSV/JSON/Parquet readers unwired |
| `transformation/duckdb_runner.py` | Yes | No | `duckdb` missing from `pyproject.toml` |
| `transformation/polars_runner.py` | Yes | Partial (via linear engine) | Not exposed for arbitrary DAG transform nodes |
| `loading/writer.py` | Yes | No | Multi-target writer unwired |
| `storage/parquet_store.py` | Yes | No | *Not inspected verbatim; absent from `main.py` wiring* |
| `quality/contracts.py` | Yes | No | Pre-execution contract validation unwired in HTTP API |
| `quality/quarantine.py` | Yes | No | *Not inspected verbatim; no HTTP reprocessing route* |
| `schema/evolution.py` | Yes | No | No HTTP schema diff / compatibility endpoint |
| `cdc/log_reader.py` | Yes | No | Live SQL Server/PG log streaming raises `RuntimeError` (`lines 178,182,283,287`) |
| `plugins/sdk.py` & `examples.py` | Yes | No | No dynamic worker plugin loader endpoint |
| `runtime/registry.py` | Yes | No | Express `runtime-inspector.ts` inspects web container Python instead |
| `sandbox/code_runner.py` | Yes | No | No preview/transform execution endpoint |
| `benchmarks/runner.py` | Yes | No | No benchmark HTTP endpoint |
| `observability_anomaly.py` | Yes | No | No anomaly evaluation callback |

---

## 3. Non-Functional / State-Only Workflows Identified

1. **Quarantine Reprocessing (`src/server/repositories/enterprise-repo.ts`)**:
   - Validates corrected JSON payload, inserts a `'succeeded'` record into `record_reprocessing_history`, and updates `quarantined_records.status = 'resolved'`.
   - **Never calls the Python worker and never writes corrected rows to any destination database.**
2. **CDC Polling (`etl_engine/app/cdc/log_reader.py`, `v1-router.ts`)**:
   - Offset storage, LSN comparison, and `wal2json` parsing work in unit tests, **but live log readers raise `RuntimeError`**, and `POST /cdc/streams/:id/poll` never dispatches to the worker.
3. **Runtime Upgrades (`enterprise-router.ts`, `runtime-inspector.ts`)**:
   - Queries the **web container's** local `python3` instead of the remote ETL worker's Python environment.
   - `approve` and `rollback` write PostgreSQL audit/history records only — they do not install or pin packages in an isolated virtual environment.
4. **Git Push Sync (`v1-router.ts`)**:
   - Generates downloadable JSON/YAML manifests only; never invokes GitHub/GitLab APIs.

---

## 4. Packaging & Runtime Environment Gaps

From `etl_engine/pyproject.toml`:
- Declared dependencies: `fastapi`, `uvicorn[standard]`, `pydantic`, `pydantic-settings`, `polars`, `pyarrow`, `adbc-driver-manager`, `clickhouse-connect`, `httpx`.
- **Missing optional dependency groups** for implemented connectors/runners: `duckdb`, `pyodbc`, `pandas`, `psycopg`, `pymysql`.
- In this container, only stdlib Python 3.11 is installed, so all third-party drivers report `not_installed`.

---

## 5. Recommended Versioned Worker Execution Contract

To unify control plane execution, replace the flat legacy payload in `worker-client.ts` with a **versioned DAG Execution Contract (`schemaVersion: "2.0"`)**:

1. **Control Plane → Worker (`POST /v2/executions`)**:
   - `executionId`, `executionCode`, `tenantId`, `pipelineId`, `pipelineVersionNumber` (immutable snapshot ref)
   - `executionPlan`: topologically sorted DAG nodes + edges + component types + versions + node configs
   - `connections`: connection metadata + **short-lived envelope-encrypted secret token** (or scoped vault reference resolvable by worker; never raw env-only naming as the sole mechanism)
   - `contracts`: source/destination data contract IDs & snapshots
   - `checkpoints`: last committed watermark / composite cursor / keyset cursor per source node
   - `limits`: tenant resource quota (`maxWorkers`, `memoryLimitMb`, `queryTimeoutSeconds`, `maxBatchRows`)
2. **Worker → Control Plane Callbacks (authenticated via HMAC/bearer + idempotency key)**:
   - `POST /internal/v1/executions/:id/events`: status transitions (`running`, `partially_succeeded`, `succeeded`, `failed`, `cancelled`)
   - `POST /internal/v1/executions/:id/nodes/:nodeId`: per-node status, rows read/written/quarantined, latency
   - `POST /internal/v1/executions/:id/checkpoints`: atomic watermark commit **only after destination commit succeeds**
   - `POST /internal/v1/executions/:id/quarantine`: rejected row batches with immutable `original_payload`
   - `POST /internal/v1/executions/:id/logs`: structured logs with `traceId`, `nodeId`, `pipelineVersion`
3. **Streaming Backpressure**:
   - Replace `transformed_batches: list[Any]` with a bounded generator/queue pipeline (`max_in_flight_batches`) streaming directly from source → transform/DQ → destination writer.
4. **Durable Queue**:
   - Back queued runs with a PostgreSQL `FOR UPDATE SKIP LOCKED` job table (minimal operational footprint) or Redis consumer group so worker restarts recover cleanly without losing execution state.
