-- Phase 11: Advanced ETL Engine, Incremental Processing & Production Reliability
-- Additive, non-destructive migration preserving all existing tables.

CREATE TABLE IF NOT EXISTS extraction_checkpoints (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  pipeline_id INTEGER NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  pipeline_version INTEGER NOT NULL DEFAULT 1,
  execution_id INTEGER REFERENCES pipeline_executions(id) ON DELETE SET NULL,
  node_id TEXT NOT NULL,
  batch_id TEXT NOT NULL DEFAULT 'batch-0',
  strategy TEXT NOT NULL DEFAULT 'watermark',
  input_ref TEXT NOT NULL DEFAULT '',
  output_ref TEXT NOT NULL DEFAULT '',
  watermark_before TEXT,
  watermark_current TEXT,
  watermark_committed BOOLEAN NOT NULL DEFAULT FALSE,
  keyset_cursor TEXT,
  overlap_minutes INTEGER NOT NULL DEFAULT 15,
  rows_processed INTEGER NOT NULL DEFAULT 0,
  rows_deduplicated INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  checkpoint_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ext_cp_idemp_idx
  ON extraction_checkpoints(tenant_id, pipeline_id, node_id, idempotency_key);
CREATE INDEX IF NOT EXISTS ext_cp_exec_idx
  ON extraction_checkpoints(execution_id, checkpoint_at);

CREATE TABLE IF NOT EXISTS schema_evolution_versions (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  connection_id INTEGER REFERENCES connections(id) ON DELETE SET NULL,
  dataset_name TEXT NOT NULL,
  layer TEXT NOT NULL DEFAULT 'source',
  schema_version INTEGER NOT NULL DEFAULT 1,
  columns_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  diff_summary_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  mappings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  classification TEXT NOT NULL DEFAULT 'compatible',
  status TEXT NOT NULL DEFAULT 'pending_review',
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS schema_evo_dataset_idx
  ON schema_evolution_versions(tenant_id, dataset_name, schema_version);

CREATE TABLE IF NOT EXISTS tenant_resource_quotas (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  max_concurrent_pipelines INTEGER NOT NULL DEFAULT 4,
  max_concurrent_nodes INTEGER NOT NULL DEFAULT 8,
  worker_count INTEGER NOT NULL DEFAULT 4,
  memory_limit_mb INTEGER NOT NULL DEFAULT 4096,
  cpu_limit_cores INTEGER NOT NULL DEFAULT 4,
  temp_disk_limit_gb INTEGER NOT NULL DEFAULT 20,
  max_batch_size INTEGER NOT NULL DEFAULT 100000,
  max_retries INTEGER NOT NULL DEFAULT 3,
  execution_timeout_seconds INTEGER NOT NULL DEFAULT 3600,
  backpressure_queue_max INTEGER NOT NULL DEFAULT 16,
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_quota_tenant_idx
  ON tenant_resource_quotas(tenant_id);

CREATE TABLE IF NOT EXISTS observability_metrics (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  pipeline_id INTEGER REFERENCES pipelines(id) ON DELETE CASCADE,
  execution_id INTEGER REFERENCES pipeline_executions(id) ON DELETE SET NULL,
  dataset_name TEXT NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  baseline_row_count INTEGER,
  null_pct_bp INTEGER NOT NULL DEFAULT 0,
  duplicate_pct_bp INTEGER NOT NULL DEFAULT 0,
  rejection_rate_bp INTEGER NOT NULL DEFAULT 0,
  freshness_minutes INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  throughput_rows_per_sec INTEGER NOT NULL DEFAULT 0,
  schema_change_count INTEGER NOT NULL DEFAULT 0,
  min_value TEXT,
  max_value TEXT,
  anomaly_flag BOOLEAN NOT NULL DEFAULT FALSE,
  severity TEXT NOT NULL DEFAULT 'info',
  anomaly_reason TEXT NOT NULL DEFAULT '',
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS obs_metrics_tenant_ds_idx
  ON observability_metrics(tenant_id, dataset_name, recorded_at);

CREATE TABLE IF NOT EXISTS benchmark_runs (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  suite_name TEXT NOT NULL,
  engine_label TEXT NOT NULL,
  driver TEXT NOT NULL DEFAULT 'stdlib',
  batch_size INTEGER NOT NULL DEFAULT 10000,
  concurrency INTEGER NOT NULL DEFAULT 1,
  compression TEXT NOT NULL DEFAULT 'zstd',
  rows_count INTEGER NOT NULL DEFAULT 0,
  extract_ms INTEGER NOT NULL DEFAULT 0,
  transform_ms INTEGER NOT NULL DEFAULT 0,
  load_ms INTEGER NOT NULL DEFAULT 0,
  total_ms INTEGER NOT NULL DEFAULT 0,
  rows_per_sec INTEGER NOT NULL DEFAULT 0,
  mb_per_sec_bp INTEGER NOT NULL DEFAULT 0,
  peak_memory_mb INTEGER NOT NULL DEFAULT 0,
  cpu_pct_bp INTEGER NOT NULL DEFAULT 0,
  file_size_kb INTEGER NOT NULL DEFAULT 0,
  rejected_rows INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS benchmark_tenant_suite_idx
  ON benchmark_runs(tenant_id, suite_name, created_at);

CREATE TABLE IF NOT EXISTS lineage_records (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  pipeline_id INTEGER NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  pipeline_version INTEGER NOT NULL DEFAULT 1,
  execution_id INTEGER REFERENCES pipeline_executions(id) ON DELETE SET NULL,
  source_connection_name TEXT NOT NULL,
  source_database TEXT NOT NULL DEFAULT '',
  source_table TEXT NOT NULL,
  extraction_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  transform_nodes JSONB NOT NULL DEFAULT '[]'::jsonb,
  intermediate_datasets JSONB NOT NULL DEFAULT '[]'::jsonb,
  destination_connection_name TEXT NOT NULL,
  destination_table TEXT NOT NULL,
  quality_status TEXT NOT NULL DEFAULT 'passed',
  row_lineage_prefix TEXT NOT NULL DEFAULT '',
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS lineage_rec_tenant_pipe_idx
  ON lineage_records(tenant_id, pipeline_id, recorded_at);

CREATE TABLE IF NOT EXISTS plugin_registry (
  id SERIAL PRIMARY KEY,
  component_id TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '1.0.0',
  category TEXT NOT NULL,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  input_schema_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  output_schema_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  config_schema_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  dependencies_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  execution_modes_json JSONB NOT NULL DEFAULT '["batch"]'::jsonb,
  resource_hints_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  min_engine_version TEXT NOT NULL DEFAULT '1.0.0',
  deprecated BOOLEAN NOT NULL DEFAULT FALSE,
  deprecation_message TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'example_plugin',
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS plugin_comp_ver_idx
  ON plugin_registry(component_id, version);
