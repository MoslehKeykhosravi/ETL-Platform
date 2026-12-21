# Quarantine & Idempotent Targeted Reprocessing

## Problem Solved
When extracting large batches (for example 100,000 rows from SQL Server), a small number of malformed rows (e.g., `RequestID = "ABC123"`, `Amount = "N/A"`, `RequestDate = "2026-13-45"`) must **not** fail the entire run.

- Valid rows (99,997) proceed through Parquet staging, transformation, and destination loading.
- Invalid rows (3) are isolated into `quarantined_records` with full context, original data types, expected data types, error codes, and failed rules.
- The execution finishes with status `partially_succeeded`.

## Immutable Audit Guarantee
`quarantined_records.original_payload` is **never overwritten**. Every edit appends an entry to `quarantined_record_corrections` recording `changed_fields_json`, `note`, `actor_email`, and timestamp, while storing the latest working copy in `corrected_payload`.

## Idempotent Targeted Reprocessing
- Reprocessing validates and loads **only the corrected record(s)** — it never reruns full source extraction.
- A unique index `(quarantined_record_id, idempotency_key)` on `record_reprocessing_history` prevents duplicate inserts on retries.
- Strategy defaults to `upsert_merge` when the business key already exists in the destination.
