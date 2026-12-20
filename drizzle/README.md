# Versioned Drizzle SQL Migrations

This directory stores versioned, forward-only PostgreSQL migrations generated directly from the canonical schema at `src/db/schema.ts`.

## Baseline (`0000_baseline_existing_16_tables.sql`)

Generated offline via:

```bash
npx drizzle-kit generate --dialect postgresql --schema ./src/db/schema.ts --out ./drizzle --name baseline_existing_16_tables
```

Contains all 16 existing tables:
- `tenants`, `users`, `tenant_users`
- `secret_references`, `connections`, `connection_health_history`
- `metadata_assets`, `schema_changes`
- `pipelines`, `pipeline_versions`, `pipeline_executions`
- `quality_rules`
- `application_logs`, `execution_logs`, `audit_logs`
- `platform_settings`

## Safe Non-Destructive Adoption Policy

- **DO NOT** run `0000_baseline_existing_16_tables.sql` blindly against the existing Cloud SQL database where these 16 tables already exist with live data.
- **DO NOT** drop or recreate existing tables.
- For **fresh environments** (e.g., local Docker Postgres / CI), apply migrations cleanly with `drizzle-kit migrate`.
- For **existing environments** (current Cloud SQL instance), record `0000_baseline_existing_16_tables` as already applied in Drizzle's migration journal (`drizzle.__drizzle_migrations`) after verifying schema parity in a staging backup, then generate only additive `0001_*.sql`+ migrations going forward.
- `apps/web` re-exports `src/db/schema.ts` rather than creating a duplicate schema.
