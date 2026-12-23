/**
 * Schema migrations for Cloud SQL PostgreSQL are managed by drizzle-kit push
 * (using the admin owner credentials in src/db/drizzle.config.ts), not by the
 * least-privilege runtime database user.
 * Kept as an async no-op so callers stay clean without attempting DDL at runtime.
 */
export async function ensureAuthSchema(): Promise<void> {
  return;
}
