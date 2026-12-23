import 'dotenv/config';
import { Client } from 'pg';
import { DEFAULT_ROLES } from '../src/server/domain/permissions.ts';

// Run as the schema owner, before upgrading an existing deployment. No runtime DDL.
const client = new Client({
  host: process.env.SQL_HOST,
  database: process.env.SQL_DB_NAME,
  user: process.env.SQL_ADMIN_USER || process.env.SQL_USER,
  password: process.env.SQL_ADMIN_PASSWORD || process.env.SQL_PASSWORD,
});
await client.connect();
try {
  await client.query('BEGIN');
  await client.query(`CREATE TABLE IF NOT EXISTS access_roles (
    id text PRIMARY KEY, name text NOT NULL UNIQUE, description text NOT NULL DEFAULT '',
    system boolean NOT NULL DEFAULT false, permissions jsonb NOT NULL
  )`);
  for (const role of DEFAULT_ROLES) {
    await client.query(`INSERT INTO access_roles (id,name,description,system,permissions)
      VALUES ($1,$2,$3,true,$4) ON CONFLICT (id) DO NOTHING`,
      [role.id, role.name, role.description, JSON.stringify(role.permissions)]);
  }
  for (const table of ['users', 'tenant_users']) {
    const constraint = `${table}_role_access_roles_id_fk`;
    await client.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${constraint}' AND conrelid = '${table}'::regclass)
      THEN ALTER TABLE ${table} ADD CONSTRAINT ${constraint} FOREIGN KEY (role) REFERENCES access_roles(id);
      END IF;
    END $$`);
  }
  if (process.env.SQL_USER && process.env.SQL_ADMIN_USER && process.env.SQL_USER !== process.env.SQL_ADMIN_USER) {
    const { rows } = await client.query('SELECT quote_ident($1) AS app', [process.env.SQL_USER]);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON access_roles TO ${rows[0].app}`);
  }
  await client.query('COMMIT');
  console.log('Role definitions and assignment constraints ready.');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
