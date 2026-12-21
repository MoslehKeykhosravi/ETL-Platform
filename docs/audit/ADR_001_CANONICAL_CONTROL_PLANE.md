# ADR-001: Canonical Control Plane — Next.js 15 App Router (`apps/web/`)

- **Status**: Accepted
- **Date**: 2026-12-21
- **Decision**: Adopt **`apps/web/` (Next.js 15 App Router)** as the **single canonical control plane** for Meridian DataOps (`ETL-Platform`), paired with the decoupled **Python ETL Data Plane (`etl_engine/`)**.

## Context
The repository previously evolved two competing control planes:
1. Root Express + Vite (`server.ts`, `src/`): broadened feature surface (Enterprise DAG, Quarantine, Runtime, Phase 11) but lacked `tenant_users` scoping, fail-closed crypto, and RBAC on GET routes.
2. `apps/web/` (Next.js 15): already deployed by root `docker-compose.yml`, enforces `tenant_users` scoping and fail-closed `SECRET_ENCRYPTION_KEY`, and already re-exports the single-source-of-truth Drizzle schema (`@legacy/db/schema`).

## Decision Drivers
- Mandatory SSR/Next.js deployment via `apps/web/Dockerfile` and `docker-compose.yml`.
- Preserve strong multi-tenant isolation (`tenant_users`), fail-closed encryption, rate limiting, and OpenTelemetry tracing already built into `apps/web/`.
- Reuse `src/db/schema.ts` as the single schema source of truth with zero duplicate table definitions.
- Keep `server.ts` / `src/` as a read-only legacy preview fallback until AI Studio runtime switches to `apps/web/`, while immediately removing critical vulnerabilities (hardcoded admin email, first-user auto-admin, ephemeral encryption key, and `secretRefKey` leakage) from both trees.

## Consequences
- All new Enterprise & Phase 11 control-plane APIs, repositories, worker dispatch (`ExecutionSpecV2`), immutable pipeline snapshots, and tenant-scoped governance tables are implemented in `apps/web/`.
- `docker-compose.yml`, `.env.example`, and `apps/web/` standardize on `ETL_WORKER_API_URL` and `AIRFLOW_API_URL` (with backwards-compatible fallback reading of `ETL_WORKER_URL` and `AIRFLOW_BASE_URL`).
- CI runs all `apps/web/` tests, all 8 legacy TS tests, and all Python data-plane tests.
