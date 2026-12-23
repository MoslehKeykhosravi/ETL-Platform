# Meridian Production Architecture

Last updated: `2026-12-23`

## 1. Canonical Control Plane vs. Legacy Preview

Meridian has one canonical production architecture and one clearly bounded preview server retained solely for the AI Studio workspace runtime:

| Layer | Canonical Production Path | Purpose & Boundary |
| --- | --- | --- |
| **Frontend & Control Plane** | `apps/web/` (Next.js 15 App Router, React 19, TypeScript 5.8) | Built and served by `docker-compose.yml` (`apps/web/Dockerfile`), `npm run web:build`, `npm run web:start`. Owns all production UI, `/api/v1/*` APIs, and `/api/internal/v1/*` worker APIs. |
| **Legacy Preview Server** | `server.ts` + `src/` (Express + Vite, root `npm run dev` / `npm run start`) | Retained solely for the current AI Studio preview environment. Must **not** be deployed as a second production control plane alongside `apps/web/`. |
| **Shared Schema & Domain Logic** | `src/db/schema.ts`, `src/shared/`, selected `src/server/domain/` modules | Single source of truth for Drizzle ORM (43 PostgreSQL tables), validation schemas, DAG validation, and deterministic SQL reverse engineering (`@legacy/*`). |
| **Data Plane / ETL Worker** | `etl_engine/` (Python 3.11+, FastAPI, Polars, PyArrow, ADBC, ClickHouse) | Pull-based consumer of the PostgreSQL durable execution queue (`ETL_WORKER_DISPATCH_MODE=pull` default). Executes DAG nodes, streams/spills Parquet batches, writes to ClickHouse, and reports fenced events. |
| **Control Database** | PostgreSQL 16 (`pg` + Drizzle ORM) | System of record for tenants, users, RBAC, connections, pipelines, immutable `pipeline_versions`, `pipeline_executions`, `execution_jobs`, `worker_identities`, audit logs, and metadata. |
| **Analytical Warehouse** | ClickHouse 24.8 | Target analytical storage for ingested datasets. |
| **Telemetry & Cache** | OpenTelemetry Collector + Redis 7 | OTLP trace export (`otel-collector`) and Redis infrastructure provisioned in Compose (note: application-level rate limiting is currently in-memory per instance; Redis-backed limiter migration is tracked in `PRODUCTION_READINESS_REPORT.md`). |

## 2. Authentication & Authorization Model

### 2.1 User Requests (`/api/v1/*`)
Every authenticated request passes through `apps/web/src/server/security/auth-service.ts`:
1. Verifies the Firebase identity token.
2. Resolves the user record from PostgreSQL (`users`) and enforces `assertUserAccountActive(user.status)` — suspended, disabled, or inactive accounts are denied even with a valid external token. `lastLoginAt` is not mutated for non-active users.
3. Resolves tenant memberships and effective role permissions (`rbac.ts`).
4. Calls `assertTenantScope(actor, tenantId)` on tenant-scoped reads and writes so caller-supplied tenant IDs can never bypass membership boundaries.
5. Enforces `assertRoleChangeAuthorized()` on role mutations: blocks self-role changes, blocks non-`platform_admin` actors from assigning or altering `platform_admin`, and enforces shared tenant membership for `tenant_admin` updates.

