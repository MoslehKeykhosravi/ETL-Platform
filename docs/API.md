# Enterprise REST API Enhancements (`/api/v1`)

All new routes are mounted from `src/server/api/enterprise-router.ts` inside `src/server/api/v1-router.ts`, preserving existing Firebase Auth, 7-tier RBAC, Zod validation, and tenant isolation.

## Connections
- `GET /connections/:id/dependencies` — Lists pipelines referencing a connection as source or destination.
- `PATCH /connections/:id` — Updates non-secret settings and optionally rotates/clears the AES-256-GCM secret while preserving connection ID and recording `updatedBy`/`updatedAt`.
- `POST /connections/test-draft` — Validates endpoint syntax or TCP reachability before saving.
- `DELETE /connections/:id` — Returns `409` with dependent pipelines list unless `?force=true` is explicitly passed.

## Component Registry & Runtime Versions
- `GET /components` — Lists central ETL component definitions.
- `GET /runtime/packages` — Returns live Python `importlib.metadata` versions, latest saved PyPI check results, and update history.
- `POST /runtime/check-updates` — Queries allowlisted HTTPS PyPI JSON endpoints (`pypi.org`) and raises `runtime_notifications`.
- `GET /runtime/duckdb` — Dedicated DuckDB runtime status, safety policy, and history.
- `POST /runtime/updates/:id/approve` — Logs an admin-approved upgrade pin (no auto-upgrade).
- `POST /runtime/updates/:id/rollback` — Logs a rollback request.
- `GET /runtime/notifications` / `PATCH /runtime/notifications/:id` — Notification center management.

## Visual Pipeline Designer & Schedules
- `GET /pipelines/:id/graph` / `PUT /pipelines/:id/graph` — Loads/saves versioned DAG graph, validation result, and compiled execution plan.
- `POST /pipelines/:id/graph/validate` — Validates edges/cycles/configuration and returns topological stages.
- `POST /pipelines/:id/graph/auto-layout` — Computes deterministic left-to-right stage coordinates.
- `GET /schedules` / `GET /pipelines/:id/schedule` / `PUT /pipelines/:id/schedule` — Manages persistent schedule policies.

## Executions, Quarantine & Quality Reports
- `GET /executions/:id/nodes` — Node-level execution metrics and timeline.
- `POST /executions/:id/cancel` — Cancels a running/queued execution.
- `GET /data-quality/quarantine` / `GET /data-quality/quarantine/:id` — Lists/inspects quarantined rows with correction & reprocessing history.
- `POST /data-quality/quarantine/:id/correct` — Appends a correction without mutating `original_payload`.
- `POST /data-quality/quarantine/:id/reprocess` — Executes idempotent targeted reprocessing without full source extraction.
- `GET /data-quality/reports` — Returns pass rate, error code breakdown, and status distribution.
