# Meridian Production Readiness Report (Phase 4)

Date: `2026-12-23`  
Architecture reference: `docs/PRODUCTION_ARCHITECTURE.md`  
Deployment reference: `docs/DEPLOYMENT_GUIDE.md`

## 1. Executive Summary

Phase 4 audited Meridian against real environment constraints, closed three concrete production defects discovered during live inspection, added automated staging integration suites and CI checks, and re-verified all executable suites locally.

**Readiness Verdict: `Ready for staging validation`** — **not** `Ready for controlled production deployment` or `Production-ready`, because Docker Engine, Redis server, ClickHouse server, SQL Server, and native Python database drivers (`polars`, `pyarrow`, `adbc-driver-manager`, `clickhouse-connect`, `duckdb`, `fastapi`, `uvicorn`, `cryptography`) are unavailable in this workspace container.

### Real Defects Found & Fixed in Phase 4
1. **Missing `worker_identities.expires_at` schema column**: Formalized via `src/db/schema.ts`, additive migration `drizzle/0007_worker_identity_expiration.sql`, journal entry, live Cloud SQL PostgreSQL 18.7 push (`cloudsql.UpdateSchema` + `ExecuteSql` check), API (`POST /api/v1/workers/identities`), CLI (`scripts/provision-worker.ts --expires-at`), and live auth lookup (`worker-auth.ts`).
2. **Python envelope key-rotation gap & prod fallback**: Added `previous_master_secrets` rotation fallback to `etl_engine/app/security_envelopes.py`, `config.py`, `queue_consumer.py`, `main.py`, and `docker-compose.yml`; blocked implicit fallback from `CREDENTIAL_ENVELOPE_KEY` to `ETL_WORKER_API_TOKEN` when `ETL_ENV=production`.
3. **Static `/api/v1/health` report & stale route count**: Fixed route count text (`93` files / `92` protected), added bounded live PostgreSQL `SELECT 1` probe (`buildLiveHealthReport()` returning HTTP `503` when unreachable), and reflected degraded Redis limiter modes (`redis_degraded_local_fallback`, `redis_degraded_fail_closed`, `redis_configured_unattached`) as `status: "degraded"`.
4. **Edge middleware vs. self-hosted TCP Redis architecture (resolved in Phase 4 remediation)**: Next.js Edge `middleware.ts` cannot open raw TCP sockets (`net.connect`). Added Node.js-only `apps/web/src/server/security/rate-limit-node.ts` (`enforceNodeRedisRateLimit()`, `probeNodeRedisHealth()`), stripped spoofed incoming `x-meridian-rl-enforced` headers in `middleware.ts`, delegated TCP/TLS Redis enforcement to Node.js route handlers via `requireActor()` and `requireAuthenticatedWorker()` (covering all 99 API route handlers; 0 unprotected non-health routes), handled `RateLimitExceededError` with HTTP `429` + headers in `http.ts`, and wired live Redis `PING` probes into `buildLiveHealthReport()`. Unit-tested over an ephemeral RESP2 TCP server; live Redis 7.4 server verification awaits staging.
5. **Reproducible staging validation assets added**: `docker-compose.staging.yml` (PG 16.6, Redis 7.4.2, ClickHouse 24.8.8.17, SQL Server 2022, OTel Collector 0.114.0, two `web` replicas, two `etl-worker` replicas), `scripts/init-sqlserver-staging.sql` (idempotent 1,000-row dataset with Persian/RTL Unicode, NULLs, empty strings, decimals, floats, dates, bit, PK, duplicate `order_ref`), and `scripts/staging-validate.sh`.

---

## 2. Environment Inventory

- **OS**: Debian GNU/Linux 12 (bookworm), `4.19.0-gvisor x86_64`, `4.0 GiB` RAM, `503G` free disk (unprivileged `appuser`).
- **Installed**: Node.js `v22.24.0`, npm `10.9.9`, Python `3.11.2`, git `2.34.1`, curl `7.88.1`, OpenSSL `3.0.22` (`libcrypto.so.3`).
- **Live database**: Cloud SQL **PostgreSQL 18.7** (`current_user: ai_studio_app_user`; `rolcreatedb: false`, `rolsuper: false`, `can_create_schema: false`). Schema summary: **43 base tables**, **105 indexes** (incl. `worker_identities_expires_at_idx`), **69 foreign keys**, **10 unique constraints**, **43 primary keys**.
- **Unavailable in container**: `docker`, `podman`, `docker.sock`, `pip3`, `redis-server`, `clickhouse-server`, `sqlcmd`, `psql`, and all third-party Python packages (`fastapi`, `uvicorn`, `polars`, `pyarrow`, `duckdb`, `adbc_driver_manager`, `clickhouse_connect`, `cryptography`, `redis`, `pyodbc`, `pymssql`, `pydantic`, `httpx`).

