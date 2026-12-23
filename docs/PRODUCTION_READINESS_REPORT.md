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
4. **Edge middleware vs. self-hosted TCP Redis finding (documented — not hidden)**: Next.js Edge `middleware.ts` cannot open raw TCP sockets (`net.connect`), so `REDIS_URL=redis://redis:6379` in Compose currently leaves Edge middleware in `redis_configured_unattached` mode (visible in `X-RateLimit-Mode` and `/api/v1/health`). Full distributed enforcement in Edge middleware requires an HTTP Redis REST gateway or moving rate-limit enforcement into Node.js route handlers.

---

## 2. Environment Inventory

- **OS**: Debian GNU/Linux 12 (bookworm), `4.19.0-gvisor x86_64`, `4.0 GiB` RAM, `503G` free disk (unprivileged `appuser`).
- **Installed**: Node.js `v22.24.0`, npm `10.9.9`, Python `3.11.2`, git `2.34.1`, curl `7.88.1`, OpenSSL.
- **Live database**: Cloud SQL **PostgreSQL 18.7** (`ai_studio_app_user`; `can_create_public: false`, `rolsuper: false`). Schema summary: **43 base tables**, **104+ indexes** (incl. new `worker_identities_expires_at_idx`), **69 foreign keys**, **10 unique constraints**, **43 primary keys**.
- **Unavailable in container**: `docker`, `podman`, `docker.sock`, `pip3`, `redis-server`, `clickhouse-server`, `sqlcmd`, `psql`, and all third-party Python packages (`fastapi`, `uvicorn`, `polars`, `pyarrow`, `duckdb`, `adbc_driver_manager`, `clickhouse_connect`, `cryptography`, `redis`, `pyodbc`, `pymssql`, `pydantic`, `httpx`).

---

## 3. Executed Test Matrix

| Suite / Command | Passed | Failed | Skipped | Duration | Level |
| --- | --- | --- | --- | --- | --- |
| `npx tsx scripts/verify-migrations.ts --strict-journal` | 43 tables / 8 migrations | 0 | 0 | ~2s | Unit-tested |
| `npm run web:lint` & `npm run lint` (`tsc --noEmit`) | PASS (0 errors) | 0 | 0 | — | Unit-tested |
| `npx tsx --tsconfig apps/web/tsconfig.json --test apps/web/src/server/__tests__/*.test.ts` | **70** | 0 | 0 | `9.30s` | Unit-tested |
| Legacy TS unit tests (`node --import tsx --test ...`) | **68** | 0 | 0 | `10.29s` | Unit-tested |
| `PYTHONPATH=etl_engine python3 -m unittest discover -s etl_engine/tests -v` | **80** | 0 | 0 | `1.43s` | Unit-tested |
| `npx tsx --tsconfig apps/web/tsconfig.json --test --test-concurrency=1 scripts/integration-postgres.test.ts scripts/integration-recovery-isolation.test.ts scripts/integration-redis-ratelimit.test.ts` | **2** | 0 | **1** (`REDIS_URL` unset) | `5.30s` | Integration-tested (PG 18.7) |
| `npx tsx scripts/provision-worker.ts list` (against live PG 18.7 incl. `expires_at`) | PASS (`[]`) | 0 | 0 | ~3s | Integration-tested |
| `cloudsql.UpdateSchema` + `ExecuteSql` column/index verification | PASS (`expires_at` + index live) | 0 | 0 | — | Integration-tested |
| `npm run web:build` & root Vite build | PASS | 0 | 0 | — | Build-tested |
| Docker builds, Compose startup & restart recovery | Not executed | — | — | — | Implemented (CI only) |
| Real Redis server multi-instance test (`redis-integration` CI job) | Not executed | — | — | — | Implemented (CI only) |
| Real SQL Server → Parquet → Polars → ClickHouse E2E & 1k/100k/1M native benchmarks | Not executed | — | — | — | Implemented (CI/staging) |

---

## 4. Acceptance Criteria Status (Phase 4)

