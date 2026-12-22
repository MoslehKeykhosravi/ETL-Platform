# Legacy Express Control Plane Migration & Retirement Plan

## 1. Canonical Runtime Decision
- **Canonical Control Plane**: `apps/web/` (Next.js 15 App Router, 77 API route handlers, deployed by `docker-compose.yml` and CI).
- **Canonical Data Plane**: `etl_engine/` (FastAPI + Polars/PyArrow/ADBC/ClickHouse).
- **Legacy Fallback**: Root `server.ts` + `src/` (Express + Vite 8 + React 19). Retained temporarily for preview compatibility while progressively retiring duplicated routes.

## 2. Hardening Completed During Transition
- `v1Router.use(requireAuth)` now executes **before** mounting `enterpriseRouter` and `phase11Router`; both child routers also register `requireAuth` defensively.
- All 25 `enterpriseRouter` routes, all 14 `phase11Router` routes, and core `v1Router` tenant-owned routes enforce RBAC (`authorize` / `checkPermissionOrDeny`) and `tenantUsers` scoping via `src/server/middleware/tenant-scope.ts`.
- `src/server/infrastructure/crypto.ts` supports multi-version AES-256-GCM key rotation matching `apps/web/`.
- `src/server/infrastructure/connectivity.ts` enforces IPv4-mapped IPv6, link-local, metadata, and DNS pre-resolution checks matching `apps/web/`.
- Legacy quarantine reprocessing (`enterprise-repo.ts`) no longer fakes `resolved` without confirmed worker execution.

## 3. Exact Retirement Criteria
Legacy `server.ts` / `src/server/` may be deleted only after ALL of the following pass:
1. Root `npm run dev` / `npm run start` (or workspace config) launches `apps/web/` directly.
2. Live PostgreSQL 16 + Python worker integration tests confirm parity for connections, visual DAG designer, schedules, executions, checkpoints, quarantine reprocessing, schema evolution, quotas, lineage, and audit logs.
3. No external clients or preview runners call Express-only paths (`/api/v1/phase11/*` aliases consolidated under `/api/v1/*`).
4. Shared domain code (`src/db/schema.ts`, `src/shared/lib/validation.ts`) is moved into a dedicated workspace package or retained strictly as library-only code.
