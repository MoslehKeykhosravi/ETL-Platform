# Meridian DataOps — Architecture Specification

## 1. Two-Plane Separation

Meridian DataOps strictly separates the **Control Plane** (metadata, tenancy, security, orchestration APIs, UI) from the **Data Plane** (heavy data extraction, transformation, Parquet staging, ClickHouse loading, and CDC log reading).

- **Fallback Control Plane (Preserved):** React 19 SPA (`src/features`, `src/widgets`, `src/shared`) served with Express 4 REST API v1 (`src/server/api/v1-router.ts`) via `tsx server.ts` on port `3000`.
- **Primary Next.js Control Plane (`apps/web`, Phase 1B Scaffold):** Next.js 15.5.31 App Router owning UI routes (`src/app/(dashboard)`, `src/app/(auth)`, `src/app/page.tsx`), shell widgets (`src/widgets/shell`, `src/widgets/overview`), thin Route Handlers (`src/app/api/v1/health/route.ts`), shared contracts/config (`src/shared/*`), security port contracts (`src/server/security/auth-boundary.ts`), canonical schema re-export (`src/server/database/index.ts`), and 9 DDD module boundaries (`src/server/modules/{auth,tenants,users,connections,pipelines,executions,monitoring,quality,settings}`).
- **Data Plane (Independent Service):** Python 3.11+ package under `/etl_engine` (target `services/etl-engine`), exposing FastAPI endpoints (`POST /v1/executions`, status, metrics, logs, cancel, retry, reload) authenticated by bearer token (`ETL_WORKER_API_TOKEN`).

## 2. Database Architecture (PostgreSQL + Drizzle ORM)

### Existing Tables (16 — Preserve, Never Drop)
1. **Identity & Multi-Tenancy:** `tenants`, `users`, `tenant_users`
2. **Vault & Connections:** `secret_references`, `connections`, `connection_health_history`
3. **Catalog & Drift:** `metadata_assets`, `schema_changes`
4. **Pipelines & Runs:** `pipelines`, `pipeline_versions`, `pipeline_executions`
5. **Quality:** `quality_rules`
6. **Observability & Audit:** `application_logs`, `execution_logs`, `audit_logs`
7. **Key-Value Configuration:** `platform_settings` (also houses reserved internal keys: `worker_registry`, `airflow_sync_state`, `alert_channels`, `alert_channel_secrets`, `schema_drift_poll_state`, `data_contracts`, `git_repository_config`, `git_repository_secret`, `promotion_requests`, `cdc_streams`)

### Target Additive Tables (Future Non-Destructive Migrations)
- `roles`, `permissions` (normalized RBAC policy tables supplementing code matrix)
- `pipeline_schedules` (dedicated Airflow DAG sync table)
- `execution_tasks` (per-stage task telemetry under `pipeline_executions`)
- `worker_registrations` (promoted from `platform_settings.worker_registry`)
- `data_quality_results` (historical execution quality scores)
- `notifications` (promoted alert channel/delivery ledger)
- Optional PostgreSQL Row-Level Security (RLS) policies keyed on `app.current_tenant_id`

## 3. Data Plane Flow

```
Microsoft SQL Server / PostgreSQL
        │  (ADBC Arrow RecordBatch streaming / CDC log reader)
        ▼
Python Worker (etl_engine)
        │  (Declarative Polars transforms, quarantine routing, zero eval/exec)
        ▼
Tenant-Isolated Parquet Staging  (/data/tenants/{tenant_id}/pipelines/{pipeline_id}/...)
        │  (ZSTD rolling writer + SHA-256 execution manifest)
        ▼
ClickHouse Analytical Warehouse  (EXCHANGE TABLES / REPLACE PARTITION / ReplacingMergeTree)
        │  (Row-count & checksum reconciliation before monotonic watermark commit)
        ▼
Control Plane API  (Heartbeat, execution status, structured logs → PostgreSQL)
```

## 4. Security Boundaries

- **Authentication:** Firebase Auth ID token verification (`firebase-admin`) for human users; constant-time `ETL_WORKER_API_TOKEN` comparison for worker heartbeats.
- **Credential Vault:** AES-256-GCM encrypted envelopes stored server-side (`secret_references` and reserved `platform_settings` secret keys). Plaintext passwords, tokens, and envelopes are never returned to browsers.
- **SSRF Protection:** Connection host checks block cloud metadata (`169.254.169.254`, `metadata.google.internal`) and private/loopback probes from the Control Plane container; webhook & Git URLs enforce HTTPS-only and block private/loopback hosts.
- **SQL Safety:** Parameterized Drizzle queries in TypeScript; strict identifier allowlisting and parameterized queries in Python extraction and CDC readers.
- **Release Governance:** Sequential promotion stages (`development → test → staging → production`) and separation of duties (`approverEmail !== requesterEmail`) for production approvals.
- **Known Gaps Pending Hardening:** See `docs/PROJECT_STATUS.md` Section 3 (tenant membership scoping, mandatory `SECRET_ENCRYPTION_KEY` in production, worker fail-closed token check, HTTP security headers, and rate limiting).

## 5. External Environment Variables

See `/.env.example`:
- **PostgreSQL:** `SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`
- **Encryption:** `SECRET_ENCRYPTION_KEY` (required persistent 64-char hex key in production)
- **Data Plane & Orchestration:** `ETL_WORKER_API_URL`, `ETL_WORKER_API_TOKEN`, `AIRFLOW_API_URL`, `AIRFLOW_API_TOKEN`, `AIRFLOW_API_USER`, `AIRFLOW_API_PASSWORD`
- **Analytical / Queue / Alerts:** `CLICKHOUSE_HOST`, `CLICKHOUSE_PORT`, `REDIS_HOST`, `REDIS_PORT`, `PARQUET_STORAGE_ROOT`, `SMTP_WEBHOOK_URL`
