# Meridian DataOps — Implementation Status Tracker

| Phase | Scope | Status | Verification |
| --- | --- | --- | --- |
| Phase 0 | Existing repository assessment & migration docs | **Completed** | Repo inspected; 23/23 TS tests pass; 33/33 Python tests pass; 5 docs generated |
| Phase 1A | Next.js runtime compatibility probe (isolated) | **Completed (PASS)** | `next@15.5.31` build/start/dev verified via `npm workspaces` on Node 22.24 (see `docs/NEXTJS_MIGRATION.md` §5) |
| Phase 1B | Next.js App Router scaffold (`apps/web`), DDD boundaries, baseline SQL migration | **Completed (Verified)** | `web:lint` (TS 5.8.3), `web:build`, `next dev` & `next start` HTTP 200 (`/`, `/overview`, `/login`, `/api/v1/health`), legacy `compile_applet` + `lint_applet` PASS, 23/23 TS & 33/33 Python tests PASS |
| Phase 1C | Migrate PostgreSQL/Drizzle repos, auth/RBAC, and core `/api/v1/*` Route Handlers | **Completed (Verified)** | 25 Next.js `/api/v1/*` routes built; 28/28 protected method+path checks return `401` unauthenticated; fail-closed crypto + worker token; 7/7 Phase 1C tests + 23/23 legacy TS + 33/33 Python PASS; legacy Vite fallback green |
| Phase 1D | Migrate frontend pages & components into `apps/web` | **Completed (Verified)** | All 19 dashboard routes + `/login` built (`21/21` pages + `25` API routes) & return HTTP `200`; zero mock data; `5` Phase 4–6 routes show honest `DeferredModuleState` (`1E`); `playwright-cli` `1440×900` (EN LTR light, `/dashboard` auth, `/login`, FA RTL dark, `/transformations`) verified with `0` console errors; `7/7` Phase 1C + `23/23` legacy TS + `33/33` Python tests PASS; legacy Vite fallback green |
| Phase 1E | Remaining security hardening (rate limiting, CSP/COOP, reserved keys) & full Phase 3–6 API/UI parity | **Completed (Verified)** | `51` Next.js `/api/v1/*` routes + `ƒ Middleware` rate limiter; all `19` dashboard views live (zero deferred); `22/22` page/health `200`; `32/32` new route `401` checks; live burst `429` (`RL_401=15`, `RL_429=2`); CSP/COOP headers verified; `playwright-cli` `1440×900` EN LTR & FA RTL dark (`0` console errors); `12/12` Phase 1C+1E + `23/23` legacy TS + `33/33` Python tests PASS; legacy Vite fallback green |
| Phase 1F | Visual Pipeline Designer, cancel/retry, tenant edit, Docker Compose, CI, health & overview polish | **Completed (Verified)** | `22/22` pages (incl. `/pipelines/designer`) + `54` API routes + `ƒ Middleware`; `3/3` new route `401` checks; `playwright-cli` 2-round EN LTR & FA RTL dark (`0` console errors); `18/18` Phase 1C+1E+1F + `23/23` legacy TS + `33/33` Python tests PASS; legacy Vite fallback green (`compile_applet`, `lint_applet`, port `3000` `200`/`200`) |
| Phase 1G | Comprehensive tests, security sweep, mobile/desktop browser QA & cutover verification | **Completed (Verified — Ready for Cutover)** | `55` route files (`54` protected / `63` method+path `401` checks, `0` failures); `22/22` pages `200`; `BURST_401=15 BURST_429=3`; `0` hardcoded secrets; desktop `1440×900` & mobile `390×844` verified (`LayoutPrimitives` wrap fix, `0` console errors); `18/18` + `23/23` TS & `33/33` Python tests PASS; legacy Vite fallback green (`200`/`200`) |
| Phase 4 | Python ETL Engine hardening (fail-closed worker auth in prod, integration tests) | Baseline Implemented | 33/33 unit tests passing (`unittest`) |
| Phase 5 | Orchestration (Airflow sync, worker heartbeat, retries) | Baseline Implemented | Unverified against live Airflow cluster |
| Phase 6 | Enterprise features (Catalog, Lineage, Contracts, CDC, GitOps, Promotions) | Baseline Implemented | Unverified against live source DBs/Git API |
| Phase 7 | Production readiness (security headers, rate limit, root Docker Compose, GitHub Actions CI, OpenTelemetry) | **Completed (Verified)** | HSTS/CORP/DNS-Prefetch/CSP/COOP headers verified; 6-bucket rate limiter + `RATE_LIMIT_MULTIPLIER`; W3C `traceparent` + `X-Request-Id` propagation; `instrumentation.ts` + OTLP/HTTP JSON exporter + protected `/api/v1/metrics` (`401`/`401`/`200`); `infra/otel/otel-collector-config.yaml` + root `docker-compose.yml` (6 services) + `.github/workflows/ci.yml`; Python worker fail-closed in `ETL_ENV=production`; `23/23` Next.js + `23/23` legacy TS + `36/36` Python tests PASS; `0` console errors |

## What Works Today (Verified Locally)
- Multi-tenant UI shell (Light/Dark, EN LTR / FA RTL with Estedad font) across 18 views.
- Express REST API v1 with Firebase Auth verification, 7-tier RBAC, AES-256-GCM encryption, SSRF validation, and PostgreSQL persistence layer via Drizzle ORM.
- Decoupled Python Data Plane (`/etl_engine`) with ADBC SQL Server connector, ClickHouse atomic loader, declarative Polars transform runner, Parquet ZSTD staging, checkpoints/locks, reconciliation, data contracts, worker heartbeat helper, and CDC log readers.
- Unauthenticated requests to `/api/v1/*` protected routes return HTTP `401`.

## What Requires External Infrastructure to Verify Live
- Authenticated Cloud SQL for PostgreSQL CRUD + migration run
- SQL Server ADBC extraction & driver authentication
- ClickHouse atomic load execution
- Apache Airflow REST DAG sync/trigger/pause
- Redis distributed queues/locks
- Slack / Teams / SMTP webhook delivery
- Git provider API push operations
