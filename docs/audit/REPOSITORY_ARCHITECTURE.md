# Repository Architecture Map & Drift Analysis

**Project**: Meridian DataOps (`ETL-Platform`)  
**Repository**: `https://github.com/MoslehKeykhosravi/ETL-Platform`  
**Audit Scope**: Evidence-based inspection of actual code, schemas, infrastructure configs, and unit tests. No application code was modified during this audit.

---

## 1. Executive Summary

The repository currently contains **two competing control planes** alongside a **decoupled Python data plane (`etl_engine/`)**:

1. **Active Root Express + Vite Control Plane (`server.ts`, `src/`)**
   - Started by root `package.json` (`dev` / `start`) and used by the live AI Studio preview environment.
   - Contains the broadest feature surface: **99 Express route registrations** across 3 routers (`v1-router.ts`, `enterprise-router.ts`, `phase11-router.ts`), **34 Drizzle ORM tables** in `src/db/schema.ts`, the `@xyflow/react` Visual Pipeline Designer, Runtime & Components management, Quarantine & Reprocessing, Parquet/DuckDB configuration, and Phase 11 reliability endpoints.
   - **Critical weakness**: Lacks `tenant_users` membership enforcement across all API routes, uses an ephemeral encryption-key fallback when `SECRET_ENCRYPTION_KEY` is unset, grants `platform_admin` via a hardcoded personal email and first-user auto-admin bootstrap, and exposes `secretRefKey`.

2. **Parallel Next.js 15 Control Plane (`apps/web/`)**
   - Built and deployed by root `docker-compose.yml` (`apps/web/Dockerfile`).
   - Contains **56 Next.js App Router API handlers** (`apps/web/src/app/api/v1/**/route.ts`) with a much stronger security posture (`tenant_users` scoping, fail-closed `SECRET_ENCRYPTION_KEY`, modular repositories, no hardcoded personal email).
   - **Critical weakness**: **Never sends HTTP requests to the Python ETL worker** (only checks whether `ETL_WORKER_URL` is set and persists `currentStage: 'awaiting_dispatch'`), still has first-user auto-admin bootstrap, and lacks the newer Enterprise DAG, Quarantine/Correction, Runtime Management, and Phase 11 database tables and APIs.

3. **Python ETL Data Plane (`etl_engine/`)**
   - FastAPI worker service with 8 HTTP routes in `etl_engine/app/main.py` and extensive standalone modules under `etl_engine/app/` (`execution/`, `connectors/`, `extraction/`, `transformation/`, `loading/`, `quality/`, `schema/`, `storage/`, `cdc/`, `plugins/`, `benchmarks/`, `runtime/`, `sandbox/`).
   - **Critical weakness**: `main.py` only wires `SqlServerAdbcConnector`, `ClickHouseLoader`, and the linear in-memory `ExecutionEngine`. Most newer modules (`planner.py`, `dag_executor.py`, `duckdb_connector.py`, `duckdb_runner.py`, `quarantine.py`, `schema/evolution.py`, `cdc/log_reader.py`, `plugins/`, `benchmarks/`) are unit-tested library code not exposed through FastAPI endpoints or PostgreSQL callbacks.

---

## 2. Verified Technology Stack

| Layer | Active Root (`src/` + `server.ts`) | Parallel `apps/web/` | Data Plane (`etl_engine/`) |
| :--- | :--- | :--- | :--- |
| Framework | Express 4 + Vite + React 19 | Next.js 15 App Router | FastAPI + Uvicorn |
| Language | TypeScript (strict) | TypeScript 5.8 | Python >= 3.11 |
| ORM / DB | Drizzle ORM + PostgreSQL (`pg`) | Drizzle ORM + PostgreSQL | Env-driven connectors (no Postgres state callback) |
| Auth | Firebase Admin token verification | Firebase Admin + `tenant_users` scoping | Bearer token (`_verify_worker_token`) |
| Designer / Charts | `@xyflow/react`, `recharts` | `PipelineDesignerView.tsx` (uninspected) | N/A |
| Testing | `tsx --test` (8 test files in `src/`) | `tsx --test` (4 test files) | `unittest` (11 test files) |
| Unused Dep | `@google/genai` (0 imports found) | N/A | `duckdb`, `pyodbc`, `pandas` absent from `pyproject.toml` |

---

## 3. Repository Structure Summary

