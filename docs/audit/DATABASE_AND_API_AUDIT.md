# Database Schema, Migrations & API Surface Audit

---

## 1. Migration & Table Inventory (`src/db/schema.ts`)

Total verified Drizzle `pgTable(` definitions in `src/db/schema.ts` (830 lines): **34 tables**, organized across 3 SQL migrations in `drizzle/`:

1. `drizzle/0000_baseline_existing_16_tables.sql` (16 baseline tables)
   - `tenants` (line 15)
   - `users` (line 31)
   - `tenantUsers` (line 42)
   - `secretReferences` (line 59)
   - `connections` (line 73)
   - `connectionHealthHistory` (line 112)
   - `metadataAssets` (line 131)
   - `schemaChanges` (line 165)
   - `pipelines` (line 190)
   - `pipelineVersions` (line 228)
   - `pipelineExecutions` (line 249)
   - `qualityRules` (line 285)
   - `applicationLogs` (line 309)
   - `executionLogs` (line 330)
   - `auditLogs` (line 353)
   - `platformSettings` (line 370)
2. `drizzle/0001_enterprise_enhancements.sql` (11 enterprise tables)
   - `etlComponents` (line 380)
   - `runtimeUpdateChecks` (line 392)
   - `runtimeUpdateHistory` (line 410)
   - `runtimeNotifications` (line 427)
   - `pipelineGraphs` (line 445)
   - `pipelineSchedules` (line 468)
   - `nodeExecutions` (line 504)
   - `dataQualityResults` (line 536)
   - `quarantinedRecords` (line 559)
   - `quarantinedRecordCorrections` (line 594)
   - `recordReprocessingHistory` (line 613)
3. `drizzle/0002_phase11_reliability.sql` (7 Phase 11 tables)
   - `extractionCheckpoints` (line 640)
   - `schemaEvolutionVersions` (line 674)
   - `tenantResourceQuotas` (line 697)
   - `observabilityMetrics` (line 720)
   - `benchmarkRuns` (line 749)
   - `lineageRecords` (line 780)
   - `pluginRegistry` (line 807)

**Schema Drift vs `apps/web/`**: The newer 18 tables from `0001_enterprise_enhancements.sql` and `0002_phase11_reliability.sql` are wired into the active Express backend (`src/`), while `apps/web/` (deployed by `docker-compose.yml`) primarily serves the original 16-table schema surface.

---

## 2. Database Design Findings

### 2.1 Global `platform_settings` Blob Anti-Pattern (CRITICAL)
Both control planes store multi-tenant operational entities and secrets as untyped global JSON blobs in `platform_settings` with no `tenant_id` column:
- `worker_registry`
- `alert_channels` & `alert_channel_secrets`
- `data_contracts`
- `cdc_streams`
- `git_repository_config` & `git_repository_secret`
- `promotion_requests`

**Consequences**: No foreign-key integrity, no SQL-level tenant isolation, no partial updates without lost-update races, and secrets stored outside `secret_references`.

**Recommendation**: Extract dedicated tables (`alert_channels`, `data_contracts`, `cdc_streams`, `git_repositories`, `promotion_requests`, `worker_nodes`), each with `tenant_id` (except platform-wide `worker_nodes`), `created_at`, `updated_at`, and `secret_ref_key` references into `secret_references`.

### 2.2 Incomplete `pipeline_versions` Snapshots (HIGH)
In **both** `platform-repo.ts` and `apps/web/src/server/modules/pipelines/repository.ts`, publishing a pipeline version omits:
- `pipeline_graphs` payload (`nodesJson`, `edgesJson`, `executionPlanJson`)
- `sourceConnectionId`, `destinationConnectionId`
- `pipelineType`, `environment`, `owner`, `tags`, `name`, `description`

Additionally, `pipeline_graphs` is a single mutable row per pipeline (1:1 `unique(pipelineId)`), overwritten on each save rather than creating immutable graph snapshots linked to `pipeline_versions`.

**Consequences**: Rollback cannot restore previous visual DAGs; execution cannot guarantee it ran the exact published graph definition.

### 2.3 Orphaned `secret_references` (MEDIUM)
Express `deleteConnection` (`platform-repo.ts`) and `updateConnectionRecord` with `clearPassword: true` (`enterprise-repo.ts`) leave dangling rows in `secret_references`. (`apps/web/src/server/modules/connections/repository.ts:141-143` properly deletes the row on connection deletion.)

