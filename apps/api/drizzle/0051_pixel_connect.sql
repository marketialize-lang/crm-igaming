-- T52: setup do pixel e observações de funil fora do contrato de eventos v1.
CREATE TABLE pixel_configs (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid PRIMARY KEY REFERENCES brands(id) ON DELETE CASCADE,
  public_key text NOT NULL UNIQUE,
  allowed_origins text[] NOT NULL DEFAULT '{}',
  recording_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE pixel_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pixel_configs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pixel_configs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
-- A função pública só revela a configuração pública mínima; o app não recebe SELECT global na tabela.
CREATE POLICY pixel_config_lookup ON pixel_configs FOR SELECT TO crm_owner USING (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON pixel_configs TO crm_app;
CREATE FUNCTION pixel_config_by_key(p_key text)
RETURNS TABLE (tenant_id uuid, brand_id uuid, allowed_origins text[], recording_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.tenant_id, p.brand_id, p.allowed_origins, p.recording_until
  FROM public.pixel_configs p WHERE p.public_key = p_key
$$;
REVOKE ALL ON FUNCTION pixel_config_by_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pixel_config_by_key(text) TO crm_app;

CREATE TABLE pixel_visits (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  event_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('page_view','signup','login','deposit_unconfirmed','record_hint')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  page_path text NOT NULL DEFAULT '/',
  player_hash text,
  transaction_key_hash text,
  amount numeric(18,6),
  currency char(3),
  selector_hint jsonb,
  confirmed_at timestamptz,
  confirmation_source text CHECK (confirmation_source IS NULL OR confirmation_source IN ('spreadsheet','postback','database')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, event_id),
  CHECK (amount IS NULL OR amount >= 0),
  CHECK ((action = 'deposit_unconfirmed') OR (amount IS NULL AND currency IS NULL AND transaction_key_hash IS NULL)),
  CHECK ((confirmed_at IS NULL) = (confirmation_source IS NULL))
);
CREATE UNIQUE INDEX pixel_unconfirmed_transaction_uq ON pixel_visits (brand_id, transaction_key_hash)
  WHERE action = 'deposit_unconfirmed' AND transaction_key_hash IS NOT NULL;
CREATE INDEX pixel_visits_funnel_idx ON pixel_visits (brand_id, action, occurred_at DESC);
ALTER TABLE pixel_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE pixel_visits FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pixel_visits
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON pixel_visits TO crm_app;
GRANT USAGE, SELECT ON SEQUENCE pixel_visits_id_seq TO crm_app;
