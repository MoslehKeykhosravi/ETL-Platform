# Meridian Production Readiness Baseline (Phase 0)

Captured on `2026-12-23` before remediation edits.

## 1. Runtime & Environment

- **Node.js**: `v22.24.0`
- **npm**: `10.9.9`
- **Python**: `3.11.2` (stdlib only in preview container; third-party drivers such as `polars`, `pyarrow`, `adbc-driver-manager`, `clickhouse-connect`, `fastapi` are not installed in this container)
- **PostgreSQL / ClickHouse / Redis / Docker**: External services are not running inside this workspace container; DB-live migration execution and Docker image builds must be verified in CI or staging.

## 2. Architecture Map (Conflicting Entry Points Identified)

| Entry Point | App / Runtime | Status |
| --- | --- | --- |
| `docker-compose.yml` -> `apps/web/Dockerfile` | **Next.js 15 App Router (`apps/web/`)** | Canonical production control plane |
| Root `package.json` (`dev` / `start`) | **Express + Vite (`server.ts`, `src/`)** | Legacy control plane / active AI Studio preview server |
| `etl_engine/app/main.py` | **Python FastAPI + Durable Queue Consumer** | Canonical data plane worker |
| `src/db/schema.ts` | **Drizzle ORM (42 tables)** | Single source of truth schema shared by both trees |
| `drizzle/0000..0005_*.sql` | **PostgreSQL SQL migrations (6 files)** | Applied via `scripts/apply-migrations.ts` (`_meridian_migrations`) |

## 3. Baseline Verification Results

| Check | Command | Baseline Result |
| --- | --- | --- |
| Next.js TypeScript check | `npm run web:lint` | **FAIL (4 errors)** — optional `code` mismatch in `connections/service.ts` and `pipelines/service.ts`, missing tenant default fields in `tenants/service.ts`, TS5097 `.ts` extension import in `src/shared/lib/validation.ts` |
| Root TypeScript check | `npm run lint` | **PASS** (TS 7.0.2) |
| Next.js unit tests | `npx tsx --tsconfig apps/web/tsconfig.json --test apps/web/src/server/__tests__/*.test.ts` | **PASS (38/38)** |
| Legacy TS unit tests | `node --import tsx --test src/server/... src/shared/...` | **PASS (68/68)** |
| Python ETL unit tests | `PYTHONPATH=etl_engine python3 -m unittest discover -s etl_engine/tests -v` | **PASS (64/64)** |
| Migration offline verifier | `npx tsx scripts/verify-migrations.ts` | **PASS with WARNING** — 42 schema tables == 42 migration tables, **but `drizzle/meta/_journal.json` only registers 1 of 6 migrations (`0000`)** |
| CI assertions (`.github/workflows/ci.yml`) | Static inspection | **STALE** — asserts `40` tables and `5` migrations instead of `42` tables and `6` migrations; uses `npm ci --legacy-peer-deps` |

## 4. Critical Verified Defects Entering Remediation

1. **Disabled / suspended users accepted in Next.js (`apps/web/src/server/security/auth-service.ts`)**: `requireActor()` never checks `userRow.status === 'active'`.
2. **Privilege escalation in role management (`apps/web/src/server/modules/users/service.ts`)**: `changeUserRoleForActor()` allows any `tenant_admin` to change their own role, change users outside their tenant, or grant/revoke `platform_admin`.
3. **Worker identity & lease fencing gaps (`apps/web/src/server/modules/executions/queue.ts`, internal routes, `etl_engine/app/execution/queue_consumer.py`)**:
   - Shared `ETL_WORKER_API_TOKEN` with caller-supplied `workerId` — no per-worker identity binding or rotation/revocation model.
   - `claimNextDurableJob()` reclaims expired leases **without checking `attempt_count < max_attempts`**, causing infinite reclaim loops instead of dead-lettering.
   - No monotonic lease fencing token (`lease_generation` / `lease_token`) on claim, heartbeat, credentials, events, or completion.
   - `POST /api/internal/v1/executions/[code]/events` performs **zero lease ownership check** and allows stale workers to overwrite terminal/cancelled states.
   - `queue_consumer.py` `_run_heartbeat_loop()` ignores heartbeat network/server exceptions instead of aborting execution.
   - `queue_consumer.py` `_resolve_credentials()` swallows errors and returns `(None, None)`, risking silent fallback to global env vars.
4. **Execution reproducibility & draft leakage (`apps/web/src/server/modules/executions/repository.ts`)**:
   - `queueExecutionRecord()` fetches the latest version regardless of `lifecycleState === 'published'`.
   - `retryExecutionRecord()` omits `dag` and `limits` and reads `pipeline.currentVersion` instead of the original `pipelineVersionId` snapshot.
   - `credentials/route.ts` reads `pipeline.sourceConnectionId` / `destinationConnectionId` from mutable `pipelines` rather than the immutable snapshot version.
5. **ETL execution & transformation correctness (`etl_engine/app/execution/engine.py`, `main.py`, `polars_runner.py`, `queue_consumer.py`)**:
   - `_default_node_runner()` materializes entire source datasets into Python lists (`rows.extend(batch.to_pylist())`) and sends `[combined_rows]` to destinations.
   - Transform DAG nodes ignore `node.config` and `node.component_id`; unsupported nodes silently pass rows through as `succeeded`.
   - `_build_source_connector()` and `_build_destination_loader()` ignore `spec.source_credentials` and `spec.destination_credentials` delivered from the control plane.
   - `polars_runner.py` lacks support for core designer transform ops (filter, derived column, sort, aggregate, join, union, conditional).
6. **Build, dependency, CI, and migration consistency**:
   - `npm run web:lint` fails on 4 TypeScript errors.
   - `drizzle/meta/_journal.json` only registers `0000`, missing `0001`–`0005`.
   - `ci.yml` expects 40 tables / 5 migrations instead of 42 / 6.
   - `scripts/apply-migrations.ts` lacks a PostgreSQL advisory lock (`pg_advisory_lock`) to prevent multi-instance startup races.
   - `rate-limit.ts` trusts arbitrary `X-Forwarded-For` headers without an explicit trusted proxy setting.
7. **UX & Login (`apps/web/src/app/(auth)/login/page.tsx`)**:
   - Displays technical implementation details ("Firebase Authentication", "ID token", "`/api/v1/*`") instead of clean enterprise copy.
8. **AI feature parity**:
   - Meridian AI (`ai-router.ts`, `sql-reverse-engineer.ts`, `sql-component-mapper.ts`) exists in legacy `src/` only, not yet wired into canonical `apps/web/`.
