# Meridian DataOps — Project Status (Phase 7 Production Readiness Verified)

**Updated:** 2026-12-20  
**Current Fallback Stack (Preserved):** React 19 + Vite 8.3 + Express 4.21 + TypeScript 7.x (`tsx server.ts`) + Cloud SQL for PostgreSQL (Drizzle ORM 0.45) + Firebase Auth + decoupled Python Data Plane (`/etl_engine`)  
**Primary Target Stack (`apps/web`):** Next.js 15.5.31 App Router (`22` pages / `20` dashboard views + `56` `/api/v1/*` route files (`55` protected incl. `/api/v1/metrics`) + 6-bucket rate limiter + CSP/HSTS/CORP/COOP headers + OpenTelemetry W3C tracing & OTLP/HTTP exporter) + root Docker Compose (`6` services incl. `otel-collector`) + GitHub Actions CI + Drizzle/PostgreSQL + TypeScript 5.8.3 + Tailwind CSS v4 + independent Python ETL Engine (`/etl_engine`, fail-closed in `ETL_ENV=production`)

## 1. Runtime & Environment Facts (Verified)

- **Node.js / npm:** `v22.24.0` / `10.9.9`
- **pnpm:** Not installed in the current AI Studio container; `npm workspaces` (`apps/*`) configured in root `package.json`.
- **Database Config:** `src/db/drizzle.config.ts` and `src/db/index.ts` target Cloud SQL for PostgreSQL (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`).
- **Drizzle Migrations:** Offline additive baseline migration generated at `drizzle/0000_baseline_existing_16_tables.sql` (`drizzle/meta/_journal.json`, `drizzle/meta/0000_snapshot.json`) plus `drizzle/README.md` (not executed against Cloud SQL).
- **AI Studio Preview Server:** `server.ts` mounts Vite 8 middleware on port `3000` (unchanged fallback). `apps/web/scripts/dev-launcher.mjs` translates `--host` → `-H` for Next.js CLI compatibility.
- **External Integrations:** No live `ETL_WORKER_URL`, `AIRFLOW_BASE_URL`, `CLICKHOUSE_HOST`, `REDIS_URL`, or `SMTP_WEBHOOK_URL` values were verified as connected from this environment; adapters explicitly return `not_configured` when unset.
- **Security Env Vars:** `SECRET_ENCRYPTION_KEY` and `ETL_WORKER_API_TOKEN` are unset in this container (reported honestly as booleans only on `/api/v1/health`; `apps/web` fails closed when either is unset).

## 2. Module-by-Module Inventory

| Module | Status | Current Location | Notes |
| --- | --- | --- | --- |
| Dashboard | Implemented (partial live KPIs) | `src/features/dashboard/DashboardPage.tsx` | Preview mode uses labeled `demo-seed.ts`; live mode queries `/api/v1/dashboard/summary`. Note: `avgFreshnessMinutes` returns literal `18` when `succeeded.length > 0` (`platform-repo.ts:980`). Trend charts use `DEMO_EXECUTION_TREND` / `DEMO_VOLUME_TREND`. |
| Tenant Management | Implemented | `src/features/tenants/TenantsPage.tsx`, `/api/v1/tenants` | Create, list, activate/deactivate, quotas stored in `tenants`. Missing edit dialog and server-side tenant membership scoping for non-`platform_admin` users. |
| Identity & Access (IAM) | Implemented | `src/middleware/auth.ts`, `src/features/admin/AdminPages.tsx` | Firebase Auth bearer verification + 7-tier RBAC matrix (`src/server/domain/etl-logic.ts`). Missing normalized `roles`/`permissions` tables and tenant membership enforcement across read routes. |
| Connection Management | Implemented (TCP probe only) | `src/features/connections/ConnectionsPage.tsx`, `src/server/infrastructure/connectivity.ts` | AES-256-GCM encrypted password storage in `secret_references`; SSRF metadata/private-IP blocking. Explicitly distinguishes TCP handshake from SQL Server driver authentication (deferred to Python worker). |
| Metadata Explorer & Drift | Implemented | `src/features/catalog/CatalogPage.tsx`, `/api/v1/metadata`, `/api/v1/schema-drift/*` | Catalog assets, diffing (`compatible`/`warning`/`breaking`), steward `approve`/`block` resolution, honest `worker_not_configured` polling status. |
| Pipeline Management & Versioning | Implemented | `src/features/pipelines/*`, `src/features/governance/GovernancePages.tsx` | CRUD, templates, immutable versions, field-level diff viewer, rollback-as-new-version, historical backfill chunking. |
| Visual Pipeline Designer | Missing | — | Current pipeline creation uses structured forms and templates; no drag-and-drop node graph canvas yet. |
| Executions & CDC | Implemented (queue/registry) | `src/features/executions/*`, `/api/v1/executions`, `/api/v1/cdc/streams` | Persists queued runs in PostgreSQL and dispatches to `ETL_WORKER_API_URL` if configured. Includes CDC stream registry and Python log readers. Cancel/retry UI actions are not yet wired to worker endpoints. |
| Schedules & Airflow Sync | Implemented (adapter) | `src/features/schedules/SchedulesPage.tsx`, `src/server/infrastructure/airflow-client.ts` | Reconciles PostgreSQL schedules against Airflow REST API (`/api/v1/dags`), trigger and pause/resume endpoints, honest `not_configured` state. |
| Data Quality & Contracts | Implemented (registry/eval) | `src/features/quality/QualityPage.tsx`, `src/features/governance/ContractsSection.tsx` | Rule CRUD and contract evaluation against catalog metadata/drift/freshness. Missing dedicated `data_quality_results` historical table. |
| Monitoring & Logs | Implemented | `src/features/monitoring/MonitoringPage.tsx`, `src/server/infrastructure/logger.ts` | Buffered PostgreSQL structured logging via separate pool (`logDb`). OpenTelemetry SDK not yet installed. |
| Lineage | Implemented | `src/features/governance/LineageSection.tsx`, `src/shared/lib/phase5-governance.ts` | Read-only SQL `SELECT` column-level lineage parser + blast radius explorer. |
| Git Integration & Promotions | Implemented | `GitIntegrationSection.tsx`, `PromotionsSection.tsx`, `src/shared/lib/phase6-release.ts` | HTTPS-only Git config, encrypted PAT storage, secret-redacted JSON manifest export, sequential promotion gates with production separation of duties (`approverEmail !== requesterEmail`). |
| Settings & Notifications | Implemented | `AdminPages.tsx`, `GovernancePages.tsx`, `alert-dispatcher.ts` | Encrypted Slack/Teams/Email/Webhook channels with SSRF blocking. |
| Python ETL Engine | Implemented (decoupled, testable) | `/etl_engine` | FastAPI, SQL Server ADBC connector, ClickHouse atomic loader, declarative Polars transforms, Parquet ZSTD writer, checkpoints/locks, reconciliation, heartbeat helper, data contracts, CDC log readers (`unittest` 33/33 passing). Not executed inside Node.js. |
| Docker / CI/CD | Partial | `/etl_engine/Dockerfile`, `/etl_engine/docker-compose.yml` | No root `docker-compose.yml`, no `.github/workflows/`, no OpenTelemetry collector config. |

## 3. Code Health & Security Findings (Verified)

1. **Tenant Isolation Gap (High):** Read routes (`GET /connections`, `/metadata`, `/pipelines`, `/executions`, `/quality-rules`, `/audit`, `/tenants`) accept optional `?tenantId=` without checking `tenant_users` membership for non-`platform_admin` roles.
2. **Ephemeral Encryption Fallback (High in Prod):** `src/server/infrastructure/crypto.ts` falls back to a random in-memory key when `SECRET_ENCRYPTION_KEY` is unset, which would make persisted encrypted secrets unreadable across process restarts.
3. **Worker Auth Fail-Open When Unset (Medium-High):** `etl_engine/app/main.py` `_verify_worker_token` skips auth checks if `ETL_WORKER_API_TOKEN` is empty. Production deployments must fail closed when `ETL_ENV=production`.
4. **Hardcoded Freshness KPI (Low-Medium):** `src/server/repositories/platform-repo.ts:980` computes `avgFreshnessMinutes: succeeded.length > 0 ? 18 : 0`.
5. **Cross-Layer Boundary Violation (Medium):** `src/features/pipelines/PipelinesPage.tsx:5` imports `EXTRACTION_STRATEGIES` directly from `src/server/domain/etl-logic.ts`.
6. **Monolithic Router (Medium):** `src/server/api/v1-router.ts` is 1,853 lines; decomposing by domain module is required before Next.js Route Handler migration.
7. **Missing HTTP Hardening Middleware (Medium):** `server.ts` lacks explicit security headers (CSP, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`) and API rate limiting.
8. **Client State Routing (Low-Medium):** `src/App.tsx` switches views via React state instead of URL paths, preventing deep-linking and browser history navigation.
9. **No Versioned SQL Migrations (Medium):** `drizzle/` SQL migration files have not been generated or committed yet.

## 4. Tests Actually Executed in Phase 0

- **TypeScript Unit Tests (`npx tsx --test`):** **23 / 23 passed** (`etl-logic.test.ts`, `validation.test.ts`, `pipeline-phase3.test.ts`, `phase4-ops.test.ts`, `phase5-governance.test.ts`, `phase6-release.test.ts`).
- **Python Unit Tests (`python3 -m unittest discover -s etl_engine/tests`):** **33 / 33 passed** (CDC log reader, checkpoints/recovery, contracts/lineage, engine lifecycle, extraction/SQL/ClickHouse/Polars, heartbeat, reconciliation, Parquet storage).
- **Live External Integration Tests:** **Not executed** (live SQL Server, ClickHouse, Airflow, Redis, and authenticated Cloud SQL queries were not executed during this read-only assessment).