---

## 3. Executed Test Matrix

| Suite / Command | Passed | Failed | Skipped | Duration | Level |
| --- | --- | --- | --- | --- | --- |
| `npx tsx scripts/verify-migrations.ts --strict-journal` | 43 tables / 8 migrations | 0 | 0 | ~2s | Unit-tested |
| `npx tsx scripts/apply-migrations.ts --dry-run` | 8 migrations (`0000`–`0007`) | 0 | 0 | ~1s | Dry-run verified |
| `npm run web:lint` & `npm run lint` (`tsc --noEmit`) | PASS (0 errors) | 0 | 0 | — | Build-tested |
| `npx tsx --tsconfig apps/web/tsconfig.json --test apps/web/src/server/__tests__/*.test.ts` | **72** | 0 | 0 | ~5.4s | Unit-tested (incl. RESP2 delegation & 429) |
| Legacy TS unit tests (`node --import tsx --test ...`) | **68** | 0 | 0 | `10.29s` | Unit-tested |
| `PYTHONPATH=etl_engine python3 -m unittest discover -s etl_engine/tests -v` | **80** | 0 | 0 | `1.43s` | Unit-tested |
| `npx tsx --tsconfig apps/web/tsconfig.json --test --test-concurrency=1 scripts/integration-postgres.test.ts scripts/integration-recovery-isolation.test.ts scripts/integration-redis-ratelimit.test.ts` | **2** | 0 | **1** (`REDIS_URL` unset) | `6.94s` | Integration-tested (PG 18.7) |
| `npx tsx --tsconfig apps/web/tsconfig.json scripts/verify-cross-runtime-encryption.ts` | **9/9 checks** (`openssl:libcrypto.so.3`) | 0 | 0 | ~2s | Cross-runtime verified |
| `npx tsx --tsconfig apps/web/tsconfig.json scripts/verify-visual-pipeline.ts` | PASS (6-node DAG, publish, claim, log, complete, cancel) | 0 | 0 | ~8s | Integration-tested (PG 18.7) |
| `npx tsx scripts/provision-worker.ts list` (against live PG 18.7 incl. `expires_at`) | PASS (`[]`) | 0 | 0 | ~3s | Integration-tested |
| `cloudsql.UpdateSchema` + `ExecuteSql` column/index verification | PASS (`expires_at` + index live) | 0 | 0 | — | Integration-tested |
| `npm run web:build` & root Vite build | PASS | 0 | 0 | — | Build-tested |
| Blank PostgreSQL 16 `apply-migrations.ts` (twice) | Blocked locally (`ai_studio_app_user` lacks `CREATEDB`/schema `CREATE`) | — | — | — | Wired in CI & `staging-validate.sh` |
| Docker builds, Compose startup & restart recovery | Not executed | — | — | — | Wired in CI & `staging-validate.sh` |
| Real Redis 7.4 server multi-instance test | Not executed | — | — | — | Wired in CI & `staging-validate.sh` |
| Real SQL Server → Parquet → Polars → ClickHouse E2E & 1k/100k/1M native benchmarks | Not executed | — | — | — | Wired in CI & `staging-validate.sh` |

---

## 4. Acceptance Criteria Status (Phase 4)

