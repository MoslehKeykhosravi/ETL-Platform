# Meridian Deployment Guide

Last updated: `2026-12-23`  
Architecture reference: `docs/PRODUCTION_ARCHITECTURE.md`  
Readiness reference: `docs/PRODUCTION_READINESS_REPORT.md`

This guide covers staging and production deployment of the canonical Meridian stack (`apps/web/` Next.js control plane, `etl_engine/` Python ETL worker, PostgreSQL, Redis, ClickHouse, and OpenTelemetry Collector).

---

## 1. Infrastructure Requirements

| Component | Recommended Minimum (Staging) | Recommended Production Baseline | Notes |
| --- | --- | --- | --- |
| **Control Plane (`web`)** | 1 replica, 2 vCPU, 2 GB RAM | 2+ replicas, 2–4 vCPU, 4 GB RAM | Stateless Next.js 15 server; requires Redis for shared rate limiting. |
| **ETL Worker (`etl-worker`)** | 1 replica, 2 vCPU, 4 GB RAM, 20 GB temp disk | 2+ replicas, 4+ vCPU, 8+ GB RAM, fast SSD scratch volume | Disk-backed streaming DAG & Parquet staging require writable scratch space (`PARQUET_STORAGE_ROOT`). |
| **PostgreSQL** | 16.6+, 2 vCPU, 4 GB RAM, 50 GB SSD | Managed HA PostgreSQL 16+, automated backups, PITR | System of record for 43 tables, durable queue, leases, and `worker_identities`. |
| **Redis** | 7.4+, 1 GB RAM | Managed Redis 7.4+ with AUTH/TLS | Required when running multiple `web` replicas (`RATE_LIMIT_BACKEND=redis`). |
| **ClickHouse** | 24.8+, 2 vCPU, 8 GB RAM, 100 GB SSD | Replicated ClickHouse cluster, tiered object storage | Analytical destination warehouse. |
| **OpenTelemetry Collector** | 0.114+, 0.5 vCPU, 512 MB RAM | Dedicated collector forwarding to APM/SIEM | Optional but recommended for traces/metrics. |
| **Reverse Proxy / Ingress** | TLS 1.3 terminator (Nginx, Envoy, ALB, Cloud Run) | HA ingress with strict forwarded-header overwrite | Required before enabling `TRUST_PROXY_HEADERS=true`. |

Runtime prerequisites: **Node.js `>=22.12.0`** (`.nvmrc` pinned to `22`), **Python `3.12`**, **Docker Engine 24+**, and **Docker Compose v2**.

---

## 2. Required & Optional Environment Variables

Copy `.env.example` to `.env` and populate all secrets from your secret manager (never commit `.env`).

### Control Plane (`web`)
| Variable | Required | Default / Example | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | Yes | `production` | Enables strict production security checks. |
| `SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD` | Yes | `postgres`, `5432`, `meridian` | PostgreSQL connection parameters. |
| `SECRET_ENCRYPTION_KEY` | Yes | 32+ random bytes (base64/hex) | Encrypts stored connection credentials at rest. |
| `CREDENTIAL_ENVELOPE_KEY` | Yes | 32+ random bytes (**distinct** from worker token) | Primary key for short-lived worker credential envelopes. |
| `CREDENTIAL_ENVELOPE_PREVIOUS_KEYS` | Rotation | Comma-separated previous keys | Enables zero-downtime decryption during envelope key rotation. |
| `ETL_WORKER_DISPATCH_MODE` | Yes | `pull` | Keep `pull` to avoid push/pull duplicate job claims. |
| `ETL_ALLOW_LEGACY_SHARED_WORKER_TOKEN` | Yes | `false` | Leave `false` in production; disables shared bearer token fallback. |
| `ETL_WORKER_TOKENS_JSON` | Optional | `{}` | Scoped env-registry workers before/alongside DB identities. |
| `RATE_LIMIT_BACKEND` | Prod: Yes | `redis` (local dev: `memory`) | Selects distributed vs. process-local rate limiter. |
| `REDIS_URL` | When `redis` | `rediss://:pass@host:6379/0` | Connection URI for Node.js RESP2 TCP/TLS limiter client. |
| `RATE_LIMIT_MULTIPLIER` | Optional | `1.0` | Scales all category quotas proportionally. |
| `TRUST_PROXY_HEADERS` | Behind proxy | `false` (enable only behind trusted ingress) | Allows parsing `X-Forwarded-For` / `X-Real-IP`. |
| `TRUSTED_PROXY_HOPS` | Behind proxy | `1` | Right-side hop count used to select the true client IP. |
| `OTEL_SERVICE_NAME` | Optional | `meridian-control-plane` | Telemetry service identity. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Optional | `http://otel-collector:4318` | OTLP collector endpoint. |

