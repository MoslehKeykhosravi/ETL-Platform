CREATE TABLE "application_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" integer,
	"user_id" integer,
	"service_name" text DEFAULT 'control-plane' NOT NULL,
	"module_name" text NOT NULL,
	"log_level" text DEFAULT 'INFO' NOT NULL,
	"event_code" text NOT NULL,
	"message" text NOT NULL,
	"correlation_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" integer,
	"actor_email" text NOT NULL,
	"action" text NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" text NOT NULL,
	"summary" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connection_health_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"connection_id" integer NOT NULL,
	"tenant_id" integer NOT NULL,
	"status" text NOT NULL,
	"latency_ms" integer,
	"message" text NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"role" text DEFAULT 'source' NOT NULL,
	"host" text NOT NULL,
	"port" integer DEFAULT 5432 NOT NULL,
	"database_name" text NOT NULL,
	"default_schema" text DEFAULT 'dbo' NOT NULL,
	"auth_type" text DEFAULT 'sql_auth' NOT NULL,
	"username" text DEFAULT '' NOT NULL,
	"secret_ref_key" text,
	"ssl_enabled" boolean DEFAULT true NOT NULL,
	"timeout_seconds" integer DEFAULT 30 NOT NULL,
	"pool_size" integer DEFAULT 5 NOT NULL,
	"environment" text DEFAULT 'production' NOT NULL,
	"owner" text DEFAULT 'Data Engineering' NOT NULL,
	"status" text DEFAULT 'untested' NOT NULL,
	"last_tested_at" timestamp with time zone,
	"last_test_message" text,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "execution_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" integer,
	"pipeline_id" integer,
	"execution_id" integer,
	"worker_id" text,
	"log_level" text DEFAULT 'INFO' NOT NULL,
	"event_code" text NOT NULL,
	"message" text NOT NULL,
	"batch_number" integer,
	"rows_processed" integer,
	"duration_ms" integer,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "metadata_assets" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL,
	"connection_id" integer NOT NULL,
	"database_name" text NOT NULL,
	"schema_name" text NOT NULL,
	"table_name" text NOT NULL,
	"asset_type" text DEFAULT 'table' NOT NULL,
	"columns_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"row_count_estimate" bigint DEFAULT 0 NOT NULL,
	"size_mb" integer DEFAULT 0 NOT NULL,
	"sensitivity" text DEFAULT 'internal' NOT NULL,
	"owner" text DEFAULT 'Data Steward' NOT NULL,
	"domain" text DEFAULT 'Operations' NOT NULL,
	"quality_status" text DEFAULT 'unknown' NOT NULL,
	"last_synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pipeline_executions" (
	"id" serial PRIMARY KEY NOT NULL,
	"execution_code" text NOT NULL,
	"tenant_id" integer NOT NULL,
	"pipeline_id" integer NOT NULL,
	"pipeline_version_id" integer,
	"trigger_type" text DEFAULT 'manual' NOT NULL,
	"trigger_user" text DEFAULT 'system' NOT NULL,
	"worker_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"current_stage" text DEFAULT 'waiting_for_worker' NOT NULL,
	"retry_number" integer DEFAULT 0 NOT NULL,
	"rows_extracted" bigint DEFAULT 0 NOT NULL,
	"rows_loaded" bigint DEFAULT 0 NOT NULL,
	"rows_rejected" bigint DEFAULT 0 NOT NULL,
	"watermark_before" text,
	"watermark_after" text,
	"duration_ms" integer,
	"error_message" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "pipeline_executions_execution_code_unique" UNIQUE("execution_code")
);
--> statement-breakpoint
CREATE TABLE "pipeline_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"pipeline_id" integer NOT NULL,
	"tenant_id" integer NOT NULL,
	"version_number" integer NOT NULL,
	"lifecycle_state" text DEFAULT 'draft' NOT NULL,
	"change_summary" text DEFAULT 'Initial definition' NOT NULL,
	"definition_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"published_by" text,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pipelines" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"pipeline_type" text DEFAULT 'incremental' NOT NULL,
	"environment" text DEFAULT 'production' NOT NULL,
	"owner" text DEFAULT 'Data Engineering' NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source_connection_id" integer,
	"source_table" text DEFAULT '' NOT NULL,
	"destination_connection_id" integer,
	"destination_table" text DEFAULT '' NOT NULL,
	"extraction_strategy" text DEFAULT 'watermark' NOT NULL,
	"watermark_column" text,
	"primary_key_column" text,
	"load_strategy" text DEFAULT 'upsert' NOT NULL,
	"batch_size" integer DEFAULT 50000 NOT NULL,
	"parallelism" integer DEFAULT 2 NOT NULL,
	"schedule_cron" text,
	"current_version" integer DEFAULT 1 NOT NULL,
	"last_execution_status" text,
	"last_executed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"setting_key" text NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"value_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" text DEFAULT 'system' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_settings_setting_key_unique" UNIQUE("setting_key")
);
--> statement-breakpoint
CREATE TABLE "quality_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL,
	"pipeline_id" integer,
	"name" text NOT NULL,
	"dimension" text NOT NULL,
	"rule_type" text NOT NULL,
	"target_table" text NOT NULL,
	"target_column" text,
	"expression" text NOT NULL,
	"failure_action" text DEFAULT 'warn' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_status" text DEFAULT 'pending' NOT NULL,
	"last_checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "schema_changes" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL,
	"connection_id" integer NOT NULL,
	"database_name" text NOT NULL,
	"schema_name" text NOT NULL,
	"table_name" text NOT NULL,
	"column_name" text,
	"change_type" text NOT NULL,
	"previous_definition" text,
	"new_definition" text,
	"severity" text DEFAULT 'warning' NOT NULL,
	"resolution_status" text DEFAULT 'open' NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "secret_references" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL,
	"reference_key" text NOT NULL,
	"cipher_text" text NOT NULL,
	"iv" text NOT NULL,
	"auth_tag" text NOT NULL,
	"key_version" integer DEFAULT 1 NOT NULL,
	"rotated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "secret_references_reference_key_unique" UNIQUE("reference_key")
);
--> statement-breakpoint
CREATE TABLE "tenant_users" (
	"id" serial PRIMARY KEY NOT NULL,
	"tenant_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"role" text DEFAULT 'data_engineer' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"industry" text DEFAULT 'Pharmaceutical' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"storage_quota_gb" integer DEFAULT 500 NOT NULL,
	"max_concurrent_pipelines" integer DEFAULT 10 NOT NULL,
	"retention_days" integer DEFAULT 90 NOT NULL,
	"environment" text DEFAULT 'production' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"uid" text NOT NULL,
	"email" text NOT NULL,
	"display_name" text DEFAULT '' NOT NULL,
	"role" text DEFAULT 'data_engineer' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_uid_unique" UNIQUE("uid")
);
--> statement-breakpoint
ALTER TABLE "application_logs" ADD CONSTRAINT "application_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_logs" ADD CONSTRAINT "application_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_health_history" ADD CONSTRAINT "connection_health_history_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_health_history" ADD CONSTRAINT "connection_health_history_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execution_logs" ADD CONSTRAINT "execution_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execution_logs" ADD CONSTRAINT "execution_logs_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "public"."pipelines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execution_logs" ADD CONSTRAINT "execution_logs_execution_id_pipeline_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."pipeline_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_assets" ADD CONSTRAINT "metadata_assets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_assets" ADD CONSTRAINT "metadata_assets_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_executions" ADD CONSTRAINT "pipeline_executions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_executions" ADD CONSTRAINT "pipeline_executions_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "public"."pipelines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_executions" ADD CONSTRAINT "pipeline_executions_pipeline_version_id_pipeline_versions_id_fk" FOREIGN KEY ("pipeline_version_id") REFERENCES "public"."pipeline_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_versions" ADD CONSTRAINT "pipeline_versions_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "public"."pipelines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline_versions" ADD CONSTRAINT "pipeline_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipelines" ADD CONSTRAINT "pipelines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipelines" ADD CONSTRAINT "pipelines_source_connection_id_connections_id_fk" FOREIGN KEY ("source_connection_id") REFERENCES "public"."connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipelines" ADD CONSTRAINT "pipelines_destination_connection_id_connections_id_fk" FOREIGN KEY ("destination_connection_id") REFERENCES "public"."connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_rules" ADD CONSTRAINT "quality_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_rules" ADD CONSTRAINT "quality_rules_pipeline_id_pipelines_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "public"."pipelines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schema_changes" ADD CONSTRAINT "schema_changes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schema_changes" ADD CONSTRAINT "schema_changes_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "secret_references" ADD CONSTRAINT "secret_references_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_users" ADD CONSTRAINT "tenant_users_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_users" ADD CONSTRAINT "tenant_users_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_logs_tenant_ts_idx" ON "application_logs" USING btree ("tenant_id","timestamp");--> statement-breakpoint
CREATE INDEX "app_logs_level_event_idx" ON "application_logs" USING btree ("log_level","event_code");--> statement-breakpoint
CREATE INDEX "audit_logs_tenant_ts_idx" ON "audit_logs" USING btree ("tenant_id","timestamp");--> statement-breakpoint
CREATE INDEX "conn_health_conn_idx" ON "connection_health_history" USING btree ("connection_id","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "connections_tenant_code_idx" ON "connections" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE INDEX "connections_tenant_status_idx" ON "connections" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "exec_logs_exec_idx" ON "execution_logs" USING btree ("execution_id","timestamp");--> statement-breakpoint
CREATE INDEX "exec_logs_tenant_ts_idx" ON "execution_logs" USING btree ("tenant_id","timestamp");--> statement-breakpoint
CREATE UNIQUE INDEX "metadata_assets_fqn_idx" ON "metadata_assets" USING btree ("connection_id","database_name","schema_name","table_name");--> statement-breakpoint
CREATE INDEX "metadata_assets_tenant_idx" ON "metadata_assets" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "executions_tenant_started_idx" ON "pipeline_executions" USING btree ("tenant_id","started_at");--> statement-breakpoint
CREATE INDEX "executions_pipeline_started_idx" ON "pipeline_executions" USING btree ("pipeline_id","started_at");--> statement-breakpoint
CREATE INDEX "executions_status_idx" ON "pipeline_executions" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "pipeline_versions_unique_idx" ON "pipeline_versions" USING btree ("pipeline_id","version_number");--> statement-breakpoint
CREATE UNIQUE INDEX "pipelines_tenant_code_idx" ON "pipelines" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE INDEX "pipelines_tenant_status_idx" ON "pipelines" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "quality_rules_tenant_idx" ON "quality_rules" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "schema_changes_tenant_idx" ON "schema_changes" USING btree ("tenant_id","detected_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tenant_users_unique_idx" ON "tenant_users" USING btree ("tenant_id","user_id");