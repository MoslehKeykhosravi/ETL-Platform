# Database Migration Integrity & Recovery Guide

## 1. Current State (Verified)
- Canonical schema: `src/db/schema.ts` (**40 PostgreSQL tables**).
- Versioned SQL files:
  1. `drizzle/0000_baseline_existing_16_tables.sql` (16 baseline tables)
  2. `drizzle/0001_enterprise_enhancements.sql` (additive: 13 tables + columns on `connections`)
  3. `drizzle/0002_phase11_reliability.sql` (additive: 7 tables)
  4. `drizzle/0003_tenant_governance_and_snapshots.sql` (additive: 5 tenant-scoped governance tables + snapshot/trace columns)
  5. `drizzle/0004_durable_execution_queue.sql` (additive: `execution_jobs`)
- **Known Drift**: `drizzle/meta/_journal.json` currently registers only `idx: 0` (`0000_baseline_existing_16_tables`). Running `drizzle-kit migrate` alone will **skip `0001`–`0004`**. We intentionally do **not** fabricate synthetic Drizzle snapshot JSON files.

## 2. Recommended Safe Runner (`scripts/apply-migrations.ts`)
Use the checksum-verified, forward-only runner which records applied files in `public._meridian_migrations` and rolls back on error:

```bash
# 1. Verify SQL sequence, additive safety, and 40-table schema parity offline
npx tsx scripts/verify-migrations.ts

# 2. Preview what will run (no DB writes)
npx tsx scripts/apply-migrations.ts --dry-run

# 3a. Fresh PostgreSQL 16 database (empty)
npx tsx scripts/apply-migrations.ts

# 3b. Existing database where the 16 baseline tables ALREADY exist
npx tsx scripts/apply-migrations.ts --baseline-existing
```

## 3. Re-running & Rollback Policy
- Migrations `0001`–`0004` use `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, and `CREATE INDEX IF NOT EXISTS`.
- Never edit an already-applied `.sql` file; `scripts/apply-migrations.ts` verifies SHA-256 checksums and aborts on tampering.
- Never run `DROP TABLE` or `TRUNCATE` to recover; write a new additive forward migration (`0005_*.sql`).
- Re-running `scripts/apply-migrations.ts` against an up-to-date database is a safe no-op (`Applied 0 new migration(s)`).

## 4. CI Verification
`.github/workflows/ci.yml` includes a `postgres-migration-integrity` job backed by a clean `postgres:16-alpine` service container that runs `verify-migrations.ts` and executes `apply-migrations.ts` **twice** (initial apply + idempotent rerun).