### ETL Worker (`etl-worker`)
| Variable | Required | Default / Example | Purpose |
| --- | --- | --- | --- |
| `ETL_WORKER_ID` | Yes | `worker-prod-01` | Must match the provisioned identity in `worker_identities`. |
| `ETL_WORKER_TOKEN` | Yes | `mwrk_<id>_<secret>` | Per-worker bearer token (`scripts/provision-worker.ts`). |
| `CONTROL_PLANE_URL` | Yes | `http://web:3000` | Base URL for `/api/internal/v1/*` endpoints. |
| `PARQUET_STORAGE_ROOT` | Yes | `/var/lib/meridian/parquet` | Tenant-isolated Parquet landing/transformed/rejected storage. |
| `ETL_CHECKPOINT_DIR` | Yes | `/var/lib/meridian/checkpoints` | Atomic JSON checkpoint & lock directory. |
| `PARQUET_COMPRESSION` | Optional | `zstd` | `zstd`, `snappy`, `gzip`, or `none`. |
| `ETL_WATERMARK_OVERLAP_MINUTES` | Optional | `5` | Incremental lookback window for late-arriving rows. |
| `CLICKHOUSE_HOST`, `CLICKHOUSE_PORT`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_DATABASE`, `CLICKHOUSE_SECURE` | Optional default | `clickhouse`, `8123` | Default ClickHouse settings (overridden per job by credential envelopes). |

---

## 3. PostgreSQL Setup

1. Provision PostgreSQL 16.6+ with dedicated roles:
   - **Migration role** (DDL privileges on the application schema).
   - **Runtime role** (`SELECT`, `INSERT`, `UPDATE`, `DELETE` only — no `DROP TABLE` / `SUPERUSER`).
2. Verify offline migration integrity before connecting:
   ```bash
   npx tsx scripts/verify-migrations.ts --strict-journal
   ```
   Expected result: **43 tables**, **8 migrations** (`0000`–`0007`), `0` warnings.
3. Apply migrations using the advisory-locked runner:
   ```bash
   npx tsx scripts/apply-migrations.ts
   ```
   The runner acquires PostgreSQL advisory lock `7483920192837465` so concurrent container startups cannot race.
4. Confirm schema readiness: verify `worker_identities` (including `expires_at` + `worker_identities_expires_at_idx`), `tags`, `entity_tags`, `execution_jobs.lease_generation`, and `execution_jobs.lease_token` exist.

---

## 4. Redis Setup (Distributed Rate Limiting)

1. Deploy Redis `7.4.2-alpine` (or managed HA Redis) on a private network with `requirepass` / ACLs and TLS (`rediss://`) in production.
2. Enable memory limits and eviction policy (`maxmemory-policy allkeys-lru` or `volatile-lru`) since rate-limit sorted sets carry explicit `PEXPIRE` TTLs.
3. Set on every `web` replica:
   ```bash
   RATE_LIMIT_BACKEND=redis
   REDIS_URL=rediss://:<password>@redis.internal:6379/0
   ```
