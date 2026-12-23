-- Migration 0007: Formal worker identity expiration column
-- Additive & backward compatible with 0000-0006.

ALTER TABLE worker_identities
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE INDEX IF NOT EXISTS worker_identities_expires_at_idx
  ON worker_identities (expires_at);
