-- Migration 0006: Registered Worker Identities & Durable Queue Lease Fencing
-- Additive & backward compatible with 0000-0005.

ALTER TABLE execution_jobs
  ADD COLUMN IF NOT EXISTS lease_generation integer NOT NULL DEFAULT 0;

ALTER TABLE execution_jobs
  ADD COLUMN IF NOT EXISTS lease_token text;

CREATE INDEX IF NOT EXISTS exec_jobs_lease_expiry_idx
  ON execution_jobs (status, lease_expires_at)
  WHERE status = 'claimed';

CREATE TABLE IF NOT EXISTS worker_identities (
  id serial PRIMARY KEY,
  worker_id text NOT NULL UNIQUE,
  display_name text NOT NULL DEFAULT '',
  token_hash text NOT NULL,
  token_prefix text NOT NULL DEFAULT '',
  scopes_json jsonb NOT NULL DEFAULT '["jobs:claim","jobs:heartbeat","jobs:complete","executions:events","executions:credentials"]'::jsonb,
  status text NOT NULL DEFAULT 'active',
  created_by text,
  rotated_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS worker_identities_status_idx ON worker_identities (status);