4. Verify via `GET /api/v1/health`:
   - `securityReadiness.rateLimitBackend` should be `"redis"`.
   - `securityReadiness.rateLimitMode` should be `"redis_distributed"` (when attached via HTTP Redis REST endpoint in Edge middleware or `NodeRedisRateLimitStore` in Node.js handlers).
   - **Important runtime caveat**: Next.js Edge middleware cannot open raw TCP sockets (`redis://`). Self-hosted TCP Redis without an HTTP REST gateway causes Edge middleware to report `redis_configured_unattached` (and `status: "degraded"` on `/api/v1/health`) rather than silently claiming distributed protection.
   - Response headers include `X-RateLimit-Mode`.
5. **Failure behavior**: When Redis is unreachable, times out, or fails auth, the limiter transitions visibly to `redis_degraded_local_fallback` or `redis_degraded_fail_closed` (per `RATE_LIMIT_FAILURE_MODE`).

---

## 5. ClickHouse Setup

1. Deploy ClickHouse `24.8.8.17-alpine` (or managed ClickHouse Cloud/cluster) on an internal network with TLS enabled in production (`CLICKHOUSE_SECURE=true`).
2. Create a dedicated ETL writer user scoped to target analytical databases only (avoid using `default` without password).
3. Delivery guarantee alignment by load strategy:
   - `truncate_reload` / `replace`: atomic `EXCHANGE TABLES` swap (`effectively_once_atomic_swap`).
   - `partition_replace` / `time_window_replace`: staging table + `REPLACE PARTITION` (`effectively_once_partition_replace`).
   - `upsert` / `merge` / `scd1`: `ReplacingMergeTree` tables (consumers should query with `FINAL` or `argMax()`).
   - `append`: sends deterministic `insert_deduplication_token` (`at_least_once_with_dedup_token`); ensure ClickHouse deduplication settings remain enabled.

---

## 6. Worker Provisioning

Create a unique identity for every worker instance or pool:

```bash
# Create worker identity in PostgreSQL (prints the plaintext mwrk_ token ONCE)
npx tsx scripts/provision-worker.ts create \
  --worker-id worker-prod-01 \
  --scopes jobs:claim,jobs:heartbeat,jobs:complete,executions:credentials,executions:events \
  --expires-at 2027-01-01T00:00:00Z

# List registered identities (never prints secrets)
npx tsx scripts/provision-worker.ts list

# Optional: generate ETL_WORKER_TOKENS_JSON entry for bootstrap environments
npx tsx scripts/provision-worker.ts generate-env --worker-id worker-prod-01
```

Store the emitted `mwrk_worker-prod-01_<secret>` token in your secret manager and inject it as `ETL_WORKER_TOKEN` on that worker only. Workers can also be provisioned via the `platform_admin`-only API: `POST /api/v1/workers/identities`.

---

## 7. Worker Token Rotation

1. Rotate the identity (zero-leakage atomic replacement in PostgreSQL):
   ```bash
   npx tsx scripts/provision-worker.ts rotate --worker-id worker-prod-01
   ```
   (Or call `POST /api/v1/workers/identities/worker-prod-01/rotate` as `platform_admin`.)
2. Update `ETL_WORKER_TOKEN` in the worker's secret manager entry.
3. Restart the worker container cleanly; it will finish draining or gracefully release its lease and reconnect with the new credential.
4. To permanently disable a compromised worker, revoke it immediately:
   ```bash
   npx tsx scripts/provision-worker.ts revoke --worker-id worker-prod-01
   ```
   Because PostgreSQL `worker_identities` status is authoritative, a revoked worker is rejected immediately even if its ID remains in `ETL_WORKER_TOKENS_JSON` or legacy settings.

---

## 8. Encryption Key Configuration & Rotation

1. Generate independent cryptographic keys (minimum 24 characters; 32 random bytes base64 recommended):
   ```bash
   openssl rand -base64 32   # SECRET_ENCRYPTION_KEY
   openssl rand -base64 32   # CREDENTIAL_ENVELOPE_KEY (must differ from ETL_WORKER_API_TOKEN)
   ```
