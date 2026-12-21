-- Migration 0004: Durable PostgreSQL Execution Job Queue (FOR UPDATE SKIP LOCKED)
-- Additive & backward compatible with 0000–0003.

CREATE TABLE IF NOT EXISTS execution_jobs (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  execution_id integer NOT NULL REFERENCES pipeline_executions(id) ON DELETE CASCADE,
  execution_code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'queued',
  priority integer NOT NULL DEFAULT 100,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  available_at timestamptz NOT NULL DEFAULT now(),
  claimed_by text,
  lease_expires_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS exec_jobs_poll_idx ON execution_jobs (status, available_at, priority);
CREATE INDEX IF NOT EXISTS exec_jobs_tenant_idx ON execution_jobs (tenant_id, status);
