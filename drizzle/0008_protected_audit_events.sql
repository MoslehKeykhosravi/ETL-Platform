-- Additive migration: Separate append-only protected audit trail for destructive log-management actions.
CREATE TABLE IF NOT EXISTS "protected_audit_events" (
  "id" serial PRIMARY KEY NOT NULL,
  "timestamp" timestamp with time zone DEFAULT now() NOT NULL,
  "actor_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "actor_email" text NOT NULL,
  "actor_role" text NOT NULL,
  "action" text NOT NULL,
  "log_category" text NOT NULL,
  "scope_type" text NOT NULL,
  "tenant_id" integer REFERENCES "tenants"("id") ON DELETE SET NULL,
  "service_name" text,
  "affected_count" integer DEFAULT 0 NOT NULL,
  "skipped_protected_count" integer DEFAULT 0 NOT NULL,
  "skipped_retention_count" integer DEFAULT 0 NOT NULL,
  "affected_ids_sample" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "filters_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "reason" text NOT NULL,
  "client_ip" text,
  "user_agent" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE INDEX IF NOT EXISTS "protected_audit_events_ts_idx" ON "protected_audit_events" ("timestamp");
CREATE INDEX IF NOT EXISTS "protected_audit_events_category_idx" ON "protected_audit_events" ("log_category", "timestamp");
CREATE INDEX IF NOT EXISTS "protected_audit_events_tenant_idx" ON "protected_audit_events" ("tenant_id", "timestamp");
