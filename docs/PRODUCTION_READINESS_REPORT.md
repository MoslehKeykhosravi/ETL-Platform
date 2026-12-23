# Meridian Production Readiness Report (Phase 3)

Date: `2026-12-23`  
Architecture reference: `docs/PRODUCTION_ARCHITECTURE.md`  
Deployment reference: `docs/DEPLOYMENT_GUIDE.md`

## 1. Executive Summary

Phase 3 moved Meridian from initial remediation into **validation and deployment hardening** across authentication precedence, distributed rate limiting, encryption key rotation, multi-stage Docker/Compose hardening, CI deployment checks, atomic Parquet staging, ClickHouse idempotency and cancellation guarantees, a sandboxed read-only DuckDB SQL validator, live PostgreSQL recovery/isolation verification, Meridian branding cleanup, and operational documentation.

**Readiness Verdict: `Ready for staging validation`** — **not** `Production-ready` yet, because Docker image builds/Compose boot, live Redis, live ClickHouse, live SQL Server, and native third-party Python database drivers (`polars`, `pyarrow`, `adbc-driver-manager`, `clickhouse-connect`, `duckdb`, `fastapi`, `uvicorn`) are unavailable in this workspace container and must execute in CI/staging before production cutover.

### Notable Baseline Correction
The prior remediation report claimed `51/51` Next.js unit tests passed. Re-running the baseline revealed **`50/51`** (`apps/web/src/server/__tests__/optionb-canonical.test.ts` asserted stale `CANONICAL_TABLE_COUNT === 40` after schema reached `43`). This was fixed alongside new Phase 3 tests; the Next.js suite now passes **`70/70`**.

---

## 2. Verification Matrix

Status legend: `Implemented`, `Unit-tested`, `Integration-tested`, `Docker-tested`, `Staging-tested`, `Production-verified`, `Not implemented`.

| Area | Verification Executed Here | Result | Highest Honest Status |
| --- | --- | --- | --- |
| Clean dependency install | `npm ci --dry-run` (no `--legacy-peer-deps`) | PASS (exit 0) | `Unit-tested` |
| TypeScript linting | `npm run web:lint` & `npm run lint` | PASS (0 errors) | `Unit-tested` |
| Next.js unit & security tests | `npx tsx --tsconfig apps/web/tsconfig.json --test apps/web/src/server/__tests__/*.test.ts` | PASS (**70/70**) | `Unit-tested` |
| Legacy TS unit tests | `node --import tsx --test ...` | PASS (**68/68**) | `Unit-tested` |
| Python ETL, streaming DAG, DuckDB sandbox & idempotency tests | `PYTHONPATH=etl_engine python3 -m unittest discover -s etl_engine/tests -q` | PASS (**79/79** in 1.271s) | `Unit-tested` |
| Migration offline verifier | `npx tsx scripts/verify-migrations.ts --strict-journal` | PASS (43 tables, 7 migrations, 0 warnings) | `Unit-tested` |
| Live PostgreSQL recovery, fencing, contention, revocation & tenant isolation | `npx tsx --tsconfig apps/web/tsconfig.json --test --test-concurrency=1 scripts/integration-postgres.test.ts scripts/integration-recovery-isolation.test.ts` | PASS (**2/2** in 4.624s — `666ms` + `1025ms`) | `Integration-tested` |
| Local Python streaming DAG benchmark (stdlib NDJSON fallback) | `benchmark_streaming_dag` (no PyArrow/Polars installed) | 1k rows: `2,795 rps`, `1.87 MB`; 100k rows: `2,915 rps`, `15.44 MB` | `Unit-tested` |
| Worker auth fallback & DB revocation dominance | 12 required scenarios in `phase3-security.test.ts` + live PG test | PASS | `Integration-tested` |
| Distributed rate limiting (Redis Lua/RESP2 + HTTP Redis + proxy hops) | Unit tests + fake-TCP RESP2 round-trip in `phase3-security.test.ts` | PASS (live Redis server pending CI/staging) | `Unit-tested` |
| Encryption key separation & rotation | `phase3-security.test.ts` (`credential-envelope.ts` + `crypto.ts`) | PASS | `Unit-tested` |
| Multi-stage Dockerfiles & Compose hardening | Files updated & reviewed (`node:22.14.0-alpine`, `python:3.12.8-slim`, `postgres:16.6-alpine`, `redis:7.4.2-alpine`, `clickhouse:24.8.8.17-alpine`) | Not executed (no Docker daemon in container) | `Implemented` |
| CI Compose smoke test & ClickHouse E2E job | Wired in `.github/workflows/ci.yml` | Not executed locally | `Implemented` |
| Real SQL Server → Parquet → Transform → ClickHouse E2E | `etl_engine/tests/integration_sqlserver_parquet_clickhouse.py` | Skips cleanly without `CLICKHOUSE_HOST` / `IT_SQLSERVER_ADBC_URI` | `Implemented` |
| PostgreSQL Row-Level Security (RLS) | Evaluated; intentionally deferred pending per-transaction `app.current_tenant_id` GUC plumbing | App-layer isolation verified live on PG | `Not implemented` |
| Full Meridian AI chat/history migration to `apps/web/` | Out of scope for Phase 3 (`sql-reverse-engineer` already migrated) | Retained in legacy `src/` | `Not implemented` |

