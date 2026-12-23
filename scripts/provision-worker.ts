/**
 * CLI tool for provisioning, rotating, revoking, and listing Meridian worker identities.
 *
 * Usage:
 *   npx tsx scripts/provision-worker.ts create --worker-id python-worker-01 [--display-name "Worker 01"] [--scopes jobs:claim,jobs:heartbeat,...] [--format env|json]
 *   npx tsx scripts/provision-worker.ts rotate --worker-id python-worker-01 [--format env|json]
 *   npx tsx scripts/provision-worker.ts revoke --worker-id python-worker-01
 *   npx tsx scripts/provision-worker.ts list
 *   npx tsx scripts/provision-worker.ts generate-env --worker-id python-worker-01   (offline token generator for .env / Docker Compose bootstrap)
 */
import crypto from 'node:crypto';
import { Pool } from 'pg';

const ALL_SCOPES = [
  'jobs:claim',
  'jobs:heartbeat',
  'jobs:complete',
  'executions:events',
  'executions:credentials',
  'logs:purge',
] as const;

const DEFAULT_SCOPES = [
  'jobs:claim',
  'jobs:heartbeat',
  'jobs:complete',
  'executions:events',
  'executions:credentials',
];

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return undefined;
  return process.argv[idx + 1]?.trim();
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw.trim(), 'utf8').digest('hex');
}

function generateCredential(workerId: string) {
  const safeId = workerId.trim().replace(/[^a-zA-Z0-9._-]/g, '-');
  if (!safeId) {
    throw new Error('--worker-id must contain at least one alphanumeric character.');
  }
  const secret = crypto.randomBytes(24).toString('hex');
  const token = `mwrk_${safeId}_${secret}`;
  return {
    workerId: safeId,
    token,
    tokenHash: hashToken(token),
    tokenPrefix: token.slice(0, Math.min(token.length, 16)),
  };
}

function createPool(): Pool {
  return new Pool({
    host: process.env['SQL_HOST'] || '127.0.0.1',
    port: Number(process.env['SQL_PORT'] || 5432),
    database: process.env['SQL_DB_NAME'] || 'meridian_etl',
    user: process.env['SQL_USER'] || 'meridian',
    password: process.env['SQL_PASSWORD'],
  });
}

function printCredential(workerId: string, token: string, format: string) {
  if (format === 'json') {
    console.log(
      JSON.stringify(
        {
          workerId,
          token,
          envRegistryEntry: { [workerId]: token },
        },
        null,
        2,
      ),
    );
    return;
  }
  console.log(`ETL_WORKER_ID=${workerId}`);
  console.log(`ETL_WORKER_TOKEN=${token}`);
  console.log(`ETL_WORKER_TOKENS_JSON=${JSON.stringify({ [workerId]: token })}`);
}

async function main() {
  const command = process.argv[2]?.trim() || 'help';
  const format = (getArg('--format') || 'env').toLowerCase();

  if (command === 'generate-env') {
    const rawId = getArg('--worker-id');
    if (!rawId) throw new Error('Missing --worker-id');
    const cred = generateCredential(rawId);
    printCredential(cred.workerId, cred.token, format);
    return;
  }

  if (command === 'help' || !['create', 'rotate', 'revoke', 'list'].includes(command)) {
    console.log(
      'Usage: npx tsx scripts/provision-worker.ts <create|rotate|revoke|list|generate-env> [--worker-id <id>] [--display-name <name>] [--scopes <csv>] [--format env|json]',
    );
    process.exit(command === 'help' ? 0 : 1);
  }

  const pool = createPool();
  try {
    if (command === 'list') {
      const res = await pool.query(
        `SELECT worker_id, display_name, token_prefix, scopes_json, status, expires_at, last_seen_at, rotated_at, revoked_at, created_at
         FROM worker_identities
         ORDER BY created_at DESC`,
      );
      console.log(JSON.stringify(res.rows, null, 2));
      return;
    }

    const rawId = getArg('--worker-id');
    if (!rawId) throw new Error('Missing --worker-id');

    if (command === 'revoke') {
      const res = await pool.query(
        `UPDATE worker_identities
         SET status = 'revoked', revoked_at = now(), updated_at = now()
         WHERE worker_id = $1
         RETURNING worker_id, status, revoked_at`,
        [rawId],
      );
      if (res.rowCount === 0) {
        throw new Error(`Worker identity '${rawId}' not found.`);
      }
      console.log(JSON.stringify(res.rows[0], null, 2));
      return;
    }

    const rawExpiresAt = getArg('--expires-at');
    let expiresAt: string | null = null;
    if (rawExpiresAt) {
      const parsed = Date.parse(rawExpiresAt);
      if (!Number.isFinite(parsed)) {
        throw new Error(`Invalid --expires-at ISO-8601 timestamp: '${rawExpiresAt}'.`);
      }
      expiresAt = new Date(parsed).toISOString();
    }

    const cred = generateCredential(rawId);
    if (command === 'rotate') {
      const res = await pool.query(
        `UPDATE worker_identities
         SET token_hash = $2, token_prefix = $3, status = 'active', rotated_at = now(), revoked_at = NULL,
             expires_at = COALESCE($4::timestamptz, expires_at), updated_at = now()
         WHERE worker_id = $1
         RETURNING worker_id`,
        [cred.workerId, cred.tokenHash, cred.tokenPrefix, expiresAt],
      );
      if (res.rowCount === 0) {
        throw new Error(`Worker identity '${cred.workerId}' not found.`);
      }
      printCredential(cred.workerId, cred.token, format);
      return;
    }

    const displayName = getArg('--display-name') || cred.workerId;
    const rawScopes = getArg('--scopes');
    const scopes = rawScopes
      ? [...new Set(rawScopes.split(',').map((s) => s.trim()).filter(Boolean))]
      : DEFAULT_SCOPES;
    const allowed = new Set<string>(ALL_SCOPES);
    for (const s of scopes) {
      if (!allowed.has(s)) {
        throw new Error(`Invalid scope '${s}'. Allowed: ${ALL_SCOPES.join(', ')}`);
      }
    }

    await pool.query(
      `INSERT INTO worker_identities (worker_id, display_name, token_hash, token_prefix, scopes_json, status, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, 'active', $6::timestamptz, 'cli:provision-worker')`,
      [cred.workerId, displayName, cred.tokenHash, cred.tokenPrefix, JSON.stringify(scopes), expiresAt],
    );
    printCredential(cred.workerId, cred.token, format);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
