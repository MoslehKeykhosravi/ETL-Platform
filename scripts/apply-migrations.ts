import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

/**
 * Safe, forward-only, checksum-verified PostgreSQL migration runner.
 *
 * Tracks applied SQL files in `public._meridian_migrations`.
 * Never drops tables, never truncates data, and refuses to execute if a
 * previously applied migration's SHA-256 checksum has changed.
 *
 * Usage:
 *   npx tsx scripts/apply-migrations.ts --dry-run
 *   npx tsx scripts/apply-migrations.ts --baseline-existing   # Records 0000 as already applied on pre-existing DBs
 *   npx tsx scripts/apply-migrations.ts                       # Applies all pending migrations sequentially
 */
async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const baselineExisting = args.has('--baseline-existing');

  const drizzleDir = path.join(process.cwd(), 'drizzle');
  const sqlFiles = fs
    .readdirSync(drizzleDir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/i.test(f))
    .sort();

  if (sqlFiles.length === 0) {
    console.error('No migration files found in drizzle/.');
    process.exit(1);
  }

  const host = process.env['SQL_HOST'];
  const port = Number.parseInt(process.env['SQL_PORT'] ?? '5432', 10);
  const database = process.env['SQL_DB_NAME'];
  const user = process.env['SQL_ADMIN_USER'] ?? process.env['SQL_USER'];
  const password = process.env['SQL_ADMIN_PASSWORD'] ?? process.env['SQL_PASSWORD'];

  if (dryRun) {
    console.log('=== Meridian Migration Dry Run ===');
    for (const file of sqlFiles) {
      const content = fs.readFileSync(path.join(drizzleDir, file), 'utf8');
      const checksum = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
      console.log(`  would inspect/apply: ${file} (sha256:${checksum.slice(0, 16)}...)`);
    }
    return;
  }

  if (!host || !database || !user || !password) {
    console.error('Missing PostgreSQL credentials (SQL_HOST, SQL_DB_NAME, SQL_USER/SQL_ADMIN_USER, SQL_PASSWORD/SQL_ADMIN_PASSWORD).');
    process.exit(1);
  }

  const pool = new Pool({ host, port, database, user, password, connectionTimeoutMillis: 15000 });
  const client = await pool.connect();

  // Fixed 64-bit advisory lock key scoped to Meridian migrations to prevent concurrent startup races.
  const MIGRATION_ADVISORY_LOCK_KEY = '7483920192837465';
  try {
    await client.query('SELECT pg_advisory_lock($1::bigint)', [MIGRATION_ADVISORY_LOCK_KEY]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS public._meridian_migrations (
        id serial PRIMARY KEY,
        filename text NOT NULL UNIQUE,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    const appliedRes = await client.query<{ filename: string; checksum: string }>(
      'SELECT filename, checksum FROM public._meridian_migrations ORDER BY filename ASC',
    );
    const appliedMap = new Map(appliedRes.rows.map((r) => [r.filename, r.checksum]));

    if (baselineExisting) {
      const baselineFile = sqlFiles[0]!;
      if (appliedMap.has(baselineFile)) {
        console.log(`Baseline ${baselineFile} is already recorded.`);
      } else {
        const content = fs.readFileSync(path.join(drizzleDir, baselineFile), 'utf8');
        const checksum = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
        await client.query(
          'INSERT INTO public._meridian_migrations (filename, checksum) VALUES ($1, $2)',
          [baselineFile, checksum],
        );
        appliedMap.set(baselineFile, checksum);
        console.log(`Recorded baseline ${baselineFile} without executing SQL.`);
      }
    }

    let appliedCount = 0;
    for (const file of sqlFiles) {
      const content = fs.readFileSync(path.join(drizzleDir, file), 'utf8');
      const checksum = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
      const previousChecksum = appliedMap.get(file);

      if (previousChecksum) {
        if (previousChecksum !== checksum) {
          throw new Error(
            `Checksum mismatch for already-applied migration "${file}". Refusing to continue.`,
          );
        }
        console.log(`  [skip] ${file} (already applied)`);
        continue;
      }

      console.log(`  [apply] ${file}...`);
      await client.query('BEGIN');
      try {
        // Normalize Drizzle statement-breakpoint markers safely; PostgreSQL accepts multi-statement query blocks.
        const sqlText = content.replace(/-->\s*statement-breakpoint/g, '');
        await client.query(sqlText);
        await client.query(
          'INSERT INTO public._meridian_migrations (filename, checksum) VALUES ($1, $2)',
          [file, checksum],
        );
        await client.query('COMMIT');
        appliedCount += 1;
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(
          `Migration "${file}" failed and was rolled back: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    console.log(`Done. Applied ${appliedCount} new migration(s); total tracked: ${sqlFiles.length}.`);
  } finally {
    await client
      .query('SELECT pg_advisory_unlock($1::bigint)', [MIGRATION_ADVISORY_LOCK_KEY])
      .catch(() => {});
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
