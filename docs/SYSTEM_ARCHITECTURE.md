# Meridian DataOps — Architecture & Documentation Index

This `/docs` directory holds synchronized architecture, domain, database, security, and roadmap specifications for Meridian DataOps.

## Completed (Phase 1 — Foundation & Operational Control Plane)
1. **Product Identity & Design System** — Dual-theme (Light/Dark), bilingual (English LTR / Persian RTL with Estedad font), restrained violet enterprise palette.
2. **PostgreSQL Persistence** — Cloud SQL for PostgreSQL schema with 16 relational tables covering tenants, users/RBAC, encrypted secret references, connections, metadata assets, schema changes, pipelines, immutable versions, executions, quality rules, structured application & execution logs, audit trail, and settings.
3. **Authentication & Security** — Firebase Auth bearer verification on all protected `/api/v1/*` routes, 7-tier RBAC matrix, AES-256-GCM envelope encryption for connection credentials, SSRF metadata blocking on TCP connection probes.
4. **Decoupled Python Data Plane Scaffold** — `/etl_engine` FastAPI service contract, Pydantic models, tenant-isolated Parquet path layout, connector protocol, Dockerfile, and pytest suite.

## Required External Environment Variables
- `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` (PostgreSQL operational DB & logs)
- `SECRET_ENCRYPTION_KEY` (optional 64-char hex master key for AES-256-GCM vault envelopes)
- `ETL_WORKER_API_URL`, `ETL_WORKER_API_TOKEN` (Python FastAPI Data Plane)
- `AIRFLOW_API_URL`, `AIRFLOW_API_TOKEN` (External Apache Airflow orchestrator)
- `CLICKHOUSE_HOST`, `CLICKHOUSE_PORT` (Analytical warehouse destination)
- `REDIS_HOST`, `REDIS_PORT` (Optional distributed lock/queue broker)
- `PARQUET_STORAGE_ROOT` (Tenant-isolated Parquet landing root)

## Completed (Phase 2 — Decoupled Python Data Plane Engine)
1. **Connectors (`etl_engine/app/connectors/`)** — Granular capability protocols, concrete `SqlServerAdbcConnector` (metadata discovery, PK lookup, row count estimation, parameterized Arrow RecordBatch streaming, transient error classification), and `ClickHouseLoader` with atomic `EXCHANGE TABLES`, `REPLACE PARTITION`, and `ReplacingMergeTree` load planners.
2. **Metadata-Driven Extraction & Transforms** — Parameterized SQL Server extraction planner covering `full`, `watermark` (with overlap lookback), `composite_watermark`, `key_range`, `time_window`, `cdc`, and `snapshot`, adaptive memory-bounded batch sizing, and declarative Polars transform runner (`select`, `rename`, `cast`, `trim`, `upper`, `lower`, `deduplicate`, `not_null_filter`, `range_filter`, `drop_columns`) with quarantine routing and zero `eval`/`exec`.
3. **Parquet Storage & Security** — Tenant-isolated path confinement, ZSTD rolling Parquet writer, atomic SHA-256 execution manifests, failure-preserving cleanup, strict identifier allowlisting, read-only custom query guard, and env-ref-only credential resolution.
4. **Checkpoints, Reconciliation & Recovery** — Atomic `CheckpointStore`, stale-recoverable `ExecutionLock`, exponential backoff retry wrapper, row-count & checksum reconciliation, monotonic watermark commit guard, full `ExecutionEngine` lifecycle, FastAPI REST endpoints (`/v1/executions`, metrics, logs, cancel, retry, reload) with optional constant-time bearer auth, `docker-compose.yml`, and `unittest` suite.

## Completed (Phase 3 — Versioning Diff, Historical Backfill & Templates)
1. **Pipeline Versioning Diff Viewer (`VersionDiffViewer.tsx`)** — Reusable field-level diff engine (`src/shared/lib/pipeline-phase3.ts`) comparing any two immutable snapshots with breaking/warning/compatible impact badges, raw JSON comparison toggle, and immutable "Restore as New Version" rollback (`POST /api/v1/pipelines/:id/rollback`), embedded in both the Pipelines drawer and Version Control page.
2. **Historical Time-Window Backfill Modal (`BackfillModal.tsx`)** — Half-open `[start, end)` window planner supporting single, daily, weekly, and monthly chunking (capped safely at 60 windows), partition-key preview table, atomic `time_window_replace` vs `append` guidance, and persisted PostgreSQL queue submission (`POST /api/v1/pipelines/:id/backfill`).
3. **Pipeline Templates (`PipelineTemplatesDialog.tsx`)** — Six curated metadata-driven ETL blueprints (`GET /api/v1/pipeline-templates`) pre-configuring extraction strategy, ClickHouse load semantics, batch size, parallelism, cron schedule, and tags directly into the pipeline creation dialog.