```text
/
├── server.ts                         # Active Express + Vite entry point (port 3000)
├── package.json                      # Root scripts & deps (includes unused @google/genai)
├── tsconfig.json / vite.config.ts    # Active root TS & Vite configuration
├── .env.example                      # Uses ETL_WORKER_API_URL & AIRFLOW_API_URL
├── docker-compose.yml                # Builds apps/web (NOT server.ts); uses ETL_WORKER_URL & AIRFLOW_BASE_URL
├── firebase-applet-config.json       # Firebase client config
├── metadata.json                     # App metadata
├── .github/workflows/ci.yml          # Runs apps/web tests, 6 of 8 legacy TS tests, Python unittest, Compose/OTel
├── drizzle/
│   ├── 0000_baseline_existing_16_tables.sql
│   ├── 0001_enterprise_enhancements.sql
│   ├── 0002_phase11_reliability.sql
│   ├── meta/
│   └── README.md
├── infra/                            # OpenTelemetry collector configuration
├── apps/web/                         # Parallel Next.js 15 control plane (56 API route handlers)
│   └── src/
│       ├── app/api/v1/               # 56 route.ts files
│       ├── features/                 # UI features (PipelineDesignerView.tsx = 1,110 lines)
│       └── server/                   # Modular repos, security boundary, crypto, airflow client, 4 test files
├── src/                              # Active Vite/React 19 + Express control plane
│   ├── db/                           # index.ts + schema.ts (34 pgTable definitions, 830 lines)
│   ├── lib/                          # firebase-admin.ts
│   ├── middleware/                   # auth.ts
│   ├── features/                     # 13 feature dirs (connections, designer, executions, monitoring, quality, runtime, schedules, catalog, governance, admin, dashboard, pipelines, tenants, transformations)
│   ├── server/
│   │   ├── api/                      # v1-router.ts (1,876 lines), enterprise-router.ts (759 lines), phase11-router.ts (512 lines) -> 99 routes total
│   │   ├── domain/                   # component-registry.ts, dag-engine.ts, etl-logic.ts, quarantine-logic.ts, schedule-logic.ts, phase11-engine.ts + 3 test files
│   │   ├── infrastructure/           # airflow-client.ts, alert-dispatcher.ts, connectivity.ts, crypto.ts, logger.ts, pypi-client.ts, runtime-inspector.ts, worker-client.ts
│   │   └── repositories/             # platform-repo.ts (1,818 lines), enterprise-repo.ts (1,006 lines)
│   └── shared/                       # Validation, i18n, demo seeds (demo-seed.ts = 1,405 lines), phase 3–6 helpers + 5 test files
├── etl_engine/                       # Decoupled Python data plane
│   ├── pyproject.toml                # FastAPI, Polars, PyArrow, ADBC, clickhouse-connect, httpx
│   ├── Dockerfile / docker-compose.yml
│   ├── app/
│   │   ├── main.py                   # 8 FastAPI routes (linear ExecutionEngine only)
│   │   ├── config.py / contracts.py / exceptions.py / security.py / observability.py / observability_anomaly.py
│   │   ├── execution/                # engine.py, planner.py, dag_executor.py, checkpoints.py, heartbeat.py, retry.py
│   │   ├── connectors/               # base.py, registry.py, sqlserver_adbc.py, sqlserver_pyodbc.py, clickhouse.py, duckdb_connector.py, relational.py, file_connectors.py
│   │   ├── extraction/               # strategies.py
│   │   ├── transformation/           # polars_runner.py, duckdb_runner.py
│   │   ├── loading/                  # writer.py
│   │   ├── quality/                  # contracts.py, quarantine.py, reconciliation.py
│   │   ├── schema/                   # evolution.py
│   │   ├── storage/                  # parquet_store.py
│   │   ├── cdc/                      # log_reader.py
│   │   ├── plugins/                  # sdk.py, examples.py
│   │   ├── runtime/                  # registry.py
│   │   ├── sandbox/                  # code_runner.py
│   │   └── benchmarks/               # runner.py
│   └── tests/                        # 11 unittest files
└── docs/                             # 16 existing docs + docs/audit/ (this audit)
```

---

## 4. Environment Variable & Deployment Drift

