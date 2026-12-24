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

## Notifications & Read All Behavior
- `GET /notifications/feed` — Returns the actor's notification feed with per-user read state (scoped by `tenantId` when provided).
- `PATCH /notifications/feed/:id/read` — Marks a single notification read for the current user (`tenantId`-scoped access check); preserves notification history without deleting records.
- `POST /notifications/feed/mark-all-read` — Marks all currently unread notifications in the actor's feed (and optional `tenantId` scope) as read for the current user without mutating global notification records or deleting history. Returns `{ ok, markedReadCount, unreadCount }`.
- Per-user read state keys (`notification_feed_reads:*`) are stored internally in `platform_settings` and blocked from `GET /settings` and `PUT /settings/:key`.

## Log Management & Protected Audit Trail
Mounted from `src/server/api/log-management-router.ts` inside `src/server/api/v1-router.ts`. All destructive endpoints strictly require platform-administrator permissions (`audit:delete` or `logs:delete`, both `platformOnly = true`) and `tenantScope.mode === 'all'`. Every deletion runs inside a database transaction and atomically records an entry in the append-only `protected_audit_events` table.

### Security & Audit (`audit_logs`)
- `GET /audit` — (`audit:read`) Lists audit events with retention/protection metadata (`isProtected`, `withinRetention`) and summary `stats`.
- `GET /protected-audit` — (`audit:read`) Read-only listing of the append-only `protected_audit_events` deletion trail.
- `DELETE /audit/:id` — (`audit:delete`) Deletes a single unprotected audit record. Accepts `reason` (min 8 chars) and `overrideRetention` via body or query string. Returns `403` for protected chain-of-custody records and `409` for records inside the retention window without override.
- `POST /audit/delete-bulk` — (`audit:delete`) Deletes up to 500 specified audit IDs (with optional `tenantId` scope), skipping protected and retention-locked records unless overridden.
- `POST /audit/delete-all` — (`audit:delete`) Scoped clear requiring `confirm: "DELETE"` and a deletion `reason`. Supports `tenantId`, `globalOnly`, `action`, `resourceType`, `beforeDate`, and `overrideRetention`.

### Infrastructure & Observability (`application_logs`, `execution_logs`)
- `GET /logs` — (`logs:read`) Lists combined structured logs with `source`, `serviceName`, `level`, and `tenantId` filters plus `stats`.
- `DELETE /logs/:source/:id` — (`logs:delete`) Deletes a single log record identified by `(source, id)` where `source` is `application_logs` or `execution_logs`.
- `POST /logs/delete-bulk` — (`logs:delete`) Deletes up to 500 source-qualified `{ source, id }` items (with optional `tenantId` scope).
- `POST /logs/delete-all` — (`logs:delete`) Scoped clear requiring `confirm: "DELETE"` and a deletion `reason`. Supports `source`, `serviceName`, `level`, `tenantId`, `globalOnly`, `beforeDate`, and `overrideRetention`.