---

## 3. Phase 3 Hardening Summary

| Domain | Key Changes | Status |
| --- | --- | --- |
| **Worker Auth Precedence & Revocation** | Explicit `WORKER_AUTH_PRECEDENCE_POLICY` (`db_identity` → `env_registry` → `legacy_shared`) in `worker-auth.ts` and `auth-service.ts`. Revoked/inactive DB identities never fall back to `ETL_WORKER_TOKENS_JSON` or legacy shared tokens. Duplicate tokens across workers rejected. Legacy shared token disabled by default in production and emits a clear warning when enabled. | `Integration-tested` |
| **Distributed Rate Limiting** | Added edge-safe sliding-window `rate-limit.ts` + zero-dependency Node.js RESP2 TCP/TLS client (`rate-limit-redis-node.ts`). Atomic Redis `EVAL` Lua script and pipelined HTTP Redis support. Right-side `TRUSTED_PROXY_HOPS` extraction prevents spoofed `X-Forwarded-For` bypasses. Exposes `rateLimitBackend` and `rateLimitMode` via `X-RateLimit-Mode` and `/api/v1/health`. Never silently claims distributed protection when degraded. | `Unit-tested` |
| **Encryption Key Separation & Rotation** | Added `CREDENTIAL_ENVELOPE_PREVIOUS_KEYS` rotation support, production enforcement of `CREDENTIAL_ENVELOPE_KEY !== ETL_WORKER_API_TOKEN`, minimum key length (`24`), and `validateEncryptionKeyReadiness()`. Preserved HKDF salt wire format (`meridian-dataops-credential-envelope-salt`) for Python interoperability. | `Unit-tested` |
| **Docker, Compose & CI Hardening** | Pinned base/service images, multi-stage non-root `etl_engine/Dockerfile` (`HEALTHCHECK`), loopback-only host ports (`127.0.0.1:...`), `etl-worker` `depends_on: web: service_healthy`, full image builds + Compose smoke test + `postgres-integration` (`--test-concurrency=1`) + `etl-connector-e2e` job in `.github/workflows/ci.yml`. | `Implemented` |
| **Parquet Atomicity, ClickHouse Idempotency & DuckDB Sandbox** | Atomic `.tmp` + `fsync` + `os.replace()` writes and `cleanup_temp_files()` in `parquet_store.py`. `DELIVERY_GUARANTEES`, `compute_destination_idempotency_key()`, `insert_deduplication_token`, and mid-write `cancel_check` preserving `ExecutionCancelledError` in `clickhouse.py`. Hardened single-statement read-only DuckDB SQL validator blocking file readers, URIs, stacked statements, DDL/DML, and external access. | `Unit-tested` |
| **Live PostgreSQL Recovery & Tenant Isolation** | Added `scripts/integration-recovery-isolation.test.ts` validating worker crash reclaim, stale lease callbacks, mid-write cancellation, durable job persistence, 5-worker contention across 3 jobs (zero duplicate active leases), DB revocation precedence against env registry, and cross-tenant scoping. | `Integration-tested` |
| **Branding & Diagnostics** | Removed user-facing `DataOps` and `react-example` labels across manifests, UI shell, layouts, alerts, exporter, Python FastAPI app, and README while preserving wire-format salt and `HealthReport.service` literal compatibility. | `Unit-tested` |
| **Documentation** | Updated `PRODUCTION_ARCHITECTURE.md`, created 15-section `DEPLOYMENT_GUIDE.md`, and updated this report with verified results only. | `Implemented` |

