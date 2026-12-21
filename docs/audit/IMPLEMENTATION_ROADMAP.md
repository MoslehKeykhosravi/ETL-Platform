# Phased Implementation & Remediation Roadmap

This roadmap turns the audit findings into **independently testable, incrementally deployable phases** without discarding working code or forcing an unnecessary rewrite.

---

## 1. Strategic Classification: Preserve / Fix / Implement / Keep Optional / Defer

| Category | Items |
| :--- | :--- |
| **Preserve** | Existing PostgreSQL + Drizzle ORM schema (`34` tables, migrations `0000`–`0002`), Firebase Auth token verification, `@xyflow/react` Visual Pipeline Designer, `COMPONENT_REGISTRY`, `dag-engine.ts`, `quarantine-logic.ts`, `schedule-logic.ts`, Airflow REST clients, and all **105 passing unit tests** (`31` + `23` + `51`). |
| **Fix (Security & Integrity)** | Hardcoded admin email (`platform-repo.ts:79`), first-user auto-admin (`platform-repo.ts:78`, `apps/web/.../users/repository.ts:33`), zero `tenantUsers` enforcement in `src/server/`, missing RBAC on Express GET routes, `secretRefKey` leakage, ephemeral `SECRET_ENCRYPTION_KEY` fallback in Express, orphaned `secret_references`, global `platform_settings` blobs, incomplete `pipeline_versions` snapshots, env var drift, CI missing 2 test files, unused `@google/genai`, IPv6/DNS-rebinding SSRF gaps. |
| **Implement (Core Execution)** | Single canonical control plane decision (ADR), real worker HTTP dispatch with versioned DAG v2 payload (`nodes`, `edges`, `executionPlan`, credentials bridge, checkpoints), FastAPI wiring for `planner.py` / `dag_executor.py` / connectors / DuckDB / Parquet / contracts / quarantine, streaming batch backpressure, durable queue (`FOR UPDATE SKIP LOCKED` or Redis), worker→Postgres callbacks, real destination-write quarantine reprocessing, real DB auth connection tests (`SELECT 1`). |
| **Keep Optional** | `duckdb`, `pyodbc`, `psycopg`, `pymysql`, `pandas` as Python optional dependency extras (`etl_engine/pyproject.toml`), Apache Airflow integration (optional scheduler alongside DB schedules), external PyPI metadata inspection. |
| **Defer (Post-GA)** | Live SQL Server/PostgreSQL CDC log streaming (`cdc/log_reader.py`), remote GitHub/GitLab API push/PR automation, isolated remote Python package auto-install/rollback orchestration, distributed multi-worker benchmarking runner, automated ML anomaly detection (`observability_anomaly.py`). |

---

## 2. Architecture Decision & Status (ADR-001 — Option B Selected)

- **Selected Decision**: **Option B** — Keep **`apps/web/` (Next.js 15 App Router)** as the single canonical control plane sharing `src/db/schema.ts` (**40 canonical tables**, migrations `0000`–`0004`) alongside the decoupled Python ETL Data Plane (`etl_engine/`).
- **Implemented in Code (Phases 0–4)**:
  - Phase 0 hygiene: CI runs all 8 legacy TS test files, unified `ETL_WORKER_API_URL`/`AIRFLOW_API_URL`, removed unused `@google/genai`, added optional extras in `etl_engine/pyproject.toml`.
  - Phase 1 security hardening: removed hardcoded admin email & first-user auto-admin (`scripts/bootstrap-admin.ts`), fail-closed AES-256-GCM with multi-version key rotation, redacted `secretRefKey`, transactional `secret_references` cleanup (in both `apps/web/` and legacy `src/`), SSRF IPv4-mapped IPv6 & DNS pre-resolution checks, tenant-scoped governance tables (`0003`) & repository (`tenant-repo.ts`).
  - Phase 2 snapshots & editing: immutable `graphSnapshotJson` on publish and full restore on rollback, connection `PATCH` edit with secret rotation/clear, schedule `GET/PUT/DELETE`, schema-evolution approval, tenant quota `PUT`.
  - Phase 3 Worker v2 & durable queue: `execution_jobs` migration (`0004`) with `FOR UPDATE SKIP LOCKED` claim/complete internal APIs, W3C `traceparent` propagation, streaming `iter_layer_batches`, fail-safe Python callback client, and 7 Worker v2 endpoints wired in `etl_engine/app/main.py` via `worker_services.py`.
  - Phase 4 honest quarantine & log retention: immutable `original_payload` correction endpoint, honest worker-backed reprocessing endpoint (never fakes `resolved`), log retention purge endpoint (`7`-day floor).
