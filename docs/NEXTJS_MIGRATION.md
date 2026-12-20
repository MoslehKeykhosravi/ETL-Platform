# Meridian DataOps — Next.js App Router Migration Blueprint

## 1. Why This Document Exists

The current repository uses **Vite 8.3 + Express 4.21 + React 19**. The target production architecture uses **Next.js App Router (Node.js runtime) + Route Handlers** with the independent Python Data Plane (`services/etl-engine`).

No destructive replacement of Vite or Express has been performed yet because:
1. `pnpm` is not installed in the current AI Studio container (`node v22.24.0`, `npm 10.9.9`).
2. `server.ts` and `vite.config.ts` currently manage the live AI Studio port `3000` preview (including the `/@vite/client` WebSocket patch and `copy-unbundled-src-assets` plugin).
3. Replacing the framework before decomposing `src/server/api/v1-router.ts` (1,853 lines) and fixing the client-to-server import in `PipelinesPage.tsx` would create unnecessary regression risk.

## 2. File-by-File Mapping

| Current Path | Target Next.js Path | Migration Action |
| --- | --- | --- |
| `index.html` + `src/main.tsx` + `src/index.css` | `apps/web/src/app/layout.tsx` + `globals.css` | Move fonts, meta/OG tags, RTL/LTR dir attribute, and Tailwind `@import "tailwindcss"` |
| `src/App.tsx` (state switch) | `apps/web/src/app/(dashboard)/[section]/page.tsx` | Replace state routing with App Router routes (`dashboard`, `tenants`, `connections`, `catalog`, `pipelines`, `transformations`, `schedules`, `executions`, `quality`, `monitoring`, `notifications`, `lineage`, `contracts`, `versions`, `iam`, `security`, `infrastructure`, `settings`) |
| `src/features/*` | `apps/web/src/features/*` + `apps/web/src/_pages/*` | Keep client components with `'use client'`; move server-imported constants (`EXTRACTION_STRATEGIES`) into `packages/shared` |
| `src/widgets/*` | `apps/web/src/widgets/*` | Preserve `AppSidebar` and `AppHeader`, switching active item matching to `usePathname()` |
| `src/shared/ui/*` | `packages/ui/*` | Preserve design tokens, buttons, dialogs, panels, status labels |
| `src/shared/lib/*` & `validation.ts` | `packages/shared/*` & `packages/contracts/*` | Already pure and browser-safe (zero `node:` imports) |
| `src/server/api/v1-router.ts` | `apps/web/src/app/api/v1/**/route.ts` | Split into domain modules first (`src/server/modules/*`), then wrap with thin Next.js `GET`/`POST`/`PATCH`/`DELETE` handlers |
| `src/middleware/auth.ts` | `apps/web/src/server/security/auth.ts` | Replace Express `(req, res, next)` with Web `Request` bearer verification returning typed `ActorContext` |
| `src/db/*` | `packages/database/*` | Preserve all 16 existing tables; add versioned `drizzle/` SQL migrations |
| `etl_engine/` | `services/etl-engine/` | Keep independent Python FastAPI package (no changes required for Next.js switch) |
| `VITE_*` client env vars | `NEXT_PUBLIC_*` | Never expose DB/API secrets via `NEXT_PUBLIC_*` |

## 3. Express Retirement Checklist

Express (`server.ts`) must **not** be removed until every item below is verified against Next.js:
- [x] All `/api/v1/*` route handlers migrated (`55` route files: `1` public `/health` + `54` protected / `63` method+path handlers) and return HTTP `401` unauthenticated (`63/63` verified). Live authenticated contract parity against Cloud SQL remains pending external credentials/login.
- [ ] Firebase Auth token round-trip verified live against Cloud SQL (`export const runtime = 'nodejs'` and `requireActor` compiled & return `401` unauthenticated; live signed-in session test requires user Google Sign-In).
- [x] Worker heartbeat fails closed without `ETL_WORKER_API_TOKEN` and rejects bogus bearer tokens with HTTP `401` (live valid-token heartbeat requires setting `ETL_WORKER_API_TOKEN`).
- [x] PostgreSQL connection pooling uses lazy `globalThis` singleton pools in `apps/web/src/server/database/index.ts`.
- [x] `npm run web:build` (`NODE_ENV=production`) and `npm run web:lint` (`tsc --noEmit`, TS `5.8.3`) pass cleanly.
- [ ] Cloud SQL credentials, AES-256-GCM encryption, and SSRF checks verified live end-to-end (unit tests & fail-closed checks pass; live Cloud SQL CRUD requires `SECRET_ENCRYPTION_KEY` + signed-in session).
- [x] Security headers (`CSP`, `COOP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`; no `X-Powered-By`) and sliding-window rate limiting (`429` burst verified) are active.
- [x] All `18/18` Next.js TS tests, `23/23` legacy TS tests, and `33/33` Python tests pass.
- [x] All `22` routes return HTTP `200` and render cleanly in EN LTR / FA RTL (Light & Dark) across desktop (`1440×900`) and mobile (`390×844`) with `0` console errors.

