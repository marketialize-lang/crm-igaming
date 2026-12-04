-- T52: idempotência para fontes de integração aditivas, sem mudar o webhook v1.
CREATE TABLE external_event_keys (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (entity_type IN ('player','transaction','bet','bonus')),
  key_hash text NOT NULL,
  source text NOT NULL CHECK (source IN ('spreadsheet','pixel','postback','database')),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','accepted')),
  reserved_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_id, entity_type, key_hash)
);
CREATE INDEX external_event_keys_expired_reservations_idx
  ON external_event_keys (reserved_at) WHERE state = 'reserved';
ALTER TABLE external_event_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE external_event_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON external_event_keys
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON external_event_keys TO crm_app;