- [ ] Both Docker images build successfully *(not runnable locally; no Docker daemon)*.
- [ ] Full Docker Compose deployment starts successfully *(not runnable locally)*.
- [ ] Clean PostgreSQL migration from empty DB succeeds *(`apply-migrations.ts` wired in CI; live Cloud SQL app role lacks `CREATE` on `public` schema; `0007` pushed & verified via `cloudsql.UpdateSchema`)*.
- [ ] Redis distributed rate limiting works across multiple instances *(real test script + CI service job added; skipped locally without `REDIS_URL`; Edge TCP Redis caveat documented)*.
- [x] Worker authentication works with actual PostgreSQL state *(active, invalid, revoked, inactive, expired `expires_at`, rotated, and DB revocation dominance verified live on PG 18.7)*.
- [x] Encryption key rotation works across independent key rings *(verified live in TS Scenario F and Python unit test; rolling multi-container test pending staging)*.
- [ ] Real SQL Server extraction succeeds *(requires live SQL Server + ADBC driver)*.
- [ ] Native Polars and PyArrow execution succeeds *(not installed locally)*.
- [ ] Actual Parquet staging and recovery succeed *(atomic `.tmp`+`fsync`+`os.replace()` unit-tested; native PyArrow staging pending staging)*.
- [ ] Real ClickHouse insertion succeeds *(idempotency tokens & mid-write cancellation unit-tested; live ClickHouse pending staging)*.
- [ ] Native 1K / 100K / 1M benchmarks pass *(only Phase 3 stdlib fallback 1k/100k measured previously; native benchmarks pending staging)*.
- [ ] Visual pipeline execution works through live Meridian UI + worker *(pending staging Compose stack)*.
- [x] Worker recovery, lease fencing, stale callbacks, cancellation, and 5-worker contention pass *(verified live on PG 18.7)*.
- [ ] Destination idempotency guarantees tested against live ClickHouse *(documented & unit-tested; live server test pending)*.
- [x] Cross-tenant access checks pass *(verified live on PG 18.7; 92/93 `/api/v1/*` routes enforced; RLS deferred with rationale)*.
- [x] Observability health probe checks live DB & reports degraded limiter *(implemented in `health.ts` + `/api/v1/health/route.ts`)*.
- [ ] CI integration workflows execute successfully *(updated `.github/workflows/ci.yml` with `redis-integration`, migration `0007` check, native Python import check, Compose restart test, and scheduled/manual E2E trigger; not executed in GitHub Actions yet)*.
- [x] Deployment, architecture, and readiness docs match actual code.

---

## 5. Staging Validation Commands (Reproducible)

```bash
# 1. Clean PostgreSQL 16 migrations + live recovery/auth/isolation suite
npx tsx scripts/apply-migrations.ts
npx tsx --tsconfig apps/web/tsconfig.json --test --test-concurrency=1 \
  scripts/integration-postgres.test.ts scripts/integration-recovery-isolation.test.ts

# 2. Live Redis 7.4 distributed rate limiting
REDIS_URL=redis://127.0.0.1:6379 npx tsx --tsconfig apps/web/tsconfig.json \
  --test scripts/integration-redis-ratelimit.test.ts

# 3. Full Docker builds, Compose stack, native Python driver check & restart recovery
docker compose config --quiet
docker compose up -d --build
docker compose exec -T web npx tsx scripts/apply-migrations.ts
docker compose exec -T etl-worker python -c "import fastapi, uvicorn, polars, pyarrow, duckdb, adbc_driver_manager, clickhouse_connect, cryptography; print('OK')"
docker compose restart web etl-worker

# 4. Real SQL Server -> Parquet -> Polars -> ClickHouse E2E (1k / 100k / 1M rows)
PYTHONPATH=etl_engine CLICKHOUSE_HOST=127.0.0.1 IT_SQLSERVER_ADBC_URI="<uri>" IT_DATASET_ROWS=1000000 \
  python3 -m unittest etl_engine/tests/integration_sqlserver_parquet_clickhouse.py -v
```
