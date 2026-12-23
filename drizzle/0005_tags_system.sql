-- Migration: 0005_tags_system.sql
-- Adds reusable persistent tags and polymorphic entity_tags join table for
-- connections, pipelines, schedules, executions, tenants, and infrastructure resources.

CREATE TABLE IF NOT EXISTS tags (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'violet',
  description TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS tags_tenant_slug_uq
  ON tags (COALESCE(tenant_id, 0), slug);
CREATE INDEX IF NOT EXISTS tags_name_idx ON tags (name);

CREATE TABLE IF NOT EXISTS entity_tags (
  id SERIAL PRIMARY KEY,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT entity_tags_type_chk CHECK (
    entity_type IN ('connection', 'pipeline', 'schedule', 'execution', 'tenant', 'infrastructure')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS entity_tags_uq
  ON entity_tags (tag_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS entity_tags_lookup_idx
  ON entity_tags (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS entity_tags_tenant_idx
  ON entity_tags (tenant_id, entity_type);