| Concern | `.env.example` | `src/server/infrastructure/` | `docker-compose.yml` | `apps/web/src/server/` |
| :--- | :--- | :--- | :--- | :--- |
| Worker URL | `ETL_WORKER_API_URL` (line 21) | `ETL_WORKER_API_URL` (`worker-client.ts:26,50`) | `ETL_WORKER_URL` (line 122) | `ETL_WORKER_URL` (`executions/repository.ts:84,185`) |
| Airflow URL | `AIRFLOW_API_URL` (line 23) | `AIRFLOW_API_URL` | `AIRFLOW_BASE_URL` (line 128) | `AIRFLOW_BASE_URL ?? AIRFLOW_API_URL` (`airflow-client.ts:4`) |
| Encryption Key | `SECRET_ENCRYPTION_KEY` (line 18) | Ephemeral fallback if missing (`crypto.ts:17`) | Required (`:?`) (line 121) | Fail-closed (`crypto.ts:19-22`) |

Additional CI drift (`.github/workflows/ci.yml`):
- CI runs `apps/web` tests (all 4 files via glob) and Python `unittest` (all 11 files).
- CI **explicitly lists only 6 of 8** legacy `src/` test files and **omits** `src/server/domain/enterprise-logic.test.ts` and `src/server/domain/phase11-engine.test.ts`.
- CI builds `apps/web/Dockerfile` (`meridian-web:ci`), whereas local/preview execution uses root `server.ts`.

---

## 5. High-Level Runtime Architecture

```text
[Browser: React 19 + Vite UI] ──(Bearer Firebase Token)──> [server.ts: Express API (99 routes)]
                                                               ├── v1-router.ts (legacy + governance)
                                                               ├── enterprise-router.ts (DAG, quarantine, runtime, schedules)
                                                               └── phase11-router.ts (checkpoints, schema evolution, quotas, benchmarks, lineage, plugins)
                                                                      │
                                   ┌──────────────────────────────────┼──────────────────────────────────┐
                                   ▼                                  ▼                                  ▼
                         [PostgreSQL (34 tables)]            [worker-client.ts]               [airflow-client.ts]
                         via Drizzle ORM                     (flat legacy payload only;       (REST bridge; requires
                         (no tenant_users checks)            no DAG nodes/edges sent)         AIRFLOW_API_URL)
                                                                      │
                                                                      ▼ (if ETL_WORKER_API_URL set)
                                                           [etl_engine/app/main.py]
                                                           (FastAPI, 8 routes, in-memory state,
                                                           SqlServerAdbc + ClickHouse only)

[docker-compose.yml] ──builds──> [apps/web: Next.js 15 (56 API routes)]
                                   ├── Has tenant_users scoping + fail-closed crypto
                                   ├── Missing Enterprise DAG / Quarantine / Runtime / Phase 11 schema & routes
                                   └── Does NOT HTTP-dispatch executions to Python worker
```

---

## 6. Verification Baseline & Audit Coverage Gaps

### Live Unit Tests Executed During Audit
| Suite | Command | Result |
| :--- | :--- | :--- |
| Root TS (`src/`) | `npx --yes tsx --test src/server/domain/*.test.ts src/shared/lib/*.test.ts` | **31 / 31 PASS** |
| Next.js (`apps/web/`) | `npx --yes tsx --tsconfig apps/web/tsconfig.json --test apps/web/src/server/__tests__/*.test.ts` | **23 / 23 PASS** |
| Python (`etl_engine/`) | `PYTHONPATH=etl_engine python3 -m unittest discover -s etl_engine/tests` | **51 / 51 PASS** |

### Container & Integration Limitations
- This container ships **stdlib Python 3.11 only**; `fastapi`, `polars`, `pyarrow`, `duckdb`, `pyodbc`, `adbc-driver-manager`, and `clickhouse-connect` are not installed.
- No live PostgreSQL, SQL Server, ClickHouse, Redis, Airflow, or Python worker instance was available for end-to-end integration tests. All database/worker behaviors below are verified by static code inspection and unit tests only.

### Files Not Read Verbatim (Flagged Explicitly)
The following files exist in the repository structure and were counted/referenced where noted, but were **not read line-by-line** in this audit:
- `apps/web/src/features/pipelines/PipelineDesignerView.tsx` (1,110 lines — only line count measured)
- `apps/web/src/server/modules/tenants/repository.ts`
- `etl_engine/app/execution/planner.py`
- `etl_engine/app/execution/dag_executor.py`
- `etl_engine/app/quality/quarantine.py`
- `etl_engine/app/storage/parquet_store.py`
- `src/server/infrastructure/pypi-client.ts`
