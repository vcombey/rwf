CREATE SCHEMA IF NOT EXISTS rwf_runtime;
CREATE TABLE IF NOT EXISTS rwf_runtime.idempotency_keys (
  scope_user text NOT NULL,
  key uuid NOT NULL,
  route text NOT NULL,
  body_hash text NOT NULL,
  status integer NOT NULL,
  kind text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_user, key)
);
CREATE INDEX IF NOT EXISTS idempotency_expiry ON rwf_runtime.idempotency_keys (created_at);
REVOKE ALL ON rwf_runtime.idempotency_keys FROM PUBLIC, rwf_sync;