- **Remaining External / Post-GA Verification**: Applying migrations `0000`–`0004` against live PostgreSQL, building the Python worker container with optional drivers (`duckdb`/`pyodbc`/`polars`/`pyarrow`/`clickhouse-connect`), running live end-to-end DB + worker tests, migrating remaining legacy `governance/store.ts` routes to `tenant-repo.ts`, and Phase 6 deferred items (live CDC log readers, remote GitHub/GitLab push/PR, remote virtualenv auto-upgrade).

*Original phased blueprint preserved below for reference.*

---

## 3. Phased Execution Plan

### Phase 0 — Baseline Hygiene, CI & Env Unification (Low Risk)
- **Actions**:
  - Update `.github/workflows/ci.yml` to run **all 8** `src/` tests (add `enterprise-logic.test.ts` and `phase11-engine.test.ts`).
  - Standardize env var names (`ETL_WORKER_API_URL`, `AIRFLOW_API_URL`, `SECRET_ENCRYPTION_KEY`, `ETL_WORKER_API_TOKEN`) across `.env.example`, `docker-compose.yml`, `src/`, and `apps/web/`.
  - Remove unused `@google/genai` from `package.json`.
  - Add `[project.optional-dependencies]` (`duckdb`, `pyodbc`, `postgres`, `mysql`, `pandas`) to `etl_engine/pyproject.toml`.
- **Files**: `.github/workflows/ci.yml`, `.env.example`, `docker-compose.yml`, `package.json`, `etl_engine/pyproject.toml`.
- **Tests**: CI green on all 105+ unit tests + `docker compose config --quiet`.

### Phase 1 — Security, Multi-Tenant Isolation & Secret Hardening (Blocking for Production)
- **Actions**:
  - Remove hardcoded personal email admin grant (`src/server/repositories/platform-repo.ts:79`).
  - Remove `totalUsers === 0` auto-admin from both `platform-repo.ts:78` and `apps/web/src/server/modules/users/repository.ts:33`; add `scripts/bootstrap-admin.ts`.
  - Implement mandatory `requireTenantScope` middleware using `tenantUsers` across all Express routes (`v1-router.ts`, `enterprise-router.ts`, `phase11-router.ts`); extract inline DB queries from `phase11-router.ts` into a tenant-scoped repository.
  - Add `hasPermission(...)` checks to all Express GET routes.
  - Strip `secretRefKey` from all connection DTOs (`platform-repo.ts:226`, `enterprise-repo.ts:190`, `apps/web/.../connections/repository.ts:26`).
  - Make `src/server/infrastructure/crypto.ts` fail closed when `SECRET_ENCRYPTION_KEY` is missing; add key-version support and delete orphaned `secret_references` inside connection delete / `clearPassword` transactions.
  - Fail closed in `worker-client.ts` when `ETL_WORKER_API_URL` is set without `ETL_WORKER_API_TOKEN`.
  - Add IPv6 private range blocking + resolved-IP check to `connectivity.ts` / `validation.ts`.
  - Add migration `0003_tenant_scoped_governance.sql` replacing global `platform_settings` blobs (`alert_channels`, `data_contracts`, `cdc_streams`, `git_repositories`, `promotion_requests`) with tenant-scoped tables.
- **Tests**: New security integration tests asserting cross-tenant IDOR returns `403`/`404`, unprivileged GET returns `403`, first user is NOT admin, `secretRefKey` never appears in JSON responses, and missing `SECRET_ENCRYPTION_KEY` fails fast.

