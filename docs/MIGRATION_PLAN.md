# Meridian DataOps — Migration & Production Engineering Plan

## Approved Architecture Strategy — Option B (Staged Non-Destructive Next.js Migration)

The user approved **Option B**: Next.js 15 App Router (`apps/web`) is the primary and final web Control Plane architecture, migrated progressively via `npm workspaces` (`pnpm` unavailable) while keeping the existing Vite + Express application (`server.ts`, `src/**`) intact as a fallback until Next.js completes functional cutover.

## Staged Progress

### Phase 0 — Repository Assessment (DONE)
- Inspected all configs, DB schema, auth, API router, UI modules, security helpers, and Python ETL engine.
- Verified 23/23 TypeScript unit tests and 33/33 Python unit tests pass.
- Created `docs/PROJECT_STATUS.md`, `docs/ARCHITECTURE.md`, `docs/MIGRATION_PLAN.md`, `docs/IMPLEMENTATION_STATUS.md`, and `docs/NEXTJS_MIGRATION.md`.

### Phase 1A — Next.js Runtime Compatibility Probe (DONE — PASS)
- Verified `next@15.5.31`, `tailwindcss@4.3.3`, `typescript@5.8.3` in isolated probe with `npm workspaces`.
- Identified and documented `--host` → `-H`, `NODE_ENV=production` on `next build`, and TypeScript 5.8.3 pin.

### Phase 1B — Next.js App Router Scaffold (`apps/web`) (DONE — VERIFIED)
- Created `apps/web` workspace with `scripts/dev-launcher.mjs`, `next.config.ts` security headers, Tailwind v4 tokens, responsive Sidebar/TopHeader/AppShell, `(auth)/login` layout shell, HTTP-200 `/` & `/overview` readiness pages, `/api/v1/health` Route Handler, canonical schema re-export, and 9 DDD module boundaries.
- Generated offline additive baseline Drizzle SQL migration at `drizzle/0000_baseline_existing_16_tables.sql` (+ `drizzle/README.md`).
- Preserved Vite + Express app, `/etl_engine`, and all 16 PostgreSQL tables. Verified `web:lint`, `web:build`, `next dev`, `next start`, legacy `compile_applet`, `lint_applet`, live port `3000`, 23/23 TS tests, and 33/33 Python tests.

### Phase 1C — PostgreSQL/Drizzle, Auth, RBAC & Core REST Route Handlers (DONE — VERIFIED)
- Implemented lazy `globalThis` singleton `pg`/Drizzle pools (`apps/web/src/server/database/index.ts`) reusing canonical `src/db/schema.ts` (`16` tables, zero duplication).
- Migrated Firebase Admin auth verification, 7-tier RBAC, strict `tenant_users` membership scoping (`resolveScopedTenantFilter`), fail-closed AES-256-GCM crypto (no ephemeral fallback), and fail-closed constant-time `ETL_WORKER_API_TOKEN` checks.
- Implemented repositories, services, and 25 thin `/api/v1/*` Route Handlers covering auth (`/me`), dashboard summary (real freshness minutes or `null`), tenants, users, connections, metadata, schema changes, pipelines, versions, rollback, execute, executions, workers/heartbeat, quality rules, logs, audit, and settings (reserved secret keys filtered).
- Verified `web:lint`, `web:build`, `28/28` unauthenticated `401` checks, bogus worker token `401`, `7/7` Phase 1C tests, `23/23` legacy TS tests, `33/33` Python tests, and legacy Vite + Express fallback.
- **Next Gate:** Completed → Phase 1D approved and executed below.

### Phase 1D — Frontend Pages, Firebase Sign-In & Live API Wiring (DONE — VERIFIED)
- Created browser-only Firebase Auth client (`apps/web/src/shared/lib/firebase-client.ts`), `AuthProvider`, typed API client (`apps/web/src/shared/api/client.ts`), DTO contracts (`apps/web/src/shared/types/domain.ts`), and shared UI primitives (`Button`, `Panel`, `KpiCard`, `PageHeader`, `StatusLabel`, `Dialog`, `AuthRequiredState`, `DeferredModuleState`, `ErrorBanner`).
- Wired all 19 App Router dashboard URLs plus `/login`: 14 live views connected to Phase 1C `/api/v1/*` Route Handlers (plus Server-rendered `/`, `/overview`, and `/infrastructure`), and 5 honest `DeferredModuleState` pages (`/transformations`, `/schedules`, `/notifications`, `/lineage`, `/contracts`) flagging pending Phase 1E endpoints.
- Enabled real Firebase Google Sign-In on `/login` with zero mock data or fake KPIs; updated stale Phase 1B readiness copy in `OverviewContent.tsx` and prevented status label wrapping (`whitespace-nowrap`).
- Verified `web:lint` (TS 5.8.3), `web:build` (`21/21` static/dynamic pages + `25` API routes), HTTP `200` on all 21 page routes + `/api/v1/health`, HTTP `401` on protected unauthenticated API checks, `playwright-cli` visual checks at `1440×900` (EN LTR light, `/dashboard` auth prompt, `/login`, FA RTL dark, `/transformations` deferred `1E`) with `0` console errors, `7/7` Phase 1C tests, `23/23` legacy TS tests, `33/33` Python tests, and preserved legacy Vite + Express fallback (`compile_applet`, `lint_applet`, live port `3000`).
- **Next Gate:** Completed → Phase 1E approved and executed below.

