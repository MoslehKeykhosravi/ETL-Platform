import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresAppPool: Pool | undefined;
  var _postgresLogPool: Pool | undefined;
}

const buildPool = (maxConnections: number): Pool => {
  const pool = new Pool({
    host: process.env['SQL_HOST'],
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
    max: maxConnections,
    connectionTimeoutMillis: 15000,
  });

  pool.on('error', (err) => {
    console.error('Unexpected error on idle PostgreSQL pool client:', err.message);
  });

  return pool;
};

export const isPostgresConfigured = (): boolean =>
  Boolean(
    process.env['SQL_HOST'] &&
      process.env['SQL_USER'] &&
      process.env['SQL_PASSWORD'] &&
      process.env['SQL_DB_NAME'],
  );

export const getAppPool = (): Pool => {
  if (!global._postgresAppPool) {
    global._postgresAppPool = buildPool(10);
  }
  return global._postgresAppPool;
};

// Separate pool for asynchronous buffered log ingestion so heavy logging never starves app transactions.
export const getLogPool = (): Pool => {
  if (!global._postgresLogPool) {
    global._postgresLogPool = buildPool(4);
  }
  return global._postgresLogPool;
};

export const db = drizzle(getAppPool(), { schema });
export const logDb = drizzle(getLogPool(), { schema });
