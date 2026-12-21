-- Additive, non-destructive migration for Enterprise ETL Enhancements.
-- Preserves all 16 baseline tables and existing rows.

ALTER TABLE connections
  ALTER COLUMN database_name SET DEFAULT '',
  ALTER COLUMN default_schema SET DEFAULT '';

ALTER TABLE connections
  ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS extra_params jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_by text;

CREATE TABLE IF NOT EXISTS etl_components (
  id text PRIMARY KEY,
  category text NOT NULL,
  display_name text NOT NULL,
  short_description text NOT NULL,
  engine_type text NOT NULL DEFAULT 'declarative',
  supported_drivers jsonb NOT NULL DEFAULT '[]'::jsonb,
  config_schema_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS runtime_update_checks (
  id serial PRIMARY KEY,
  component_id text NOT NULL,
  package_name text NOT NULL,
  installed_version text,
  latest_version text,
  available_versions jsonb NOT NULL DEFAULT '[]'::jsonb,
  release_date text,
  release_summary text,
  update_available boolean NOT NULL DEFAULT false,
  check_error text,
  checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS runtime_checks_comp_idx ON runtime_update_checks (component_id, checked_at);

CREATE TABLE IF NOT EXISTS runtime_update_history (
  id serial PRIMARY KEY,
  component_id text NOT NULL,
  package_name text NOT NULL,
  action text NOT NULL,
  from_version text,
  to_version text,
  status text NOT NULL DEFAULT 'pending_approval',
  message text NOT NULL DEFAULT '',
  actor_email text NOT NULL DEFAULT 'system',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS runtime_history_comp_idx ON runtime_update_history (component_id, created_at);

CREATE TABLE IF NOT EXISTS runtime_notifications (
  id serial PRIMARY KEY,
  component_id text NOT NULL,
  package_name text NOT NULL,
  installed_version text,
  latest_version text NOT NULL,
  release_date text,
  release_notes text NOT NULL DEFAULT '',
  is_security_update boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'unread',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS runtime_notif_status_idx ON runtime_notifications (status, created_at);

CREATE TABLE IF NOT EXISTS pipeline_graphs (
  id serial PRIMARY KEY,
  pipeline_id integer NOT NULL UNIQUE REFERENCES pipelines(id) ON DELETE CASCADE,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  nodes_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  edges_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  viewport_json jsonb NOT NULL DEFAULT '{"x":0,"y":0,"zoom":1}'::jsonb,
  execution_plan_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  validation_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  version_number integer NOT NULL DEFAULT 1,
  updated_by text NOT NULL DEFAULT 'system',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pipeline_graphs_tenant_idx ON pipeline_graphs (tenant_id);

CREATE TABLE IF NOT EXISTS pipeline_schedules (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  pipeline_id integer NOT NULL UNIQUE REFERENCES pipelines(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'manual',
  enabled boolean NOT NULL DEFAULT false,
  cron_expression text,
  interval_minutes integer,
  run_at_time text,
  day_of_week integer,
  day_of_month integer,
  one_time_at text,
  timezone text NOT NULL DEFAULT 'UTC',
  start_date text,
  end_date text,
  retry_count integer NOT NULL DEFAULT 2,
  retry_delay_seconds integer NOT NULL DEFAULT 60,
  max_concurrent_runs integer NOT NULL DEFAULT 1,
  timeout_seconds integer NOT NULL DEFAULT 3600,
  catchup boolean NOT NULL DEFAULT false,
  backfill_enabled boolean NOT NULL DEFAULT false,
  airflow_dag_id text,
  last_synced_at timestamptz,
  updated_by text NOT NULL DEFAULT 'system',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pipeline_schedules_tenant_idx ON pipeline_schedules (tenant_id, enabled);

CREATE TABLE IF NOT EXISTS node_executions (
  id serial PRIMARY KEY,
  execution_id integer NOT NULL REFERENCES pipeline_executions(id) ON DELETE CASCADE,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  node_id text NOT NULL,
  component_id text NOT NULL,
  node_label text NOT NULL,
  category text NOT NULL,
  status text NOT NULL DEFAULT 'configured',
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  duration_ms integer,
  input_rows bigint NOT NULL DEFAULT 0,
  output_rows bigint NOT NULL DEFAULT 0,
  rejected_rows bigint NOT NULL DEFAULT 0,
  throughput_rows_per_sec integer,
  memory_mb integer,
  cpu_percent integer,
  retry_attempt integer NOT NULL DEFAULT 0,
  warning_message text,
  error_message text
);
CREATE INDEX IF NOT EXISTS node_execs_exec_idx ON node_executions (execution_id, started_at);

CREATE TABLE IF NOT EXISTS data_quality_results (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  execution_id integer REFERENCES pipeline_executions(id) ON DELETE CASCADE,
  pipeline_id integer NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  rule_id integer REFERENCES quality_rules(id) ON DELETE SET NULL,
  rule_name text NOT NULL,
  severity text NOT NULL DEFAULT 'error',
  rows_checked bigint NOT NULL DEFAULT 0,
  rows_passed bigint NOT NULL DEFAULT 0,
  rows_failed bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'passed',
  checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dq_results_tenant_idx ON data_quality_results (tenant_id, checked_at);

CREATE TABLE IF NOT EXISTS quarantined_records (
  id serial PRIMARY KEY,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  pipeline_id integer NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  pipeline_version integer NOT NULL DEFAULT 1,
  execution_id integer REFERENCES pipeline_executions(id) ON DELETE SET NULL,
  source_component_id text NOT NULL DEFAULT 'source_sqlserver',
  source_connection_id integer REFERENCES connections(id) ON DELETE SET NULL,
  source_table text NOT NULL,
  destination_table text NOT NULL,
  business_key text NOT NULL,
  original_payload jsonb NOT NULL,
  corrected_payload jsonb,
  original_data_types jsonb NOT NULL DEFAULT '{}'::jsonb,
  expected_data_types jsonb NOT NULL DEFAULT '{}'::jsonb,
  errors_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  error_code text NOT NULL,
  error_message text NOT NULL,
  failed_rule text NOT NULL,
  status text NOT NULL DEFAULT 'quarantined',
  detected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quarantine_tenant_status_idx ON quarantined_records (tenant_id, status, detected_at);
CREATE INDEX IF NOT EXISTS quarantine_pipeline_idx ON quarantined_records (pipeline_id, business_key);

CREATE TABLE IF NOT EXISTS quarantined_record_corrections (
  id serial PRIMARY KEY,
  quarantined_record_id integer NOT NULL REFERENCES quarantined_records(id) ON DELETE CASCADE,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  corrected_payload jsonb NOT NULL,
  changed_fields_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  note text NOT NULL DEFAULT '',
  actor_email text NOT NULL DEFAULT 'system',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quarantine_corr_rec_idx ON quarantined_record_corrections (quarantined_record_id, created_at);

CREATE TABLE IF NOT EXISTS record_reprocessing_history (
  id serial PRIMARY KEY,
  quarantined_record_id integer NOT NULL REFERENCES quarantined_records(id) ON DELETE CASCADE,
  tenant_id integer NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  strategy text NOT NULL DEFAULT 'upsert_merge',
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'succeeded',
  rows_affected integer NOT NULL DEFAULT 0,
  message text NOT NULL DEFAULT '',
  actor_email text NOT NULL DEFAULT 'system',
  processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS quarantine_reproc_idemp_idx ON record_reprocessing_history (quarantined_record_id, idempotency_key);