2. **Zero-downtime rotation of `CREDENTIAL_ENVELOPE_KEY`**:
   1. Move the current `CREDENTIAL_ENVELOPE_KEY` into `CREDENTIAL_ENVELOPE_PREVIOUS_KEYS` (comma-separated if rotating multiple times).
   2. Set a newly generated key as `CREDENTIAL_ENVELOPE_KEY`.
   3. Roll out updated `web` replicas (new envelopes use the new primary key; in-flight envelopes signed with the previous key still decrypt).
   4. Wait at least longer than the maximum job lease TTL (e.g., 15–30 minutes).
   5. Remove the retired key from `CREDENTIAL_ENVELOPE_PREVIOUS_KEYS` and redeploy.
3. Verify `GET /api/v1/health` reports `credentialEnvelopeKeyConfigured: true` and `credentialEnvelopeKeyIndependent: true`.

---

## 9. Docker & Compose Deployment

`docker-compose.yml` uses pinned tags, loopback-only host bindings for data stores, `no-new-privileges:true`, healthchecks on all services, and strict dependency ordering (`etl-worker` waits for healthy `web`).

```bash
# 1. Validate rendered Compose configuration
docker compose config

# 2. Build both production images (Next.js control plane + Python ETL worker)
docker compose build

# 3. Start infrastructure and verify health
docker compose up -d postgres redis clickhouse otel-collector
docker compose ps

# 4. Run database migrations once
docker compose run --rm web npx tsx scripts/apply-migrations.ts

# 5. Start control plane and worker
docker compose up -d web etl-worker
docker compose ps
```

Ensure `PARQUET_STORAGE_ROOT` and `ETL_CHECKPOINT_DIR` are backed by persistent SSD volumes in staging/production.

---

## 10. Reverse-Proxy Configuration

When placing `web` behind Nginx, Envoy, Caddy, or a cloud load balancer:
1. Terminate TLS 1.2/1.3 at the proxy and reject plain HTTP externally.
2. Overwrite or append `X-Forwarded-For` cleanly so untrusted client-supplied values cannot appear at the trusted right-hand offset.
3. Set `TRUST_PROXY_HEADERS=true` and `TRUSTED_PROXY_HOPS=<exact_proxy_count>` (typically `1` for a single ingress/LB, `2` for CDN + LB).
4. Set reasonable timeouts for long-running read/export calls while keeping `/api/v1/health` unauthenticated for liveness/readiness probes.
5. Never expose PostgreSQL (`5432`), Redis (`6379`), ClickHouse (`8123`/`9000`), or `/api/internal/v1/*` directly to the public internet.

---

## 11. Health Checks

| Service | Endpoint / Probe | Expected Result |
| --- | --- | --- |
| Control Plane | `GET /api/v1/health` | HTTP `200` + `status: "ok"` when healthy; HTTP `503` + `status: "degraded"` when configured PostgreSQL fails `SELECT 1`; `status: "degraded"` if rate limiter is unattached/degraded |
| ETL Worker | `GET http://etl-worker:8080/health` | HTTP `200` |
| PostgreSQL | `pg_isready -U $SQL_USER -d $SQL_DB_NAME` | Exit `0` |
| Redis | `redis-cli ping` (with auth if set) | `PONG` |
| ClickHouse | `GET http://clickhouse:8123/ping` | `Ok.` |

Use `/api/v1/health` for orchestrator readiness probes and inspect `securityReadiness.rateLimitMode` after every deployment.

---

## 12. Backup & Restore

- **PostgreSQL** (critical — contains metadata, versions, credentials, queue, and audit logs):
  - Take automated daily base backups plus continuous WAL archiving (PITR).
  - Test restore to an isolated staging database monthly and run `npx tsx scripts/verify-migrations.ts --strict-journal`.
- **ClickHouse** (analytical destination):
  - Enable periodic `BACKUP DATABASE` to object storage or replicate across nodes.
  - Because Meridian stages raw/transformed Parquet files and supports idempotent reload strategies, tables can also be re-materialized from source when needed.