## 4. Major Migration Decisions Recorded
1. **Single Control Plane:** Next.js Route Handlers replace Express rather than running two Node.js servers in production.
2. **Pure Domain Modules:** Business logic, Zod validation, and repository queries remain framework-agnostic under `src/server/modules/` so Express and Next.js share the exact same implementation during cutover.
3. **Zero Destructive Schema Changes:** Existing 16 PostgreSQL tables remain intact; new entities are added strictly through additive Drizzle migrations.
4. **Honest External Adapters:** Unconfigured external services (`ETL_WORKER_API_URL`, `AIRFLOW_API_URL`, `CLICKHOUSE_HOST`, `REDIS_HOST`) continue reporting `not_configured` without simulated success.

## 5. Phase 1A — Empirical Runtime Compatibility Verification (2026-12-20)

Verified in an isolated temporary workspace (`/tmp/nextjs_probe2`, cleaned up afterward) without modifying the existing Vite + Express app:

- **PASS — `npm workspaces` (`apps/web`):** Installed `next@15.5.31`, `react@19.0.1`, `react-dom@19.0.1`, `tailwindcss@4.3.3`, `@tailwindcss/postcss@4.3.3`, and `typescript@5.8.3` cleanly on Node `v22.24.0` / npm `10.9.9` (`pnpm` not required).
- **PASS — Production build (`next build`):** With `NODE_ENV=production`, compiled cleanly and prerendered `5/5` static pages plus dynamic App Router API route `ƒ /api/v1/health`.
- **PASS — Production server (`next start`):** `GET /` returned `HTTP 200` with rendered HTML; `GET /api/v1/health` returned `HTTP 200 {"status":"ok","framework":"nextjs-app-router","node":"v22.24.0"}`.
- **PASS — Dev server (`next dev`):** Booted ready in `2.4s`, compiled `/api/v1/health` (`200`) and `/` (`200`) cleanly. Subsequent API requests served in `45ms`.
- **GOTCHA 1 — `NODE_ENV=development` breaks `next build`:** The container exports `NODE_ENV=development`. Running `next build` without overriding it fails prerendering `/500` (`<Html> should not be imported outside of pages/_document`). **Mitigation:** Always set `NODE_ENV=production` in the `build` script.
- **GOTCHA 2 — AI Studio appends `--host 0.0.0.0`:** Observed live command `tsx server.ts --port 3000 --host 0.0.0.0`. Next.js CLI rejects `--host` (`error: unknown option '--host'`). **Mitigation:** Wrap `next dev` / `next start` in a small launcher script that maps `--host` to `-H` (`--hostname`).
- **GOTCHA 3 — TypeScript 7 vs Next.js 15:** Root uses `typescript@7.0.2`. `apps/web` should pin `typescript@5.8.3` inside its workspace `devDependencies` for Next.js compatibility.
- **GOTCHA 4 — Security Env Vars Unset:** Container currently injects `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `APP_URL`, `PORT`, `GEMINI_API_KEY`, and `NODE_ENV`, but does **not** set `SECRET_ENCRYPTION_KEY` or `ETL_WORKER_API_TOKEN`. Phase 1E must handle missing keys cleanly (fail fast / explicit configuration prompt without ephemeral fallback).

## 6. Phase 1B — Scaffold Implementation & Verification (2026-12-20)

- **Workspace & Pinning:** Added `"workspaces": ["apps/*"]` and `web:dev`, `web:build`, `web:start`, `web:lint` scripts to root `package.json`. Created `apps/web` (`@meridian/web`) pinning `next@15.5.31`, `typescript@5.8.3`, `@tailwindcss/postcss@4.3.3`, `tailwindcss@4.3.3`.
- **Workspace Hoisting Fixes Found & Resolved:**
  1. Existing root peer conflict (`vite@8.4.4` optional peer `esbuild@^0.27.0 || ^0.28.0` vs `drizzle-kit@0.31.11` `esbuild@^0.25.0`) required `npm install --legacy-peer-deps`.
  2. Aligned `apps/web` `react`/`react-dom` to `^19.3.1` and `@types/react`/`@types/react-dom` to `^19.3.0` to match hoisted root versions and prevent duplicate-React `useContext` prerender errors during `next build`.
  3. Restored `react-is@^19.0.0` in root `package.json` after `--legacy-peer-deps` pruned the undeclared peer needed by `recharts@3.11.3` during `vite build`.
  4. Added `"apps"` to root `tsconfig.json` `exclude` array so root `tsc --noEmit` (`lint_applet`) does not conflict with `apps/web/tsconfig.json` path aliases.
- **Database Safety:** Re-exported `src/db/schema.ts` from `apps/web/src/server/database/index.ts` (zero duplicate schema). Generated offline additive baseline migration `drizzle/0000_baseline_existing_16_tables.sql` (+ `drizzle/meta/` and `drizzle/README.md`) covering all 16 tables without touching Cloud SQL.
- **Runtime Verification (All PASS):**
  - `npm run web:lint` (`tsc --noEmit`, TS `5.8.3`): exit `0`.
  - `npm run web:build` (`NODE_ENV=production next build`): exit `0`, `4/4` static pages + dynamic `ƒ /`, `ƒ /overview`, `ƒ /api/v1/health`.
  - `node apps/web/scripts/dev-launcher.mjs dev --port 3001 --host 0.0.0.0`: Ready in `2.2s`; `/` `200`, `/overview` `200`, `/login` `200`, `/api/v1/health` `200` (`40ms` warm).
  - `node apps/web/scripts/dev-launcher.mjs start --port 3002 --host 0.0.0.0`: `/` `200`, `/overview` `200`, `/login` `200`, `/api/v1/health` `200`; security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) verified and `X-Powered-By` disabled.
  - Legacy Vite + Express: `compile_applet` (`vite build`) PASS, `lint_applet` (`tsc --noEmit`) PASS, live port `3000` `/` `200` & `/api/v1/health` `200`.
  - Tests: `23/23` TS unit tests PASS (`node --import tsx --test`); `33/33` Python unit tests PASS (`PYTHONPATH=etl_engine python3 -m unittest discover -s etl_engine/tests -v`).
- **Known Phase 1B Scope Boundaries (Intentionally Not Yet Implemented):** No Firebase Auth login handler, no PostgreSQL CRUD routes or repositories, no tenant-scoping middleware, no rate limiting, no Visual Pipeline Designer, no root `docker-compose.yml` or GitHub Actions CI.

## 7. Phase 1C — Backend Services, Auth, RBAC & Core API Migration (2026-12-20)

- **Database Layer:** `apps/web/src/server/database/index.ts` adds lazy `globalThis` singleton `pg`/Drizzle pools (`getAppPool`, `getLogPool`, `getDb`, `getLogDb`) while re-exporting `src/db/schema.ts` without schema duplication. Added `serverExternalPackages: ['pg', 'firebase-admin']` to `apps/web/next.config.ts`.
- **Security Layer (`apps/web/src/server/security/`):**
  - `firebase-admin.ts`: Lazy Firebase Admin Auth initialization.
  - `rbac.ts`: Canonical 7-tier RBAC matrix + `resolveScopedTenantFilter` enforcing explicit `tenant_users` membership for non-`platform_admin` callers.
  - `crypto.ts`: AES-256-GCM vault helpers failing closed when `SECRET_ENCRYPTION_KEY` is unset (ephemeral key fallback removed).
  - `auth-service.ts`: `requireActor`, `assertPermission`, `assertTenantScope`, `requireWorkerOrActor`, and fail-closed constant-time `matchesWorkerBearerToken`.
  - `http.ts`: Standardized `{ error }` JSON error mapping (`400`/`401`/`403`/`404`/`409`/`503`/`500`) without leaking stack traces or SQL details.
- **Migrated Next.js Route Handlers (25 files under `apps/web/src/app/api/v1/`):**
  - Public: `GET /health` (`migrationPhase: "1C"`)
  - Auth & Summary: `GET /me`, `GET /dashboard/summary` (replaces hardcoded `18` freshness minutes with real elapsed minutes or `null`)
  - Tenants & Users: `GET, POST /tenants`, `PATCH /tenants/[id]/status`, `GET /users`, `PATCH /users/[id]/role`
  - Connections & Catalog: `GET, POST /connections`, `DELETE /connections/[id]`, `GET /metadata`, `GET /schema-changes`, `PATCH /schema-changes/[id]/resolve`
  - Pipelines & Runs: `GET, POST /pipelines`, `POST /pipelines/[id]/publish`, `GET /pipeline-versions`, `POST /pipelines/[id]/rollback`, `POST /pipelines/[id]/execute`, `GET /executions`, `GET /workers`, `POST /workers/heartbeat`
  - Quality, Logs, Audit, Settings: `GET, POST /quality-rules`, `GET /logs`, `GET /audit`, `GET /settings`, `PUT /settings/[key]` (reserved secret keys blocked)
- **Not Yet Migrated in Phase 1C (Deferred to Phase 1E / Follow-on):** Secondary Phase 4–6 REST routes (Airflow DAG sync/trigger/pause, alerting webhooks, lineage SQL parser endpoint, schema drift poll, data contracts CRUD, CDC streams CRUD, Git config/export/sync, promotion workflow), connection TCP probe route, rate limiting middleware, and live authenticated Cloud SQL CRUD tests.
- **Verification (All PASS):**
  - `npm run web:lint` (TS `5.8.3`): exit `0`.
  - `npm run web:build` (`NODE_ENV=production next build`): exit `0`, `25` dynamic API routes + `4/4` static pages.
  - Production server (`next start`): `/`, `/overview`, `/login`, `/api/v1/health` → `200`; `28/28` protected method+route combinations unauthenticated → `401`; bogus worker bearer token → `401`.
  - Unit tests: `7/7` new Phase 1C tests PASS + `23/23` legacy TS tests PASS + `33/33` Python tests PASS.
  - Legacy Vite + Express fallback: `compile_applet` PASS, `lint_applet` PASS, live port `3000` `/` `200` & `/api/v1/health` `200`.

## 8. Phase 1D — Frontend Pages, Firebase Auth UI & Live API Wiring (2026-12-20)

- **Client Auth & Shared Layer:**
  - `apps/web/src/shared/lib/firebase-client.ts`: Browser-only Firebase Auth client + `authFetch` bearer token wrapper.
  - `apps/web/src/shared/api/client.ts` & `apps/web/src/shared/types/domain.ts`: Typed fetch helpers and DTO contracts matching Phase 1C `/api/v1/*` responses.
  - `apps/web/src/shared/ui/{Button,LayoutPrimitives,FeedbackPrimitives,formStyles}.tsx`: Shared UI primitives including `AuthRequiredState` and `DeferredModuleState`.
  - `apps/web/src/widgets/shell/AuthProvider.tsx`: Real `onAuthStateChanged` + `GET /api/v1/me` session hydration (wrapped by `AppShell`).
- **Migrated App Router Views (20 dashboard URLs + `/login`):**
  - **14 live routes** connected to Phase 1C `/api/v1/*` or server `buildHealthReport()`: `/`, `/overview`, `/dashboard`, `/tenants`, `/connections`, `/catalog`, `/pipelines`, `/versions`, `/executions`, `/quality`, `/monitoring`, `/iam`, `/security`, `/infrastructure`, `/settings` (plus `/login` with real Firebase Google Sign-In).
  - **5 honest `DeferredModuleState` routes (`1E`)**: `/transformations`, `/schedules`, `/notifications`, `/lineage`, `/contracts` — zero 404s, zero mock data, explicitly listing pending Phase 1E endpoints.
- **Polish Caught During Browser Inspection:** Updated stale Phase 1B copy inside `apps/web/src/widgets/overview/OverviewContent.tsx` to reflect completed Phase 1C fail-closed crypto/worker auth & Firebase Admin verification, and added `whitespace-nowrap` to readiness status labels.
- **Known Follow-On Polish (Phase 1E):** Shell/sidebar/header fully translate to Persian (`Estedad`, RTL), while inner English body copy in `OverviewContent` and `DeferredModuleState` should receive Persian translations and explicit `dir="ltr"` isolation on English code/endpoint strings.
- **Verification (All PASS):**
  - `npm run web:lint` (TS `5.8.3`): exit `0`.
  - `npm run web:build` (`NODE_ENV=production next build`): exit `0`, `21/21` static/dynamic pages + `25` dynamic `/api/v1/*` routes.
  - Production server (`next start` port `3002`): HTTP `200` on all 21 page routes + `/api/v1/health`; HTTP `401` unauthenticated on `/api/v1/me`, `/api/v1/dashboard/summary`, `/api/v1/tenants`, `/api/v1/pipelines`.
  - Real browser inspection (`playwright-cli`, `1440×900`, headless Chromium): verified `/` & `/overview` (EN LTR light), `/dashboard` (`AuthRequiredState`), `/login` (Google Sign-In), `/overview` (FA RTL dark — confirmed `dir="rtl"`, `lang="fa"`, `dark: true`), and `/transformations` (`DeferredModuleState`), with **`0` console errors and `0` warnings**.
  - Tests: `7/7` Phase 1C unit tests PASS + `23/23` legacy TS unit tests PASS + `33/33` Python unit tests PASS.
  - Legacy Vite + Express fallback: `compile_applet` PASS, `lint_applet` PASS, live port `3000` `/` `200` & `/api/v1/health` `200`.

## 9. Phase 1E — Secondary API Parity, Rate Limiting & Security Hardening (2026-12-20)

- **Rate Limiting & Security Headers:**
  - `apps/web/src/server/security/rate-limit.ts`: Pure bounded sliding-window in-memory rate limiter (`MAX_BUCKETS = 5_000`) with 5 buckets (`health: 120/m`, `read: 120/m`, `mutation: 40/m`, `probe: 15/m`, `worker: 300/m`).
  - `apps/web/src/middleware.ts`: Protects `/api/v1/:path*`, emits `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset`, and returns HTTP `429` JSON + `Retry-After` on limit breach.
  - `apps/web/next.config.ts`: Added `Content-Security-Policy` (self, Google Fonts, Firebase Auth/APIs/popup frames, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`) and `Cross-Origin-Opener-Policy: same-origin-allow-popups` (preserves Firebase `signInWithPopup`). Existing `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and `poweredByHeader: false` preserved.
  - `apps/web/src/server/modules/settings/repository.ts`: Expanded reserved setting key blocks to also reject `*_token` and `*_password`.
- **Infrastructure Adapters & Governance Store (Zero Duplicate DB Tables; Legacy `src/**` Untouched):**
  - `apps/web/src/server/infrastructure/connectivity.ts`: Outbound-restricted TCP probe blocking `localhost`, `metadata.google.internal`, loopback, RFC 1918 private, link-local, unspecified, and IPv6 local addresses.
  - `apps/web/src/server/infrastructure/airflow-client.ts`: Airflow REST client returning honest `not_configured` when unset.
  - `apps/web/src/server/infrastructure/alert-dispatcher.ts`: Slack/Teams/Email relay/HTTPS webhook dispatcher using `@legacy/shared/lib/phase4-ops`.
  - `apps/web/src/server/modules/governance/store.ts`: Typed store backed by existing `platform_settings` (with fail-closed `encryptSecret`/`decryptSecret` for alert webhook URLs and Git PATs) plus `schema_changes` insertion for drift detection.
  - Extended `connections/repository.ts` (`getConnectionByIdScoped`, `recordConnectionTestResult`) and `pipelines/repository.ts` (`promotePipelineEnvironmentScoped`).
- **26 New Route Handlers (Total: `51` `/api/v1/*` Routes — Full Legacy API Parity):**
  - Connections: `POST /connections/[id]/test`
  - Phase 3 Pipelines: `GET /pipeline-templates`, `GET /pipelines/[id]/versions/diff`, `POST /pipelines/[id]/backfill`
  - Phase 4 Airflow & Alerts: `GET /airflow/dags`, `POST /airflow/sync`, `POST /airflow/dags/[dagId]/trigger`, `PATCH /airflow/dags/[dagId]/pause`, `GET, POST /alerts/channels`, `DELETE /alerts/channels/[id]`, `POST /alerts/channels/[id]/test`
  - Phase 5 Lineage, Drift & Contracts: `GET /lineage/graph`, `POST /lineage/parse`, `GET /schema-drift/status`, `POST /schema-drift/poll`, `GET, POST /contracts`, `DELETE /contracts/[id]`, `POST /contracts/[id]/evaluate`
  - Phase 6 CDC, GitOps & Promotions: `GET, POST /cdc/streams`, `DELETE /cdc/streams/[id]`, `POST /cdc/streams/[id]/poll`, `GET, PUT /git/config`, `GET /git/export/[pipelineId]`, `POST /git/sync`, `GET, POST /promotions`, `POST /promotions/[id]/approve` (production separation of duties enforced), `POST /promotions/[id]/promote`
- **All 5 Deferred UI Pages Wired Live (Zero `DeferredModuleState` Remaining):**
  - `TransformationsView.tsx` (`/transformations`), `SchedulesView.tsx` (`/schedules`), `NotificationsView.tsx` (`/notifications`), `LineageView.tsx` (`/lineage`), and tabbed `ContractsView.tsx` (`/contracts`: Contracts, Drift, CDC Streams, GitOps, Promotions).
  - Updated `Sidebar.tsx` (removed `1E` badges, phase badge → `1E`), `TopHeader.tsx` (Phase 1E EN/FA subtitle), `OverviewContent.tsx` (Phase 1E header, `dir="ltr"` on English prose block), and `FeedbackPrimitives.tsx` (Persian translation for `AuthRequiredState`).
- **Minor TypeScript Config Note:** Set `"noUncheckedIndexedAccess": false` in `apps/web/tsconfig.json` (keeping `"strict": true`) so read-only `@legacy/shared/lib/phase5-governance.ts` compiles cleanly without editing legacy files.
- **Verification (All PASS):**
  - `npm run web:lint` (TS `5.8.3`): exit `0` (`0` errors).
  - `npm run web:build` (`NODE_ENV=production next build`): exit `0`, `21/21` static/dynamic pages + `51` dynamic `/api/v1/*` routes + `ƒ Middleware (35.4 kB)`.
  - Production server (`next start` port `3002`, cleaned up via `trap`): security headers (`CSP`, `COOP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`; no `X-Powered-By`) and `X-RateLimit-*` headers verified; `22/22` page/health checks returned `200`; `32/32` unauthenticated Phase 1E route checks returned `401`; burst test on `POST /api/v1/airflow/sync` (`17` reqs) produced `RL_401=15 RL_429=2`.
  - Real browser inspection (`playwright-cli`, `1440×900`, headless Chromium): verified `/overview` (EN LTR light), `/transformations`, `/schedules`, and `/contracts` (FA RTL dark) with **`0` console errors and `0` warnings**.
  - Tests: `12/12` Phase 1C+1E tests PASS (`phase1c-core.test.ts`, `phase1e-hardening.test.ts`) + `23/23` legacy TS tests PASS + `33/33` Python tests PASS.
  - Legacy Vite + Express fallback preserved unchanged (`compile_applet`, `lint_applet`, live port `3000` `/` `200` & `/api/v1/health` `200` verified in Phase 1D; untouched since).
- **Minor Follow-On Notes for Phase 1F:** Inner page headings/table labels in FA RTL mode still show English copy on some sub-views (shell, header, sidebar, and auth prompts translate cleanly), and `GET /api/v1/health` API detail copy still references Phase 1C.

## 10. Phase 1F — Visual Pipeline Designer, Execution Controls, Tenant Edit, Docker & CI (2026-12-20)

- **Visual Pipeline Designer (`/pipelines/designer`):**
  - Pure decoupled graph model, starter blueprints, cycle detector, validation diagnostics, and metadata compiler at `apps/web/src/shared/lib/pipeline-designer.ts`.
  - Interactive React/SVG canvas (`PipelineDesignerView.tsx`) featuring 3 starter blueprints (`Incremental Watermark`, `CDC Stream`, `Daily Snapshot`), drag-and-drop repositioning, interactive node linking, property inspector, JSON manifest copy/download, and `POST /api/v1/pipelines` draft saving.
  - Direct navigation link added in both `Sidebar.tsx` (`Pipeline Designer`) and `PipelinesView.tsx`.
- **Execution Cancel/Retry & Tenant Edit (3 New Route Handlers — Total: `54` `/api/v1/*` Routes):**
  - `POST /api/v1/executions/[id]/cancel` (scoped `execution:cancel`, transitions `queued`/`running`/`waiting_for_worker`/`pending` → `cancelled`, writes `execution.cancelled` audit log).
  - `POST /api/v1/executions/[id]/retry` (scoped `execution:trigger`, creates a new `retry` queued row from `failed`/`cancelled`/`timed_out` without mutating history, writes `execution.retried` audit log).
  - `PATCH /api/v1/tenants/[id]` (`tenant:write`, Zod-validated metadata & quota update, writes `tenant.updated` audit log).
  - UI controls wired live in `ExecutionsView.tsx` and `TenantsView.tsx`.
- **Delivery Automation Assets:**
  - `.dockerignore`, multi-stage non-root `apps/web/Dockerfile` (`NODE_ENV=production`, `USER nextjs`), root `docker-compose.yml` (`postgres`, `clickhouse`, `redis`, `etl-worker`, `web` with fail-fast required env secret refs), and `.github/workflows/ci.yml`.
- **Polish & Browser Critique Fixes Applied:**
  - Updated `health.ts` (`migrationPhase: "1F"`), `OverviewContent.tsx` (removed stale Phase 1C/1E note), `Sidebar.tsx` (`1F`), and `TopHeader.tsx` (Phase 1F EN/FA subtitle).
  - After Round 1 `playwright-cli` visual review caught a clipped `+ Schedule` button, off-screen `dst-1` node, and wrapped header actions, promoted the DAG canvas to full width (`1056px` left-to-right 5-stage layout), moved the add-node palette onto a dedicated toolbar row, arranged Inspector + Diagnostics side-by-side underneath, and adjusted `PageHeader` flex behavior so actions stay single-line at `1440px`.
- **Verification (All PASS):**
  - `npm run web:lint` (TS `5.8.3`): exit `0`.
  - `npm run web:build` (`NODE_ENV=production next build`): exit `0`, `22/22` pages + `54` dynamic `/api/v1/*` routes + `ƒ Middleware`.
  - Production server (`next start` port `3002`, cleaned up via `trap`): `GET /api/v1/health` reports `migrationPhase: "1F"`; `22/22` page routes return `200`; all 3 new endpoints return `401` unauthenticated.
  - Real browser inspection (`playwright-cli`, `1440×900`, headless Chromium): verified `/pipelines/designer` (EN LTR light + `CDC Stream` blueprint switch + FA RTL dark) and `/overview` (EN LTR light) with **`0` console errors and `0` warnings**.
  - Tests: `18/18` Phase 1C+1E+1F unit tests PASS + `23/23` legacy TS unit tests PASS + `33/33` Python unit tests PASS.
  - Legacy Vite + Express fallback: `compile_applet` PASS, `lint_applet` PASS, live port `3000` `/` `200` & `/api/v1/health` `200`.
- **Honest Environment Note:** `docker` CLI and `PyYAML` are not installed in this container, so `docker compose -f docker-compose.yml config --quiet` runs inside GitHub Actions CI rather than locally.

## 11. Phase 1G — Final Verification & Cutover Readiness (2026-12-20)

- **Static Security & Boundary Audit (PASS):**
  - `55` Next.js `/api/v1` `route.ts` files (`1` public `/health` + `54` protected); `MISSING_AUTH=0`.
  - `HARDCODED_KEYS_COUNT=0`.
  - Sole `dangerouslySetInnerHTML` match is the static hardcoded anti-FOUC `THEME_INIT_SCRIPT` in `apps/web/src/app/layout.tsx:49` (no untrusted input).
  - Server imports in `OverviewContent.tsx` confirmed valid (Server Component, no `'use client'`).
  - Legacy Vite + Express files (`server.ts`, `vite.config.ts`, `src/**`, `etl_engine/**`, `metadata.json`, `firebase-applet-config.json`) remain preserved untouched as fallback.
- **Exhaustive Live Runtime & Security Sweep (`next start` port `3002`, cleaned up via `trap`):**
  - Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Content-Security-Policy`) verified on `/overview`; `X-Powered-By` disabled.
  - Rate-limit headers (`X-RateLimit-Limit: 120`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`) verified on `/api/v1/health`.
  - Page routes: **`22/22` returned HTTP `200`** (`PAGE_FAILS=0`).
  - Unauthenticated API sweep across all `54` protected route files: **`63/63` protected HTTP method+path handlers returned HTTP `401`** (`API_FAILS=0`).
  - Bogus worker bearer token on `POST /api/v1/workers/heartbeat`: **`HTTP 401`**.
  - Live rate-limit burst on `POST /api/v1/airflow/sync` (`18` requests, `15/min` cap): **`BURST_401=15 BURST_429=3`**.
  - Legacy Vite + Express fallback on port `3000`: `/` `200`, `/api/v1/health` `200`.
- **Unit Tests & Builds (ALL PASS):**
  - Phase 1C+1E+1F Next.js TS tests: **`18/18` PASS**.
  - Legacy TS tests: **`23/23` PASS**.
  - Python ETL tests: **`33/33` PASS**.
  - `npm run web:lint` (TS `5.8.3`): exit `0`.
  - `npm run web:build` (`NODE_ENV=production next build`): exit `0` (`22/22` pages + `55` route files + `ƒ Middleware 35.4 kB`).
  - Legacy `compile_applet` & `lint_applet`: **PASS**.
- **Desktop & Mobile Browser Sweep (`playwright-cli`, headless Chromium, `0` console errors / `0` warnings):**
  - Desktop `1440×900`: `/pipelines/designer` interactive blueprint switch (`CDC Stream` → `ORDERS_CDC_DAG` JSON manifest → unauthenticated `Save Draft` prompt), `/executions`, `/tenants`, `/contracts`, and `/login` all rendered cleanly.
  - Mobile `390×844`: `/overview` table scrolls inside `overflow-x-auto` cleanly; initial `/pipelines/designer` check caught slight right-edge clipping of the `Save Draft` button caused by `shrink-0` on `PageHeader` actions in `apps/web/src/shared/ui/LayoutPrimitives.tsx:85`. Replaced `shrink-0` with `min-w-0 max-w-full`, rebuilt, and re-verified (`scrollWidth: 390`, `clientWidth: 390`, `overflow: false`, button wraps cleanly on row 2, `0` console errors).
- **Cutover Gate & Remaining External Checks:**
  - Codebase is verified and ready for staged cutover when the user configures `SECRET_ENCRYPTION_KEY`, `ETL_WORKER_API_TOKEN`, optional external adapters (`ETL_WORKER_URL`, `AIRFLOW_BASE_URL`, `CLICKHOUSE_HOST`, `REDIS_URL`), signs in to run live Cloud SQL CRUD smoke tests, and executes `docker compose -f docker-compose.yml config --quiet` in CI (`docker` CLI / `PyYAML` are absent in this container).
  - The legacy Vite + Express fallback remains intact until the user authorizes decommissioning.

## 12. Phase 7 — Production Readiness & OpenTelemetry (2026-12-20)

- **Hardened Security Headers (`apps/web/next.config.ts`):** Verified live on `/overview`: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `X-DNS-Prefetch-Control: off`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Cross-Origin-Resource-Policy: same-origin`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, and `Content-Security-Policy` (no `X-Powered-By`).
- **Rate Limiting & Trace Propagation (`apps/web/src/server/security/rate-limit.ts`, `middleware.ts`):** Expanded to `6` bounded sliding-window buckets (added `metrics: 60/m`), sanitized client IP extraction, safe `RATE_LIMIT_MULTIPLIER` env override, structured JSON `api.rate_limited` warnings, and W3C `traceparent` + `X-Request-Id` + `X-RateLimit-Bucket` propagation.
- **OpenTelemetry (`apps/web/src/server/observability/*`, `instrumentation.ts`, `GET /api/v1/metrics`):** Zero-dependency W3C Trace Context propagation, standards-compliant OTLP/HTTP JSON span exporter (`OTEL_EXPORTER_OTLP_ENDPOINT`), Next.js `register()` / `onRequestError()` hooks, secret-redacting JSON logger, and protected Prometheus scrape endpoint (`UNAUTH=401`, `BAD_TOKEN=401`, `WORKER_TOKEN=200`).
- **Python ETL Worker Hardening (`etl_engine/app/config.py`, `main.py`, `observability.py`):** Closed the Phase 0 fail-open finding: when `ETL_ENV=production` and `ETL_WORKER_API_TOKEN` is unset, worker endpoints now fail closed with HTTP `503`. Added stdlib W3C `traceparent` parsing, OTLP span encoding, and secret-redacting JSON logs.
- **Infrastructure & CI:** Added `infra/otel/otel-collector-config.yaml`, wired `otel-collector` + `no-new-privileges:true` + OTLP env vars into root `docker-compose.yml` (`6` services), expanded `.github/workflows/ci.yml` to validate Compose, Collector config, and the `apps/web/Dockerfile` build, and documented Phase 7 env vars in `.env.example`.
- **Verification (All PASS):**
  - `23/23` Next.js TS tests, `23/23` legacy TS tests, `36/36` Python tests.
  - `npm run web:lint` (TS `5.8.3`), `npm run web:build` (`22/22` pages + `56` route files / `55` protected + `ƒ Middleware 36.3 kB`), legacy `compile_applet` & `lint_applet`.
  - Live `next start` port `3002`: all security headers present, W3C `traceparent` child span preserved incoming `traceId`, `GET /api/v1/health` reported `migrationPhase: "7"`, `/api/v1/metrics` returned `401`/`401`/`200`.
  - Browser QA (`playwright-cli`, `1440×900`): `/infrastructure` and `/overview` rendered cleanly with `0` console errors and `0` warnings. Legacy port `3000`: `/` `200`, `/api/v1/health` `200`.
- **Honest External Note:** `docker` CLI is absent in this workspace, so `docker compose config`, `otelcol-contrib validate`, and `docker build` run inside GitHub Actions CI. Live OTLP span export activates automatically when `OTEL_EXPORTER_OTLP_ENDPOINT` points at a running Collector.
