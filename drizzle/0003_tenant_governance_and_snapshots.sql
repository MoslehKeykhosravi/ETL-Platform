-- Migration 0003: Tenant-Scoped Governance Tables, Immutable Pipeline Graph Snapshots & Observability Correlation
-- Additive & backward compatible with 0000, 0001, and 0002.

ALTER TABLE pipeline_versions
  ADD COLUMN IF NOT EXISTS graph_snapshot_json jsonb;

ALTER TABLE application_logs
  ADD COLUMN IF NOT EXISTS trace_id text,
  ADD COLUMN IF NOT EXISTS execution_id integer,
  ADD COLUMN IF NOT EXISTS pipeline_version integer,
  ADD COLUMN IF NOT EXISTS node_id text,
  ADD COLUMN IF NOT EXISTS worker_id text;

CREATE INDEX IF NOT EXISTS app_logs_trace_idx ON application_logs (trace_id) WHERE trace_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS app_logs_exec_idx ON application_logs (execution_id) WHERE execution_id IS NOT NULL;

ALTER TABLE execution_logs
  ADD COLUMN IF NOT EXISTS trace_id text,
  ADD COLUMN IF NOT EXISTS pipeline_version integer,
  ADD COLUMN IF NOT EXISTS node_id text;

CREATE INDEX IF NOT EXISTS exec_logs_trace_idx ON execution_logs (trace_id) WHERE trace_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS alert_channels (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  channel_type text NOT NULL,
  endpoint_url text NOT NULL,
  secret_ref_key text,
  events_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  enabled boolean NOT NULL DEFAULT true,
  created_by text NOT NULL DEFAULT 'system',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS alert_channels_tenant_idx ON alert_channels (tenant_id);

CREATE TABLE IF NOT EXISTS data_contracts (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  dataset_name text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'active',
  schema_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  rules_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  owner text NOT NULL DEFAULT 'system',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS data_contracts_tenant_name_ver_idx ON data_contracts (tenant_id, name, version);

CREATE TABLE IF NOT EXISTS cdc_streams (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  source_connection_id integer REFERENCES connections(id) ON DELETE SET NULL,
  source_engine text NOT NULL,
  slot_or_capture_name text NOT NULL,
  last_lsn text,
  status text NOT NULL DEFAULT 'not_configured',
  config_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by text NOT NULL DEFAULT 'system',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cdc_streams_tenant_idx ON cdc_streams (tenant_id);

CREATE TABLE IF NOT EXISTS git_repositories (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'github',
  repository_url text NOT NULL,
  default_branch text NOT NULL DEFAULT 'main',
  manifest_path text NOT NULL DEFAULT 'pipelines/',
  secret_ref_key text,
  last_synced_at timestamptz,
  updated_by text NOT NULL DEFAULT 'system',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS git_repos_tenant_idx ON git_repositories (tenant_id);

CREATE TABLE IF NOT EXISTS promotion_requests (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  pipeline_id integer NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  version_number integer NOT NULL,
  from_environment text NOT NULL,
  to_environment text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  requested_by text NOT NULL,
  approved_by text,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS promotions_tenant_pipe_idx ON promotion_requests (tenant_id, pipeline_id);