### 2.2 Internal Worker Requests (`/api/internal/v1/*`)
Worker authentication (`apps/web/src/server/security/worker-auth.ts`) replaces blind reliance on a shared token plus caller-supplied `workerId`:
- **Primary mode (PostgreSQL `worker_identities`)**: Per-worker bearer tokens formatted as `mwrk_<workerId>_<secret>` are hashed with SHA-256 and verified in constant time against active, non-revoked, non-expired rows in `worker_identities`. A mismatched `workerId` in the payload or `X-Worker-Id` header returns `403`. Scopes (`jobs:claim`, `jobs:heartbeat`, `jobs:complete`, `executions:credentials`, `executions:events`, `logs:purge`) are enforced per route.
- **Registry fallback (`ETL_WORKER_TOKENS_JSON`)**: JSON map of worker IDs to scoped credentials for deployments before seeding `worker_identities`.
- **Legacy compatibility (`ETL_WORKER_API_TOKEN`)**: Disabled **by default in production** (`NODE_ENV === 'production'` requires explicit `ETL_ALLOW_LEGACY_SHARED_WORKER_TOKEN=true`). Not set in `docker-compose.yml`. Credentials and bearer tokens are never logged.
- **Worker provisioning**: Managed via `platform_admin`-only endpoints (`GET/POST /api/v1/workers/identities`, `POST /api/v1/workers/identities/[workerId]/rotate`, `POST /api/v1/workers/identities/[workerId]/revoke`) and CLI `npx tsx scripts/provision-worker.ts` (`create`, `rotate`, `revoke`, `list`, `generate-env`).

## 3. Durable Execution Queue & Lease Fencing Lifecycle

Default dispatch mode is **pull** (`ETL_WORKER_DISPATCH_MODE=pull`) to prevent push + pull duplicate execution.

1. **Enqueue (`queueExecutionRecord` / `retryExecutionRecord`)**:
   - New runs prefer the latest `lifecycleState = 'published'` row in `pipeline_versions` before falling back.
   - Retries reconstruct `dag`, `limits`, `versionNumber`, strategies, tables, batch size, and parallelism from the original immutable `existing.pipelineVersionId` snapshot.
2. **Claim (`claimNextDurableJob`)**:
   - Runs inside a PostgreSQL transaction using `FOR UPDATE OF j SKIP LOCKED`.
   - Expired leases whose `attempt_count >= max_attempts` are automatically dead-lettered and their linked `pipeline_executions` rows are synced to `failed` / `dead_lettered`.
   - Cancelled executions are excluded from reclaim.
   - Eligible jobs must satisfy `attempt_count < max_attempts`, increment `attempt_count` and `lease_generation`, and receive a fresh cryptographic `lease_token`.
3. **Credential Delivery (`/api/internal/v1/executions/[code]/credentials`)**:
   - Runs inside a PostgreSQL transaction locking `execution_jobs FOR UPDATE` -> `pipeline_executions FOR SHARE` (canonical lock order).
   - Authenticates worker identity and validates active lease ownership (`workerId`, `leaseToken`, `leaseGeneration`, expiry — fails closed if `leaseGeneration` is omitted on a fenced job) plus non-cancelled/non-terminal status.
   - Resolves `sourceConnectionId` and `destinationConnectionId` from immutable `pipeline_versions.definitionJson` when present.
   - Bounds envelope TTL to the remaining lease window, sets `Cache-Control: no-store`, and delivers scoped encrypted envelopes decrypted strictly in memory inside the worker.
4. **Heartbeat (`/api/internal/v1/jobs/[id]/heartbeat`)**:
   - Locks `execution_jobs FOR UPDATE` -> `pipeline_executions FOR SHARE` (canonical lock order), requires valid lease ownership, and rejects stale workers with `409 Conflict`.
   - On the Python worker (`etl_engine/app/execution/queue_consumer.py`), heartbeat timeout, network error, or rejection immediately sets `lease_lost`, cancels active execution, halts further writes, and prevents reporting success.
5. **Events & Checkpoints (`/api/internal/v1/executions/[code]/events`)**:
   - Runs inside a PostgreSQL transaction locking `execution_jobs FOR UPDATE` -> `pipeline_executions FOR UPDATE` (canonical lock order) with strict lease ownership checks and monotonic status guard (`isValidExecutionTransition`).
   - Blocks `checkpoint`, `nodeEvent`, and watermark commits on cancelled/cancelling executions.
6. **Cancellation (`cancelExecutionRecord`) & Completion (`/api/internal/v1/jobs/[id]/complete`)**:
   - Cancellation locks `execution_jobs FOR UPDATE` -> `pipeline_executions FOR UPDATE`, atomically transitions both rows to `cancelled`, and clears `lease_token`/`lease_expires_at`.
   - Completion locks `execution_jobs FOR UPDATE`, verifies lease ownership/generation, handles idempotent duplicate completion safely, computes bounded exponential retry backoff when retries remain, or dead-letters on budget exhaustion.