- [ ] Both Docker images build successfully *(not runnable locally; no Docker daemon)*.
- [ ] Full Docker Compose deployment starts successfully *(not runnable locally; `docker-compose.staging.yml` + `staging-validate.sh` ready)*.
- [ ] Clean PostgreSQL migration from empty DB succeeds *(`apply-migrations.ts --dry-run` passes for `0000`–`0007`; live `ai_studio_app_user` lacks `CREATEDB`/`SUPERUSER`/`CREATE` on database/public schema; blank PG 16 double-run wired in CI & `staging-validate.sh`)*.
- [ ] Redis distributed rate limiting works across multiple instances *(Edge/Node delegation + 429 enforcement + anti-spoofing + RESP2 PING probe implemented & unit-tested over ephemeral TCP server; live Redis 7.4 test pending staging)*.
- [x] Worker authentication works with actual PostgreSQL state *(active, invalid, revoked, inactive, expired `expires_at`, rotated, and DB revocation dominance verified live on PG 18.7)*.
- [x] Cross-runtime encryption & key rotation verified *(Node.js -> Python real AES-256-GCM + HKDF-SHA256 + HMAC-SHA256 verified 9/9 via OpenSSL 3 `libcrypto.so.3` including Persian Unicode; key rotation verified live in TS and Python unit tests)*.
- [ ] Real SQL Server extraction succeeds *(requires live SQL Server + ADBC driver; `scripts/init-sqlserver-staging.sql` ready)*.
- [ ] Native Polars and PyArrow execution succeeds *(not installed locally)*.
- [ ] Actual Parquet staging and recovery succeed *(atomic `.tmp`+`fsync`+`os.replace()` unit-tested; native PyArrow staging pending staging)*.
- [ ] Real ClickHouse insertion succeeds *(idempotency tokens & mid-write cancellation unit-tested; live ClickHouse pending staging)*.
- [ ] Native 1K / 100K / 1M benchmarks pass *(only Phase 3 stdlib fallback 1k/100k measured previously; native benchmarks pending staging)*.
- [ ] Visual pipeline execution works end-to-end through live browser UI + worker *(backend 6-node DAG persistence, publish, claim, log, complete, and cancel verified live on PG 18.7 via `verify-visual-pipeline.ts`; full UI + Python worker execution pending staging)*.
- [x] Worker recovery, lease fencing, stale callbacks, cancellation, and 5-worker contention pass *(verified live on PG 18.7)*.
- [ ] Destination idempotency guarantees tested against live ClickHouse *(documented & unit-tested; live server test pending)*.
- [x] Cross-tenant access checks pass *(verified live on PG 18.7; all 99 API handlers route through auth/rate-limit helpers or live health probe; RLS deferred with rationale)*.
- [x] Observability health probe checks live DB & live Redis `PING` *(implemented in `health.ts` + `/api/v1/health/route.ts`)*.
- [ ] CI integration workflows execute successfully *(updated `.github/workflows/ci.yml` with `redis-integration`, migration `0007` check, native Python import check, Compose restart test, and scheduled/manual E2E trigger; not executed in GitHub Actions yet)*.
- [x] Deployment, architecture, and readiness docs match actual code.

---

## 5. Staging Validation Commands (Reproducible)

Run the entire multi-service staging stack (PostgreSQL 16.6, Redis 7.4.2, ClickHouse 24.8.8.17, SQL Server 2022, OTel Collector 0.114.0, two control-plane replicas, and two Python workers) with one script:

```bash
chmod +x scripts/staging-validate.sh
./scripts/staging-validate.sh
```

Or run individual checks:

```bash
# 1. Clean PostgreSQL 16 migrations (run twice for idempotency) + recovery/auth/isolation + visual pipeline
npx tsx scripts/apply-migrations.ts
npx tsx scripts/apply-migrations.ts
npx tsx --tsconfig apps/web/tsconfig.json --test --test-concurrency=1 \
  scripts/integration-postgres.test.ts scripts/integration-recovery-isolation.test.ts
npx tsx --tsconfig apps/web/tsconfig.json scripts/verify-visual-pipeline.ts

# 2. Live Redis 7.4 distributed rate limiting
REDIS_URL=redis://127.0.0.1:6379 npx tsx --tsconfig apps/web/tsconfig.json \
  --test scripts/integration-redis-ratelimit.test.ts

# 3. Cross-runtime Node.js -> Python encryption compatibility
npx tsx --tsconfig apps/web/tsconfig.json scripts/verify-cross-runtime-encryption.ts

# 4. Real SQL Server -> Parquet -> Polars -> ClickHouse E2E (1k / 100k / 1M rows)
PYTHONPATH=etl_engine CLICKHOUSE_HOST=127.0.0.1 IT_SQLSERVER_ADBC_URI="<uri>" IT_DATASET_ROWS=1000000 \
  python3 -m unittest etl_engine/tests/integration_sqlserver_parquet_clickhouse.py -v
```