- **Secrets & Encryption Keys**:
  - Back up `SECRET_ENCRYPTION_KEY` and `CREDENTIAL_ENVELOPE_KEY` separately from database backups in an encrypted KMS/HSM vault. Losing `SECRET_ENCRYPTION_KEY` makes stored connection credentials unreadable.
- **Parquet Temp Storage**:
  - Ephemeral scratch volumes do not require long-term backup; failed-run artifacts should be retained on a configurable retention policy (e.g., 7 days) for troubleshooting.

---

## 13. Monitoring & Alerting

Monitor these core signals via OpenTelemetry (`otel-collector`) and log aggregation:
- **Queue depth & oldest queued age** (`execution_jobs` where `status = 'queued'`).
- **Dead-letter count** (`execution_jobs` where `status = 'dead_lettered'`).
- **Lease conflicts & heartbeats** (spikes in `409 Conflict` on `/api/internal/v1/jobs/[id]/heartbeat` indicate worker stalls or network partitions).
- **Authentication rejections** (`401`/`403` spikes on `/api/internal/v1/*`, especially revoked worker retries).
- **Rate-limit mode & 429 rates** (alert immediately if `X-RateLimit-Mode` shifts to `degraded_local_fallback` or `fail_closed` in production).
- **Worker disk usage** (`PARQUET_STORAGE_ROOT` free space threshold alerts at 75% / 90%).

---

## 14. Failure Recovery Procedures

| Scenario | Automatic Behavior | Operator Action |
| --- | --- | --- |
| **PostgreSQL slow startup** | Compose `depends_on` waits for `pg_isready`; health checks report degraded until reachable. | Confirm DB logs and retry migration runner if initial startup timed out. |
| **Worker starts before API** | Worker retries polling and `/health` stays independent. | Check `CONTROL_PLANE_URL` and network policy if retries exceed 2 minutes. |
| **Redis temporary outage** | Limiter transitions visibly to degraded/fail-closed mode (never silently claims distributed protection). | Restore Redis; verify `rateLimitMode` returns to `distributed_redis`. |
| **Worker crash mid-execution** | Lease expires; `claimNextDurableJob()` increments `lease_generation`, issues new `lease_token`, and safely reclaims (or dead-letters after `max_attempts`). Old worker callbacks receive `409`. | Inspect dead-lettered jobs and clean orphaned `.tmp` files via `cleanup_temp_files()` if disk pressure occurs. |
| **API (`web`) restart** | Durable jobs remain in PostgreSQL `execution_jobs`; active workers resume heartbeating once `web` returns. | No manual re-queue required. |
| **Suspected compromised worker** | Revoke identity immediately (`provision-worker.ts revoke`). | Audit recent executions/events for that `workerId` and rotate credentials for affected connections. |

---

## 15. Upgrade & Migration Procedure

1. Review release notes and backup PostgreSQL (snapshot or verified PITR point).
2. Run CI checks on the target commit:
   - `npm ci`
   - `npx tsx scripts/verify-migrations.ts --strict-journal`
   - `npm run web:lint && npm run web:build`
   - Python unit suite + `postgres-integration` + Compose smoke test.
3. Build and push new versioned container images (`web` and `etl-worker`).
4. Run forward-only database migrations once with the advisory-locked runner:
   ```bash
   docker compose run --rm web npx tsx scripts/apply-migrations.ts
   ```
5. Roll out updated `web` replicas first (maintaining backward compatibility with active workers).
6. Roll out updated `etl-worker` replicas after `web` health checks pass (`GET /api/v1/health`).
7. Run a small smoke pipeline and verify completion, reconciliation, `rateLimitMode: "distributed_redis"`, and zero unexpected `401`/`409` spikes.
8. **Rollback**: Keep previous container image tags available. Because migrations are forward-only and non-destructive, roll back application images cleanly without dropping schema objects unless a dedicated down-migration plan is approved.