## 4. Python ETL Engine Execution Flow

- `spec_from_job_payload()` forwards `transforms`, watermark boundaries, partition column, overlap window, custom query metadata, `leaseToken`, and `leaseGeneration`.
- `_build_source_connector()` and `_build_destination_loader()` consume in-memory `direct_uri` (`SqlServerAdbcConfig`) and `override_params` (`ClickHouseConfig`) derived from decrypted credential envelopes.
- `_default_node_runner()` streams/spills extracted batches to `ParquetBatchWriter` (safe dynamic `dag_<nodeId>` layer directories) once row counts exceed `max_in_memory_rows` (default `250000`).
- Declarative transform nodes execute through `etl_engine/app/transformation/dag_node_executor.py` — both in-memory and batch-streaming via `execute_dag_transform_node_streaming()` (batch-streaming row-wise ops, streaming dedup/union_distinct, incremental aggregate accumulators, smart build-side hash join, and disk-backed external merge sort using `heapq.merge`). `ExecutionCancelledError` is propagated as `status="cancelled"` (not swallowed as `failed`), and destination loading checks cancellation between batches. Unknown/unsupported components fail closed with `PermanentConfigurationError`.

## 5. AI Integration Boundary

- Canonical Next.js endpoint: `POST /api/v1/ai/sql-reverse-engineer` (`apps/web/src/app/api/v1/ai/sql-reverse-engineer/route.ts`).
- Requires authenticated active user, `pipeline:write`, and `assertTenantScope(actor, tenantId)`.
- Runs in **proposal-only** mode (`mode: 'proposal_only'`, `requiresUserApproval: true`) using the deterministic read-only SQL analyzer and component mapper. Mutating SQL returns `422`. Nothing is persisted or executed without explicit user approval.

## 6. Database Migrations & Deployment

- Single schema definition: `src/db/schema.ts` (**43 tables**).
- Sequential forward SQL migrations: `drizzle/0000` through `drizzle/0006` (**7 migrations**), all registered in `drizzle/meta/_journal.json`.
- Offline integrity check: `npx tsx scripts/verify-migrations.ts --strict-journal`.
- Authoritative runner: `scripts/apply-migrations.ts`, wrapped in a PostgreSQL session advisory lock (`pg_advisory_lock(7483920192837465)` / `pg_advisory_unlock`) to prevent concurrent container startup races.
- Container packaging: `apps/web/Dockerfile` bundles both `drizzle/` and `scripts/` so production containers can run verified migrations.
- **Defense-in-depth note**: Application-layer tenant scoping is primary. Optional PostgreSQL Row-Level Security (RLS) policies can be layered on tenant-owned tables once connection pooling sets session `app.current_tenant_id` per transaction.

## 7. Proxy & Network Security

- `apps/web/src/server/security/rate-limit.ts` ignores `X-Forwarded-For` and `X-Real-IP` unless `TRUST_PROXY_HEADERS=true` is explicitly set behind a trusted reverse proxy.
- `docker-compose.yml` configures `no-new-privileges:true`, fail-fast secret references (`SQL_PASSWORD`, `SECRET_ENCRYPTION_KEY`, `CREDENTIAL_ENVELOPE_KEY`, `ETL_WORKER_TOKEN`, `ETL_WORKER_TOKENS_JSON`), `ETL_ALLOW_LEGACY_SHARED_WORKER_TOKEN: "false"`, and service healthchecks.
- Node version alignment is enforced via `.nvmrc` (`22`) and `engines` (`>=22.12.0`). `apps/web/Dockerfile` and `.github/workflows/ci.yml` run strict `npm ci` (no `--legacy-peer-deps`), and the Dockerfile copies `src/server/domain` alongside `drizzle/` and `scripts/`.
