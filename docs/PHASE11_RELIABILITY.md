# Phase 11 — Advanced ETL Engine & Production Reliability

This document summarizes the Phase 11 extensions integrated into Meridian DataOps:

- **Incremental Extraction Engine**: `full`, `watermark`, `composite_watermark`, `keyset_pagination`, `date_range`, `historical_reload`, `snapshot`, `custom_sql`, with overlap lookback windows, deduplication by business key, and monotonic watermark commits guarded until staging validation succeeds.
- **Schema Evolution Management**: Non-destructive 5-tier classification (`compatible`, `requires_mapping`, `requires_approval`, `potentially_destructive`, `incompatible`), rename candidate detection, explicit column mapping UI under `Catalog → Schema Evolution`, and version history stored in `schema_evolution_versions`.
- **Execution Planner, Backpressure & Quotas**: Parallel DAG stage execution honoring per-tenant worker/memory/CPU/disk/queue quotas (`tenant_resource_quotas`), dynamic batch throttling, and durable checkpoint-based resume (`extraction_checkpoints` under `Executions → Checkpoints & Recovery`).
- **Staging-First Loading & Idempotency**: Standardized writer (`etl_engine/app/loading/writer.py`) enforcing `stage → validate → merge/atomic_swap → verify → commit_checkpoint`.
- **End-to-End Lineage**: `lineage_records` connecting source connection/database/table/extraction config → pipeline version → transforms → destination → DQ status with reverse destination lookup under `Governance → Data Lineage`.
- **Dataset Observability**: Automated historical median comparison (`observability_metrics` under `Monitoring → Dataset Observability`) flagging large volume drops/spikes without auto-failing runs.
- **Performance Benchmarks**: Measured comparisons across engines, drivers, batch sizes, concurrency, and Parquet compression (`benchmark_runs` under `Administration → Infrastructure`).
- **Environments & Secret Isolation**: Promotion preflight verifies immutable published versions, rejects inline secrets, and requires target-environment connection mapping without copying production secrets.
- **Additive Database Migration**: `drizzle/0002_phase11_reliability.sql`.