---

## 4. Measured Local Benchmark Baseline

Measured locally using Python 3.11 stdlib NDJSON streaming fallback (PyArrow/Polars not installed in this container):

| Rows | Stage Time | Transform Time | Total Time | Throughput | Peak Memory | Temp Disk |
| --- | --- | --- | --- | --- | --- | --- |
| `1,000` | `52.2 ms` | `305.6 ms` | `357.8 ms` | `2,795 rps` | `1.87 MB` | `0.14 MB` |
| `100,000` | `5,274.0 ms` | `29,036.7 ms` | `34,310.8 ms` | `2,915 rps` | `15.44 MB` | `14.07 MB` |
| `1,000,000` | Not run | Not run | Not run | — | — | Requires Polars/PyArrow in staging |

Memory growth stayed sub-linear (`1.87 MB` → `15.44 MB` for a 100× row increase), confirming disk-backed streaming bounds RAM usage. Native Polars/PyArrow throughput must be re-baselined in staging.

---

## 5. Security Posture Summary

- **Auth Coverage**: 92 of 93 `/api/v1/*` routes enforce `requireActor` / `requireWorkerOrActor`; only `/api/v1/health` is public. Service layer enforces 59 `assertTenantScope` / `assertPermission` call sites.
- **Worker Credentials**: Per-worker SHA-256 hashed DB identities dominate all fallbacks; revoked DB records cannot authenticate via env registry or legacy token. Duplicate env tokens are rejected.
- **Rate Limiting**: Distributed sliding-window Redis support with atomic Lua scripts and right-side proxy hop parsing prevents spoofing and single-bucket collisions behind trusted reverse proxies.
- **Secrets & Envelopes**: Production key separation and zero-downtime key rotation enforced without exposing secret values in health or logs.
- **Sandboxed SQL**: Read-only single-statement DuckDB validation with external access disabled and configuration locked prevents arbitrary file/network reads or mutations inside transform nodes.
- **Deferred Security Hardening**: PostgreSQL RLS remains deferred until connection pooling sets per-transaction `app.current_tenant_id`. `worker_identities` does not yet have an `expires_at` column in the database schema (handled optionally in code for forward compatibility).

---

## 6. Remaining Limitations & Staging Gate Checklist

Before upgrading readiness from **`Ready for staging validation`** to **`Production-ready`**:

1. Execute `.github/workflows/ci.yml` on a runner with Docker Engine to validate both multi-stage image builds, `docker compose up`, healthchecks, migrations (`scripts/apply-migrations.ts` on a blank PG 16 instance), worker provisioning, 401/200 auth smoke tests, and teardown.
2. Execute `etl_engine/tests/integration_sqlserver_parquet_clickhouse.py` against live SQL Server (with ADBC drivers), Polars/PyArrow, and ClickHouse 24.8, and capture native 1k / 100k / 1M-row benchmarks.
3. Validate Redis failover and multi-replica shared rate limiting against a real Redis 7.4 cluster behind the production reverse proxy.
4. Test `CREDENTIAL_ENVELOPE_KEY` rotation end-to-end across running `web` and `etl-worker` containers.
5. Schedule follow-up work for PostgreSQL RLS session GUC plumbing and migrating the remaining legacy conversational AI history into `apps/web/`.
