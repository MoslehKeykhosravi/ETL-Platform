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
| **Telemetry & Cache** | OpenTelemetry Collector + Redis 7 | OTLP trace export (`otel-collector`) and Redis 7.4.2-alpine backing distributed sliding-window rate limiting (`RATE_LIMIT_BACKEND=redis`). |

## 2. Authentication & Authorization Model

### 2.1 User Requests (`/api/v1/*`)
Every authenticated request passes through `apps/web/src/server/security/auth-service.ts`:
1. Verifies the Firebase identity token.
2. Resolves the user record from PostgreSQL (`users`) and enforces `assertUserAccountActive(user.status)` — suspended, disabled, or inactive accounts are denied even with a valid external token. `lastLoginAt` is not mutated for non-active users.
3. Resolves tenant memberships and effective role permissions (`rbac.ts`).
4. Calls `assertTenantScope(actor, tenantId)` on tenant-scoped reads and writes so caller-supplied tenant IDs can never bypass membership boundaries. All 92 tenant/protected `/api/v1/*` route handlers enforce `requireActor` or `requireWorkerOrActor`; only `/api/v1/health` is unauthenticated.
5. Enforces `assertRoleChangeAuthorized()` on role mutations: blocks self-role changes, blocks non-`platform_admin` actors from assigning or altering `platform_admin`, and enforces shared tenant membership for `tenant_admin` updates.

### 2.2 Internal Worker Requests (`/api/internal/v1/*`)
Worker authentication (`apps/web/src/server/security/worker-auth.ts`) enforces a single unambiguous **precedence policy** (`WORKER_AUTH_PRECEDENCE_POLICY`):

1. **PostgreSQL `worker_identities` (`db_identity`) — always authoritative when a record exists**:
   - Tokens formatted as `mwrk_<workerId>_<secret>` are SHA-256 hashed and compared in constant time against PostgreSQL.
   - Validates identity binding (token worker ID vs. header/payload `workerId`; mismatches return `403`), active/revoked/inactive status, formal `worker_identities.expires_at` timestamp (added in migration `0007`), and required scopes (`jobs:claim`, `jobs:heartbeat`, `jobs:complete`, `executions:credentials`, `executions:events`, `logs:purge`).
   - **Revocation dominance**: If a database record exists for a worker ID and is revoked, inactive, or expired, authentication immediately fails with `401` and **never** falls back to `ETL_WORKER_TOKENS_JSON` or `ETL_WORKER_API_TOKEN` — even if the same worker ID is configured elsewhere.
   - When a database row is simply absent (unregistered worker ID), `mwrk_` tokens still never fall back to the legacy shared token; an explicitly registered environment entry for that exact worker ID may be evaluated next.
2. **Environment Registry (`env_registry` via `ETL_WORKER_TOKENS_JSON`)**:
   - Supports string values or scoped objects (`{ "token": "...", "scopes": [...] }`).
   - Rejects duplicate tokens configured across multiple worker IDs to prevent ambiguous identity attribution.
   - Enforces identity binding and scopes.
   - Even when an environment token matches, `requireWorkerOrActor()` re-checks PostgreSQL revocation status so a revoked DB identity cannot regain access through `ETL_WORKER_TOKENS_JSON`.
3. **Legacy Shared Token (`legacy_shared` via `ETL_WORKER_API_TOKEN`)**:
   - Disabled **by default in production** (`NODE_ENV === 'production'` requires explicit `ETL_ALLOW_LEGACY_SHARED_WORKER_TOKEN=true`). Not set in `docker-compose.yml`.
   - Emits a clear security warning when enabled/used.
   - Never overrides a revoked registered identity, never accepts failed `mwrk_` credentials, and is never escalated to during a PostgreSQL outage in production.
4. **PostgreSQL Unavailable**:
   - Logs a warning; only matching `ETL_WORKER_TOKENS_JSON` entries may authenticate during a transient DB outage (legacy shared fallback remains disabled in production).

- **Worker provisioning**: Managed via `platform_admin`-only endpoints (`GET/POST /api/v1/workers/identities`, `POST /api/v1/workers/identities/[workerId]/rotate`, `POST /api/v1/workers/identities/[workerId]/revoke`) and CLI `npx tsx scripts/provision-worker.ts` (`create`, `rotate`, `revoke`, `list`, `generate-env`), supporting optional `--expires-at <ISO-8601>`.