### Phase 1E — Secondary API Parity, Rate Limiting & Security Hardening (DONE — VERIFIED)
- Implemented bounded sliding-window rate-limit middleware (`apps/web/src/server/security/rate-limit.ts` + `apps/web/src/middleware.ts`) protecting `/api/v1/:path*` across 5 buckets (`health: 120/m`, `read: 120/m`, `mutation: 40/m`, `probe: 15/m`, `worker: 300/m`) with `X-RateLimit-*` headers and HTTP `429` JSON + `Retry-After` responses.
- Hardened `apps/web/next.config.ts` with `Content-Security-Policy` and `Cross-Origin-Opener-Policy: same-origin-allow-popups` alongside existing `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and `poweredByHeader: false`. Expanded reserved setting key blocks (`*_token`, `*_password`).
- Added outbound-restricted TCP connectivity probe, honest `not_configured` Airflow REST client, Slack/Teams/Email/HTTPS alert dispatcher, and typed governance store backed by existing `platform_settings` (with fail-closed encryption for webhook URLs and Git PATs) plus `schema_changes` drift insertion. Zero duplicate DB tables; legacy `src/**` untouched.
- Added `26` new `/api/v1/*` Route Handlers (total: **`51`** routes — full legacy API parity) covering connection tests, Phase 3 templates/version diff/backfill, Phase 4 Airflow & alert channels, Phase 5 lineage parser/schema drift/data contracts, and Phase 6 CDC streams/GitOps/environment promotions (with production separation of duties).
- Wired all 5 previously deferred UI pages live (`/transformations`, `/schedules`, `/notifications`, `/lineage`, `/contracts` with zero `DeferredModuleState` remaining) and polished EN/FA RTL support (`AuthRequiredState`, `OverviewContent` `dir="ltr"` isolation, removed `1E` sidebar badges).
- Verified `web:lint` (TS 5.8.3), `web:build` (`21/21` pages + `51` API routes + `ƒ Middleware`), HTTP `200` on `22/22` page/health checks, `32/32` unauthenticated `401` checks on Phase 1E routes, live `429` rate-limit burst test (`RL_401=15`, `RL_429=2`), security headers, `playwright-cli` inspection (`1440×900`, EN LTR light & FA RTL dark, `0` console errors), `12/12` Phase 1C+1E tests, `23/23` legacy TS tests, `33/33` Python tests, and preserved legacy Vite + Express fallback.
- **Next Gate:** Completed → Phase 1F approved and executed below.

### Phase 1F — Visual Pipeline Designer, Execution Controls, Tenant Edit, Docker Compose & CI (DONE — VERIFIED)
- Built interactive **Visual Pipeline Designer** (`apps/web/src/shared/lib/pipeline-designer.ts`, `PipelineDesignerView.tsx`, `/pipelines/designer`) with pure DAG validation (cycle detection, watermark/PK/cron checks), 3 starter blueprints (`Incremental Watermark`, `CDC Stream`, `Daily Snapshot`), pointer drag-and-drop on dot-grid canvas, node linking/inspector, JSON manifest copy/download, and `POST /api/v1/pipelines` draft saving.
- Added execution **Cancel** & **Retry** lifecycle guards (`executions/domain.ts`), scoped repository/service updates with audit logging, and 2 Route Handlers (`POST /api/v1/executions/[id]/cancel`, `POST /api/v1/executions/[id]/retry`), wired into `ExecutionsView.tsx`.
- Added **Tenant Edit** Zod validation (`tenants/domain.ts`), `PATCH /api/v1/tenants/[id]` Route Handler, and Edit modal dialog in `TenantsView.tsx`.
- Added delivery automation assets: root `.dockerignore`, multi-stage non-root `apps/web/Dockerfile`, root `docker-compose.yml` (`postgres`, `clickhouse`, `redis`, `etl-worker`, `web` with fail-fast required secret refs), and `.github/workflows/ci.yml` covering lint, unit tests, builds, Python tests, and Compose validation.
- Updated `health.ts` (`migrationPhase: "1F"`), `OverviewContent.tsx` (removed stale Phase 1C/1E note), `Sidebar.tsx` (`1F` badge + `Pipeline Designer` link), and `TopHeader.tsx` (Phase 1F EN/FA subtitle).
- Verified `web:lint` (TS 5.8.3), `web:build` (`22/22` pages + `54` API routes + `ƒ Middleware`), HTTP `200` on `22/22` routes, `401` on all 3 new endpoints unauthenticated, `playwright-cli` 2-round inspection (`1440×900`, EN LTR light & FA RTL dark, fixed clipped palette bar / wrapping header / horizontal node clipping, `0` console errors), `18/18` Phase 1C+1E+1F tests, `23/23` legacy TS tests, `33/33` Python tests, and preserved legacy Vite + Express fallback (`compile_applet`, `lint_applet`, live port `3000` `200`/`200`). Note: `docker` CLI and `PyYAML` are not installed in this container, so live `docker compose config` execution runs in CI.
- **Next Gate:** Completed → Phase 1G approved and executed below.

### Phase 1G — Comprehensive Tests, Security Sweep & Cutover Verification (DONE — VERIFIED)
- Executed static security & boundary audit across all `55` `/api/v1/*` route files (`1` public `/health` + `54` protected): `0` missing auth guards, `0` hardcoded secrets, sole `dangerouslySetInnerHTML` verified as static hardcoded `THEME_INIT_SCRIPT` (`apps/web/src/app/layout.tsx:49`).
- Exhaustive live `next start` sweep (port `3002`, cleaned up via `trap`): security headers (`CSP`, `COOP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`; no `X-Powered-By`), `22/22` pages HTTP `200`, `63/63` protected HTTP method+path handlers HTTP `401` unauthenticated, bogus worker bearer token HTTP `401`, and rate-limit burst on `POST /api/v1/airflow/sync` (`BURST_401=15`, `BURST_429=3`).
- Desktop (`1440×900`) and mobile (`390×844`) `playwright-cli` sweep (`0` console errors, `0` warnings). Caught and fixed mobile `Save Draft` right-edge clip on `/pipelines/designer` (`LayoutPrimitives.tsx` line 85: `shrink-0` → `min-w-0 max-w-full`), rebuilt, and re-verified `scrollWidth === clientWidth === 390` (`overflow: false`).
- All tests & builds green: `18/18` Next.js TS tests, `23/23` legacy TS tests, `33/33` Python tests, `web:lint` (TS `5.8.3`), `web:build`, legacy `compile_applet` & `lint_applet`, and legacy port `3000` (`200`/`200`).
- **Cutover Gate:** Ready for user-controlled staged cutover once `SECRET_ENCRYPTION_KEY`, `ETL_WORKER_API_TOKEN`, and desired external adapters are configured; legacy Vite + Express fallback remains preserved intact.

### Phase 7 — Production Readiness (Security Headers, Rate Limiting, Docker Compose, CI & OpenTelemetry) (DONE — VERIFIED)
- **Security Headers (`apps/web/next.config.ts`):** Added `Strict-Transport-Security`, `Cross-Origin-Resource-Policy: same-origin`, and `X-DNS-Prefetch-Control: off` alongside `CSP`, `COOP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and `poweredByHeader: false`.
- **Rate Limiting (`apps/web/src/server/security/rate-limit.ts` + `middleware.ts`):** Added `metrics` bucket (`60/m`), validated `x-forwarded-for` / `x-real-ip` client keys, bounded `RATE_LIMIT_MULTIPLIER` env override, structured JSON `api.rate_limited` warning logs, and W3C `traceparent` + `X-Request-Id` + `X-RateLimit-Bucket` header propagation.
- **OpenTelemetry (`apps/web/src/server/observability/*`, `instrumentation.ts`, `GET /api/v1/metrics`):** Zero-dependency W3C Trace Context propagation, OTLP/HTTP JSON trace exporter (`OTEL_EXPORTER_OTLP_ENDPOINT`), Next.js `register()` / `onRequestError()` hooks, secret-redacting structured JSON logger, and protected Prometheus scrape endpoint (`401` unauthenticated, `401` wrong token, `200` with valid worker token or `monitoring:read` actor).
- **Python ETL Worker Hardening (`etl_engine/app/config.py`, `main.py`, `observability.py`):** Added `ETL_ENV` support so missing `ETL_WORKER_API_TOKEN` fails closed (`503`) when `ETL_ENV=production`, plus stdlib W3C `traceparent` parsing, OTLP span builder, and secret-redacting JSON logs.
- **Collector, Compose & CI:** Added `infra/otel/otel-collector-config.yaml`, added `otel-collector` service + `no-new-privileges:true` + OTLP env wiring to root `docker-compose.yml` (`6` services), and expanded `.github/workflows/ci.yml` to validate Compose, Collector config, and the Next.js Docker image build.
- **Verification:** `23/23` Next.js TS tests, `23/23` legacy TS tests, `36/36` Python tests, `web:lint` (TS `5.8.3`), `web:build` (`22/22` pages + `56` route files / `55` protected), legacy `compile_applet` & `lint_applet`, live headers + `traceparent` round-trip + `/api/v1/metrics` auth checks, `/infrastructure` & `/overview` browser verification (`0` console errors), and legacy port `3000` (`200`/`200`).

### Option A — Incremental Hardening Inside Current AI Studio Runtime (Recommended for AI Studio Preview)
1. **Refactor & Decouple Boundaries**
   - Move `EXTRACTION_STRATEGIES` and shared contracts out of `src/server/domain/etl-logic.ts` into `src/shared/`.
   - Decompose `src/server/api/v1-router.ts` (1,853 lines) into framework-agnostic domain controllers/services (`src/server/modules/*`) so every endpoint is trivially mountable in either Express or Next.js Route Handlers.
2. **Security & Multi-Tenant Hardening**
   - Enforce server-side `tenant_users` membership scoping across all tenant-scoped GET/POST/PATCH/DELETE handlers (non-`platform_admin` users restricted to assigned tenants).
   - Fail fast in production if `SECRET_ENCRYPTION_KEY` is unset (no ephemeral key fallback when `NODE_ENV=production`).
   - Fail closed in `etl_engine/app/main.py` when `ETL_ENV=production` and `ETL_WORKER_API_TOKEN` is unset.
   - Add HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, CSP) and in-memory/Redis rate limiting middleware.
   - Replace hardcoded `avgFreshnessMinutes: 18` in `platform-repo.ts` with real timestamp computation from PostgreSQL `pipeline_executions` (or `null` when unavailable).
3. **Database Versioned Migrations (Additive Only)**
   - Generate baseline Drizzle SQL migration files into `drizzle/` matching the existing 16 tables without dropping or altering data.
   - Add optional normalized tables (`pipeline_schedules`, `execution_tasks`, `worker_registrations`, `data_quality_results`, `notifications`) as additive migrations.
4. **Missing Product Modules**
   - Add interactive Visual Pipeline Designer (node graph editor generating real pipeline metadata JSON).
   - Wire execution Cancel / Retry UI controls to backend + worker contract endpoints.
   - Add Tenant Edit dialog and user-to-tenant membership assignment UI.
   - Add root `docker-compose.yml` (PostgreSQL, ClickHouse, Redis, Python ETL worker, web Control Plane) and `.github/workflows/ci.yml` (TS tests, `tsc`, build, Python `unittest`, Docker build).
5. **URL Routing & Next.js Scaffold Export**
   - Add URL-synchronized routing (`history.pushState` / route definitions) mirroring target Next.js `(dashboard)` segments so the Next.js migration can be executed cleanly in a dedicated branch/repo audit step without breaking AI Studio preview.

### Option B — Direct In-Place Next.js App Router Migration
- Install `next` + remove/replace `vite` + `server.ts` in this applet.
- Risk: May break AI Studio's default dev/preview runtime assumptions (`vite.config.ts` asset copying, `metadata.json`, Cloud SQL env bootstrap, `/@vite/client` handling) and requires rewriting `package.json` scripts and client env var conventions (`VITE_*` → `NEXT_PUBLIC_*`).
- Recommended only if explicitly approved and backed by a GitHub checkpoint first.

## Verification Gates Per Phase
- `npx tsx --test` (all TS unit + tenant isolation + contract tests)
- `tsc --noEmit` & production build
- `python3 -m unittest discover -s etl_engine/tests`
- Browser visual inspection via `playwright-cli` at `1440×900` (EN LTR + FA RTL, light + dark)
- Zero unverified claims about live external databases/services
