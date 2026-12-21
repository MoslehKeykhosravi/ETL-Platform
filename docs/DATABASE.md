# Database Schema & Additive Migration Plan

The existing 16 baseline tables (`drizzle/0000_baseline_existing_16_tables.sql`) remain intact. Migration `drizzle/0001_enterprise_enhancements.sql` is idempotent and non-destructive.

## Connections Changes
- `database_name` and `default_schema` now default to `''` so registration does not require them.
- Added `description` (`text`), `extra_params` (`jsonb`), and `updated_by` (`text`).

## New Tables
- `etl_components` — Registry of pipeline designer components and config schemas.
- `runtime_update_checks` — Saved PyPI release checks and availability flags.
- `runtime_update_history` — Audit log of update checks, approvals, and rollbacks.
- `runtime_notifications` — Update notification center entries.
- `pipeline_graphs` — Versioned React Flow node/edge graphs, compiled execution plan, and validation state.
- `pipeline_schedules` — Persistent per-pipeline schedule policies synced with Airflow DAG metadata.
- `node_executions` — Node-level execution timings, row counts, throughput, warnings, and errors.
- `data_quality_results` — Execution-scoped quality rule check metrics.
- `quarantined_records` — Isolated invalid rows preserving immutable `original_payload`, `corrected_payload`, and typed validation errors.
- `quarantined_record_corrections` — Append-only correction diff history with actor and notes.
- `record_reprocessing_history` — Idempotent targeted reprocessing log guarded by a unique index on `(quarantined_record_id, idempotency_key)`.