## Completed (Phase 4 — Airflow Sync, Worker Heartbeats & Alerting Webhooks)
1. **Live Apache Airflow DAG Sync (`airflow-client.ts`, `SchedulesPage.tsx`)** — Reconciles scheduled PostgreSQL pipelines against Airflow REST API (`/api/v1/dags`), surfaces `synced`/`missing_in_airflow`/`schedule_mismatch`/`paused_in_airflow`/`not_configured` status, and supports trigger and pause/resume actions with audit logging. Optional local Airflow services live behind the `airflow` profile in `docker-compose.yml`; ETL execution remains on the Meridian Python worker.
2. **Worker Heartbeat Registry (`platform-repo.ts`, `AdminPages.tsx`, `etl_engine/app/execution/heartbeat.py`)** — Constant-time bearer-authenticated `POST /api/v1/workers/heartbeat` (or authenticated user), server-computed `online`/`stale`/`offline` health classification, and live Worker Heartbeat Registry panel on Infrastructure.
3. **Encrypted Alerting Webhooks (`alert-dispatcher.ts`, `GovernancePages.tsx`)** — AES-256-GCM encrypted Slack, Microsoft Teams, Email relay (`SMTP_WEBHOOK_URL`), and Custom HTTPS webhook channels with SSRF host blocking, masked target display, event subscriptions, and live test delivery.

## Completed (Phase 5 — Column-Level Lineage, Schema Drift Polling & Data Contracts)
1. **Column-Level Lineage Parser (`phase5-governance.ts`, `LineageSection.tsx`)** — Read-only SQL `SELECT` parser and declarative transform-step lineage extractor with JOIN/alias resolution, cast/string/aggregation classification, and click-to-trace downstream blast radius explorer (`GET /api/v1/lineage/graph`, `POST /api/v1/lineage/parse`).
2. **Automated Schema Drift Polling (`CatalogPage.tsx`, `platform-repo.ts`)** — Baseline-to-observed schema diff engine classifying `compatible`/`warning`/`breaking` transitions, deduplicated `schema_changes` persistence, honest `worker_not_configured` reporting when `ETL_WORKER_API_URL` is unset, and steward `Approve`/`Block` resolution workflow (`GET /api/v1/schema-drift/status`, `POST /api/v1/schema-drift/poll`, `PATCH /api/v1/schema-changes/:id/resolve`).
3. **Data Contracts Enforcement (`ContractsSection.tsx`, `etl_engine/app/quality/contracts.py`)** — Full producer/consumer contract registry checking required columns, type compatibility, primary keys, minimum row volume, freshness SLAs, and unresolved breaking drift (`GET/POST/DELETE /api/v1/contracts`, `POST /api/v1/contracts/:id/evaluate`), mirrored in the decoupled Python Data Plane.

## Completed (Phase 6 — CDC Log Readers, Git Integration & Environment Promotion Approvals)
1. **CDC Log Readers (`etl_engine/app/cdc/log_reader.py`, `CdcStreamsSection.tsx`)** — Identifier-quoted SQL Server `sys.fn_cdc_get_all_changes_*` query planner, PostgreSQL `wal2json` logical replication decoder, atomic forward-only `CdcOffsetStore`, hard-delete tombstone compaction, and Control Plane stream registry with honest `not_configured` status when `ETL_WORKER_API_URL` is unset (`/api/v1/cdc/streams`).
2. **Git Integration & GitOps Manifests (`GitIntegrationSection.tsx`, `phase6-release.ts`)** — HTTPS-only repository configuration with SSRF/loopback host blocking, path-traversal protection, AES-256-GCM encrypted PAT storage (`git_repository_secret`), and deterministic secret-redacted JSON pipeline manifest exports with SHA-256 checksums (`/api/v1/git/config`, `/api/v1/git/export/:pipelineId`, `/api/v1/git/sync`).
3. **Environment Promotion Approvals (`PromotionsSection.tsx`, `v1-router.ts`)** — Sequential `development → test → staging → production` promotion gates, separation of duties enforcement (`approverEmail !== requesterEmail` for production), audit logging, and atomic PostgreSQL environment promotion upon approval (`/api/v1/promotions`, `/api/v1/promotions/:id/approve`, `/api/v1/promotions/:id/promote`).

## Roadmap Status
All six roadmap phases (Phases 1–6) are implemented.

