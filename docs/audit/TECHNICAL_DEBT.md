# Technical Debt Register

Prioritized inventory of architectural, maintainability, dependency, testing, and documentation debt verified during the repository audit.

---

## 1. Architectural Drift (P0)

| Item | Evidence | Impact | Recommended Resolution |
| :--- | :--- | :--- | :--- |
| Dual competing control planes | Root `server.ts` (`src/`, Express + Vite, 99 routes, 34 tables) vs `apps/web/` (Next.js 15, 56 routes, built by `docker-compose.yml`) | Security fixes land in `apps/web/` while features land in `src/`. Neither backend is complete or deploy-ready alone. | Write an Architecture Decision Record (ADR) choosing **one** canonical control plane, port the missing half (security OR Enterprise/Phase 11 features), and deprecate the duplicate. |
| Env variable naming drift | `ETL_WORKER_API_URL` vs `ETL_WORKER_URL`; `AIRFLOW_API_URL` vs `AIRFLOW_BASE_URL` across `.env.example`, `src/`, `docker-compose.yml`, and `apps/web/` | Silent misconfiguration in Docker Compose vs local/preview deployments. | Standardize on a single canonical set with startup validation (`zod`/schema fail-fast). |
| Stale/optimistic status docs | `docs/IMPLEMENTATION_STATUS.md` claims Phase 0 preserved existing tenant isolation, and describes Quarantine/Runtime/Parquet features as completed without flagging Express's missing `tenantUsers` checks or state-only reprocessing | Misleads stakeholders and engineers about production readiness. | Keep `docs/audit/` as the ground-truth baseline and link `IMPLEMENTATION_STATUS.md` to live verified status criteria. |

---

## 2. Oversized Files Requiring Modularization (P1)

Verified via `wc -l`:

| Lines | File | Debt / Split Opportunity |
| ---: | :--- | :--- |
| 1,876 | `src/server/api/v1-router.ts` | Split by domain (`auth`, `connections`, `pipelines`, `executions`, `governance`, `airflow`, `git`, `cdc`). |
| 1,818 | `src/server/repositories/platform-repo.ts` | Split into per-aggregate repositories with mandatory `TenantScope`. |
| 1,405 | `src/shared/api/demo-seed.ts` | Keep preview seed data clearly isolated from production runtime bundles. |
| 1,110 | `apps/web/src/features/pipelines/PipelineDesignerView.tsx` | *Not inspected verbatim*; oversized monolithic view component. |
| 1,006 | `src/server/repositories/enterprise-repo.ts` | Split into `graphs-repo`, `schedules-repo`, `quarantine-repo`, `runtime-repo`. |
| 928 | `src/server/domain/component-registry.ts` | Split definitions by category (sources, transforms, DQ, destinations, orchestration). |
| 864 | `src/features/connections/ConnectionsPage.tsx` | Extract registration drawer, edit drawer, and health/dependency modal. |
| 830 | `src/db/schema.ts` | Split into domain schema modules (`core`, `pipelines`, `quality`, `phase11`) re-exported from `index.ts`. |
| 807 | `src/shared/lib/phase5-governance.ts` | Separate contract evaluation, lineage parsing, and promotion state logic. |
| 759 | `src/server/api/enterprise-router.ts` | Split by resource and extract common error/auth helpers. |
| 512 | `src/server/api/phase11-router.ts` | Move inline `db.select()` calls into a repository layer with tenant scoping. |

---

## 3. Dependency & Packaging Debt (P1)

- **Unused root dependency**: `@google/genai` (`package.json:22`) has **0 imports** across `src/`, `apps/web/src/`, and `server.ts`. Remove it (or document why it is retained). *(`recharts` at `package.json:38` IS actively used.)*
- **Missing Python optional extras (`etl_engine/pyproject.toml`)**: `duckdb`, `pyodbc`, `pandas`, `psycopg`, and `pymysql` are referenced by `etl_engine/app/` modules (`duckdb_runner.py`, `duckdb_connector.py`, `sqlserver_pyodbc.py`, `relational.py`) but not declared as optional dependency extras (`[project.optional-dependencies]`).
- **Dual TypeScript toolchains**: Root uses newer TS/Vite while `apps/web` uses TS 5.8, requiring `--legacy-peer-deps` in `.github/workflows/ci.yml`.

---

## 4. Testing & CI Debt (P0 / P1)

- **CI omits 2 active test files**: `.github/workflows/ci.yml` explicitly enumerates only 6 of the 8 `src/` test files and skips:
  - `src/server/domain/enterprise-logic.test.ts`
  - `src/server/domain/phase11-engine.test.ts`
- **Zero automated integration tests**: All 105 passing unit tests (`31` legacy TS + `23` Next.js + `51` Python) run in isolation without PostgreSQL, SQL Server, ClickHouse, Redis, Airflow, or a live HTTP Express→FastAPI worker round-trip.
- **Zero route-level security/RBAC regression tests**: Nothing fails CI when a new Express GET route omits `hasPermission()` or `requireTenantScope`.

---

## 5. Error Handling & Code Consistency Debt (P2)

- Inconsistent database error sanitization between `platform-repo.ts` (generic sanitized message) and `enterprise-repo.ts` (passes raw error text unless `'password'` appears).
- Duplicate domain implementations (`airflow-client.ts`, `crypto.ts`, `validation`) maintained separately in `src/server/` and `apps/web/src/server/`.
- Preview-mode sample seed coupling (`demo-seed.ts`, `demo-seed-enterprise.ts`) increases risk of mistaking mock preview screens for live backend capability if error boundaries silently fall back to demo data.