### 2.4 Missing Structured Observability Columns & Retention (MEDIUM)
- `application_logs` lacks `pipeline_version`, `execution_id`, `node_id`, `worker_id`, and `trace_id`.
- `execution_logs` lacks `pipeline_version`, `node_id`, and `trace_id`.
- No automated log retention / partitioning / TTL purge job exists.

### 2.5 Query Performance & Filtering Gaps (HIGH)
- `listQuarantinedRecords` in `enterprise-repo.ts` fetches the top 200 rows across **all tenants** and filters in JavaScript — breaks tenant isolation and causes incorrect pagination/starvation under load.
- `phase11-router.ts:397,457,469` queries `benchmarkRuns`, `lineageRecords`, and `pluginRegistry` with `limit(100)` globally without tenant filtering.

---

## 3. API Surface Audit

### Route Inventory Counts
- **Active Express API (`src/server/api/`)**: **99 routes** total across:
  - `v1-router.ts` (1,876 lines)
  - `enterprise-router.ts` (759 lines)
  - `phase11-router.ts` (512 lines)
- **Parallel Next.js API (`apps/web/src/app/api/`)**: **56 `route.ts` files**
- **Python Worker API (`etl_engine/app/main.py`)**: **8 FastAPI routes**

### Layering Violation in `phase11-router.ts`
`src/server/api/phase11-router.ts` imports `db` directly (`line 4: import { db } from '../../db/index.ts';`) and executes inline Drizzle queries (`lines 163, 397, 457, 469`) instead of delegating to a repository/service layer. This bypasses shared tenant-scope enforcement and makes unit testing harder.

### API Contract Drift & Missing Parity
| Area | Express (`src/`) | Next.js (`apps/web/`) |
| :--- | :--- | :--- |
| Tenant scoping middleware | **Missing** (`0` `tenantUsers` checks) | **Present** (`auth-service.ts` + repos) |
| RBAC on GET routes | **Partial** (missing on `v1`/`enterprise` reads) | **Present** |
| Visual DAG graph APIs | Present (`/pipelines/:id/graph`) | Missing |
| Draft connection test | Present (`/connections/test-draft`) | Missing |
| Runtime & PyPI APIs | Present (`/runtime/*`) | Missing |
| Quarantine & reprocessing | Present (`/data-quality/quarantine*`) | Missing |
| Schedules CRUD | Present (`/schedules`) | Missing |
| Phase 11 reliability APIs | Present (`phase11-router.ts`) | Missing |
| HTTP dispatch to Python worker | Flat legacy payload only | **None** (`awaiting_dispatch` only) |

### Environment Variable Mismatches
| Variable | `.env.example` | `src/` | `docker-compose.yml` | `apps/web/` |
| :--- | :--- | :--- | :--- | :--- |
| Worker URL | `ETL_WORKER_API_URL` | `ETL_WORKER_API_URL` | `ETL_WORKER_URL` | `ETL_WORKER_URL` |
| Airflow URL | `AIRFLOW_API_URL` | `AIRFLOW_API_URL` | `AIRFLOW_BASE_URL` | `AIRFLOW_BASE_URL ?? AIRFLOW_API_URL` |

---

## 4. Recommended Database & API Remediation Summary

1. Introduce **one canonical API contract** and retire the duplicate control plane after merging `apps/web/` security guarantees with `src/` Enterprise + Phase 11 features.
2. Add SQL migration `0003_security_and_versioning.sql` to:
   - Embed immutable `graph_snapshot_json` (and connection/metadata fields) on `pipeline_versions`.
   - Extract dedicated tenant-scoped tables for `alert_channels`, `data_contracts`, `cdc_streams`, `git_repositories`, and `promotion_requests`.
   - Add `trace_id`, `pipeline_version`, `execution_id`, `node_id`, and `worker_id` indexes on log tables.
   - Add `tenant_id` indexes on `quarantined_records`, `lineage_records`, `benchmark_runs`, and `extraction_checkpoints`.
3. Standardize environment variable names across `.env.example`, `docker-compose.yml`, control plane, and worker (`ETL_WORKER_API_URL`, `AIRFLOW_API_URL`, `SECRET_ENCRYPTION_KEY`, `ETL_WORKER_API_TOKEN`).
4. Move all inline Drizzle queries out of `phase11-router.ts` into a dedicated `phase11-repo.ts` that requires a `TenantScope`.