### 2.3 Credential Envelope Key Separation & Rotation
`apps/web/src/server/security/credential-envelope.ts` and `etl_engine/app/security_envelopes.py` enforce:
- In production, `CREDENTIAL_ENVELOPE_KEY` must be configured, at least 24 characters long, and **distinct** from `ETL_WORKER_API_TOKEN` (Python `main.py` also refuses to fall back to `ETL_WORKER_API_TOKEN` when `ETL_ENV=production`).
- Key rotation is supported on **both** Node.js and Python workers via comma-separated `CREDENTIAL_ENVELOPE_PREVIOUS_KEYS`: new envelopes are encrypted with the primary key while decryption attempts previous keys in order.
- Cross-runtime decryption compatibility between Node.js (`credential-envelope.ts`) and Python (`etl_engine/app/security_envelopes.py`) preserves the HKDF salt wire constant (`meridian-dataops-credential-envelope-salt`).
- `GET /api/v1/health` performs a live bounded `SELECT 1` probe against PostgreSQL (returning HTTP `503` + `status: "degraded"` if unreachable), reports degraded Redis limiter modes, and exposes non-sensitive readiness booleans (`credentialEnvelopeKeyConfigured`, `credentialEnvelopeKeyIndependent`) without revealing secret material.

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

## 4. Python ETL Engine Execution Flow & Guarantees

- `spec_from_job_payload()` forwards `transforms`, watermark boundaries, partition column, overlap window, custom query metadata, `leaseToken`, and `leaseGeneration`.
- `_build_source_connector()` and `_build_destination_loader()` consume in-memory `direct_uri` (`SqlServerAdbcConfig`) and `override_params` (`ClickHouseConfig`) derived from decrypted credential envelopes.
- **Atomic Parquet staging** (`etl_engine/app/storage/parquet_store.py`): writes to `.tmp` files, calls `fsync`, and atomically promotes with `os.replace()`. Exposes `cleanup_temp_files()` for abandoned temporary artifact cleanup.
- **Streaming DAG transforms** (`etl_engine/app/transformation/dag_node_executor.py`): `_default_node_runner()` streams/spills extracted batches to `ParquetBatchWriter` (`dag_<nodeId>` directories) once row counts exceed `max_in_memory_rows` (default `250000`). `execute_dag_transform_node_streaming()` provides batch-streaming row-wise ops, streaming dedup/union_distinct, incremental aggregate accumulators, smart build-side hash join, and disk-backed external merge sort (`heapq.merge`). `ExecutionCancelledError` propagates as `status="cancelled"` (not swallowed as `failed`). Unknown/unsupported components fail closed with `PermanentConfigurationError`.
- **Hardened DuckDB SQL Sandbox** (`etl_engine/app/transformation/duckdb_runner.py`): restricts SQL transform nodes to a single read-only statement against registered upstream relations. Blocks stacked statements (`;`), file/table-scanning readers (`read_csv`, `read_parquet`, `read_json`, `glob`), network URIs, `ATTACH`/`DETACH`/`PRAGMA`/`COPY`/`EXPORT`, DDL, and DML. Applies `SET enable_external_access = false` and `SET lock_configuration = true` before execution.
- **ClickHouse Delivery Guarantees** (`etl_engine/app/connectors/clickhouse.py`, exported as `DELIVERY_GUARANTEES`):
  - `truncate_reload` / `replace`: `effectively_once_atomic_swap` (`EXCHANGE TABLES`).
  - `partition_replace` / `time_window_replace`: `effectively_once_partition_replace` (staging table + `REPLACE PARTITION`).
  - `upsert` / `merge` / `scd1`: `at_least_once_write_effectively_once_read_replacing_merge_tree` (`ReplacingMergeTree`; read with `FINAL` or `argMax()`).
  - `append`: `at_least_once_with_dedup_token` (deterministic `insert_deduplication_token` derived via `compute_destination_idempotency_key()`).
  - `load_batches()` checks `cancel_check` before each pre-statement and batch write, re-raising `ExecutionCancelledError` untouched without misclassifying it as a configuration error.

## 5. AI Integration Boundary

- Canonical Next.js endpoint: `POST /api/v1/ai/sql-reverse-engineer` (`apps/web/src/app/api/v1/ai/sql-reverse-engineer/route.ts`).
- Requires authenticated active user, `pipeline:write`, and `assertTenantScope(actor, tenantId)`.
- Runs in **proposal-only** mode (`mode: 'proposal_only'`, `requiresUserApproval: true`) using the deterministic read-only SQL analyzer and component mapper. Mutating SQL returns `422`. Nothing is persisted or executed without explicit user approval.

## 6. Database Migrations & Deployment

