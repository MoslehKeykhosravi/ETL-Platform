import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@legacy/db/schema';
import { getEnvReadiness } from '@/shared/lib/env';

/**
 * Canonical PostgreSQL Drizzle Schema re-export (Single Source of Truth).
 *
 * Zero duplicate table definitions: all Next.js repositories reuse all
 * 43 canonical tables from repository root `src/db/schema.ts`.
 */
export * from '@legacy/db/schema';

export const CANONICAL_TABLE_COUNT = 43 as const;
export const CANONICAL_TABLE_NAMES = [
  'tenants',
  'users',
  'tenant_users',
  'secret_references',
  'connections',
  'connection_health_history',
  'metadata_assets',
  'schema_changes',
  'pipelines',
  'pipeline_versions',
  'pipeline_executions',
  'quality_rules',
  'application_logs',
  'execution_logs',
  'audit_logs',
  'platform_settings',
  'etl_components',
  'runtime_update_checks',
  'runtime_update_history',
  'runtime_notifications',
  'pipeline_graphs',
  'pipeline_schedules',
  'node_executions',
  'data_quality_results',
  'quarantined_records',
  'quarantined_record_corrections',
  'record_reprocessing_history',
  'extraction_checkpoints',
  'schema_evolution_versions',
  'tenant_resource_quotas',
  'observability_metrics',
  'benchmark_runs',
  'lineage_records',
  'plugin_registry',
  'alert_channels',
  'data_contracts',
  'cdc_streams',
  'git_repositories',
  'promotion_requests',
  'execution_jobs',
  'worker_identities',
  'tags',
  'entity_tags',
] as const;

export type CanonicalTableName = (typeof CANONICAL_TABLE_NAMES)[number];
export type AppDatabase = NodePgDatabase<typeof schema>;

declare global {
  var _meridianNextAppPool: Pool | undefined;
  var _meridianNextLogPool: Pool | undefined;
  var _meridianNextAppDb: AppDatabase | undefined;
  var _meridianNextLogDb: AppDatabase | undefined;
}

export class DatabaseNotConfiguredError extends Error {
  readonly status = 503;
  readonly code = 'DATABASE_NOT_CONFIGURED';

  constructor(message = 'PostgreSQL environment variables (SQL_HOST, SQL_USER, SQL_PASSWORD, SQL_DB_NAME) are not configured.') {
    super(message);
    this.name = 'DatabaseNotConfiguredError';
  }
}

export function isPostgresConfigured(): boolean {
  return getEnvReadiness().postgresConfigured;
}

function createPool(maxConnections: number): Pool {
  const pool = new Pool({
    host: process.env['SQL_HOST'],
    port: process.env['SQL_PORT'] ? Number.parseInt(process.env['SQL_PORT'], 10) : 5432,
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
    max: maxConnections,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 30000,
  });

  pool.on('error', (err) => {
    console.error('[db] Unexpected error on idle PostgreSQL client:', err.message);
  });

  return pool;
}

/**
 * Lazy singleton application pool. Never opens sockets at build/import time.
 */
export function getAppPool(): Pool {
  if (!isPostgresConfigured()) {
    throw new DatabaseNotConfiguredError();
  }
  if (!globalThis._meridianNextAppPool) {
    globalThis._meridianNextAppPool = createPool(10);
  }
  return globalThis._meridianNextAppPool;
}

/**
 * Separate lazy pool for structured log ingestion so heavy logging never starves
 * operational API transactions.
 */
export function getLogPool(): Pool {
  if (!isPostgresConfigured()) {
    throw new DatabaseNotConfiguredError();
  }
  if (!globalThis._meridianNextLogPool) {
    globalThis._meridianNextLogPool = createPool(4);
  }
  return globalThis._meridianNextLogPool;
}

export function getDb(): AppDatabase {
  if (!globalThis._meridianNextAppDb) {
    globalThis._meridianNextAppDb = drizzle(getAppPool(), { schema });
  }
  return globalThis._meridianNextAppDb;
}

export function getLogDb(): AppDatabase {
  if (!globalThis._meridianNextLogDb) {
    globalThis._meridianNextLogDb = drizzle(getLogPool(), { schema });
  }
  return globalThis._meridianNextLogDb;
}