### Phase 2 — Immutable Pipeline Versioning & Real Connection Testing
- **Actions**:
  - Extend `pipeline_versions` (migration `0004_immutable_pipeline_snapshots.sql`) to store full graph snapshots (`nodesJson`, `edgesJson`, `executionPlanJson`), connection IDs, `pipelineType`, `environment`, `owner`, `tags`, `name`, and `description`.
  - Update publish and rollback flows so rollback faithfully restores the exact DAG graph.
  - Implement real credentialed connection testing endpoint on the Python worker (`POST /v1/connections/test`) running lightweight engine pings (`SELECT 1` / ClickHouse ping / DuckDB open) instead of TCP-only handshake.
- **Tests**: Unit + integration tests for publish → modify draft → rollback restoring identical graph JSON; connection test distinguishing unreachable host vs bad credentials vs healthy DB.

### Phase 3 — Versioned Worker Execution Contract, Streaming & Durable Queue
- **Actions**:
  - Define Worker Contract v2 (`ExecutionSpecV2`) passing full DAG `nodes`, `edges`, `executionPlan`, encrypted credential envelope, contracts, checkpoints, and tenant quotas.
  - Update `src/server/infrastructure/worker-client.ts` (and `apps/web/.../executions/repository.ts` if Option B) to dispatch v2 payloads.
  - Wire `etl_engine/app/execution/planner.py`, `dag_executor.py`, `connectors/registry.py`, `transformation/duckdb_runner.py`, `storage/parquet_store.py`, and `quality/contracts.py` into `etl_engine/app/main.py`.
  - Replace `transformed_batches` full-memory buffering (`engine.py:317,375,414`) with bounded-memory batch streaming.
  - Replace in-process `BackgroundTasks` + volatile dicts with a durable PostgreSQL `FOR UPDATE SKIP LOCKED` job queue (or Redis queue) and authenticated worker→control-plane callback routes updating `pipeline_executions`, `node_executions`, `extraction_checkpoints`, `data_quality_results`, and `execution_logs`.
- **Tests**: Integration test running Express + FastAPI worker + Postgres + sample CSV/Parquet/DuckDB or Postgres-to-Postgres DAG with simulated worker restart recovery and watermark commit-after-write verification.

### Phase 4 — Real Quarantine Reprocessing & Structured Observability
- **Actions**:
  - Replace state-only reprocessing (`enterprise-repo.ts`) with a real worker endpoint (`POST /v2/quarantine/reprocess`) that writes validated corrections to the configured destination idempotently and only marks `resolved` on confirmed write ack.
  - Add `trace_id`, `pipeline_version`, `execution_id`, `node_id`, and `worker_id` columns to `application_logs` / `execution_logs`; add a scheduled log retention purge job.
  - Scope `listLogs()` and `listQuarantinedRecords()` strictly in SQL (`WHERE tenant_id IN (...)`).
- **Tests**: End-to-end test failing a bad row into quarantine, correcting it, triggering reprocessing, verifying row lands in destination, and asserting `trace_id` correlation across API and worker logs.

### Phase 5 — Codebase Modularization & Production Hardening
- **Actions**:
  - Split oversized routers and repos (`v1-router.ts`, `platform-repo.ts`, `enterprise-repo.ts`, `phase11-router.ts`, `schema.ts`, `ConnectionsPage.tsx`).
  - Centralize DB error sanitization.
  - Re-run full unit + integration + security regression suite and update `docs/IMPLEMENTATION_STATUS.md` to reflect strictly verified states.
- **Tests**: Full CI pipeline (TS lint, all TS tests, Python tests, Docker build, Compose/OTel validation, integration smoke test).

### Phase 6 — Deferred Capabilities (Post-GA)
- Real CDC log readers (SQL Server / PostgreSQL `wal2json` live streaming).
- Remote GitHub/GitLab API push/PR sync.
- Isolated worker virtualenv package upgrade/rollback orchestration.
- Remote benchmark runner API & anomaly detection pipeline.