- Single schema definition: `src/db/schema.ts` (**43 tables**).
- Sequential forward SQL migrations: `drizzle/0000` through `drizzle/0007` (**8 migrations**, including formal `worker_identities.expires_at` + index), all registered in `drizzle/meta/_journal.json`.
- Offline integrity check: `npx tsx scripts/verify-migrations.ts --strict-journal`.
- Authoritative runner: `scripts/apply-migrations.ts`, wrapped in a PostgreSQL session advisory lock (`pg_advisory_lock(7483920192837465)` / `pg_advisory_unlock`) to prevent concurrent container startup races.
- Container packaging: `apps/web/Dockerfile` (pinned `node:22.14.0-alpine`) bundles `drizzle/`, `scripts/`, and `src/server/domain`. `etl_engine/Dockerfile` uses a multi-stage pinned `python:3.12.8-slim` build copying a virtualenv to a non-root `nobody` runtime stage with an HTTP `/health` check.
- **PostgreSQL Row-Level Security (RLS) evaluation**: RLS is intentionally **deferred** rather than partially enabled. The current connection pool executes queries across tenants without setting a per-transaction `app.current_tenant_id` GUC; enabling RLS prematurely without `SET LOCAL app.current_tenant_id` plumbing in every repository transaction would risk cross-request context leaks or broken background worker queries. Primary isolation is enforced today at the application/repository layer (`assertTenantScope` + scoped queries across 92/93 `/api/v1/*` routes and verified against live PostgreSQL in `scripts/integration-recovery-isolation.test.ts`).

## 7. Distributed Rate Limiting, Proxy & Network Security

- **Distributed sliding-window limiter** (`apps/web/src/server/security/rate-limit.ts`, Node.js TCP delegation `rate-limit-node.ts`, and zero-dependency RESP2 TCP/TLS client `rate-limit-redis-node.ts`):
  - Configured via `RATE_LIMIT_BACKEND` (`memory` | `redis`), `REDIS_URL` (or `REDIS_HOST` + `REDIS_PORT`), `REDIS_REST_URL`/`REDIS_REST_TOKEN` (optional Edge HTTP gateway), `RATE_LIMIT_FAILURE_MODE` (`fail_open_local` | `fail_closed`), `RATE_LIMIT_MULTIPLIER`, `TRUST_PROXY_HEADERS`, and `TRUSTED_PROXY_HOPS`.
  - Preserves isolated categories (`health`, `read`, `mutation`, `probe`, `worker`, `metrics`) so interactive user limits never throttle worker execution traffic.
  - Executes atomic sliding-window operations (`EVAL` Lua script on self-hosted Redis via `NodeRedisRateLimitStore`; pipelined `ZREMRANGEBYSCORE`/`ZADD`/`ZCARD`/`PEXPIRE` via `HttpRedisRateLimitStore`).
  - **Edge vs. Node.js runtime architecture (resolved in Phase 4)**: Because Next.js Edge `middleware.ts` cannot open raw TCP sockets (`net.connect`), `middleware.ts` strips any spoofed incoming `x-meridian-rl-enforced` header, enforces HTTP Redis REST at the Edge when `REDIS_REST_URL` + `REDIS_REST_TOKEN` are set (stamping `x-meridian-rl-enforced: redis_distributed` to avoid double-counting), and otherwise sets `X-RateLimit-Mode: redis_node_handler` and delegates self-hosted TCP/TLS Redis enforcement to Node.js route handlers via `enforceNodeRedisRateLimit()` inside `requireActor()` and `requireAuthenticatedWorker()`. All **99** API route handlers in `apps/web/src/app/api/**/route.ts` route through `requireActor`, `requireWorkerOrActor`, `requireAuthenticatedWorker`, or `buildLiveHealthReport`. `GET /api/v1/health` executes a live `probeNodeRedisHealth()` Redis `PING` probe so `status` honestly reflects `ok` (`redis_distributed`) vs. `degraded`.
  - Active modes reported in `X-RateLimit-Mode` and `HealthReport.securityReadiness.rateLimitMode`: `memory_local`, `redis_distributed`, `redis_node_handler`, `redis_configured_unattached`, `redis_degraded_local_fallback`, `redis_degraded_fail_closed`.
- **Trusted proxy IP extraction**:
  - `X-Forwarded-For` and `X-Real-IP` are ignored unless `TRUST_PROXY_HEADERS=true`.
  - When enabled, extracts the client IP from the right side of `X-Forwarded-For` indexed by `TRUSTED_PROXY_HOPS` so spoofed leading client headers cannot bypass limits.
- **Container & Compose hardening**:
  - Pinned image tags (`postgres:16.6-alpine`, `clickhouse/clickhouse-server:24.8.8.17-alpine`, `redis:7.4.2-alpine`, `otel/opentelemetry-collector-contrib:0.114.0`).
  - Loopback-only host port bindings (`127.0.0.1:...`) for PostgreSQL, ClickHouse, Redis, and OTel collector.
  - `no-new-privileges:true`, fail-fast secret references, `ETL_ALLOW_LEGACY_SHARED_WORKER_TOKEN: "false"`, healthchecks on all services, `etl-worker` startup dependency on healthy `web`, and `CREDENTIAL_ENVELOPE_PREVIOUS_KEYS` passed to both `web` and `etl-worker`.
  - Node version alignment enforced via `.nvmrc` (`22`) and `engines` (`>=22.12.0`). `apps/web/Dockerfile` and `.github/workflows/ci.yml` run strict `npm ci` (no `--legacy-peer-deps`).

