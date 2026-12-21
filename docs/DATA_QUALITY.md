# Data Quality Framework

Row-level data quality validation operates in both the TypeScript domain layer (`src/server/domain/quarantine-logic.ts`) and the Python ETL engine (`etl_engine/app/quality/quarantine.py`).

## Validation Severity
- `error`: Isolates or blocks the row depending on the active rejection policy.
- `warning`: Flags the row and logs an alert while allowing valid downstream processing.
- `info`: Records informational telemetry.

## Rejection Policies
1. `continue_and_quarantine` — Isolate invalid rows and complete run as `partially_succeeded`.
2. `stop_above_threshold` — Abort if rejected percentage exceeds `maxErrorPercent`.
3. `stop_on_critical` — Abort immediately on critical validation error.
4. `continue_with_warnings` — Log warnings without halting valid traffic.
5. `reject_all_schema_mismatch` — Abort if 100% of rows fail validation.

## UI Surface
**Data Quality** (`src/features/quality/QualityPage.tsx`) provides three tabs: **Validation Rules**, **Quarantined Records**, and **Quality Reports**.
