CREATE TABLE ai_token_accounts (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  initial_tokens bigint NOT NULL CHECK (initial_tokens BETWEEN 0 AND 1000000000000),
  credit_at timestamptz NOT NULL DEFAULT now(),
  warning_pct int NOT NULL DEFAULT 20 CHECK (warning_pct BETWEEN 1 AND 100),
  critical_pct int NOT NULL DEFAULT 10 CHECK (critical_pct BETWEEN 1 AND 100),
  CHECK (critical_pct < warning_pct)
);

CREATE TABLE ai_token_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  tokens bigint NOT NULL CHECK (tokens > 0),
  cost_usd numeric(14,6) NOT NULL CHECK (cost_usd >= 0),
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_token_reservations_tenant_created ON ai_token_reservations (tenant_id, created_at);

CREATE TABLE ai_token_alerts (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  credit_at timestamptz NOT NULL,
  level text NOT NULL CHECK (level IN ('warning', 'critical', 'exhausted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, credit_at, level)
);

ALTER TABLE ai_settings ADD COLUMN provider_exhausted_at timestamptz;

ALTER TABLE ai_usage ADD COLUMN brand_id uuid REFERENCES brands(id) ON DELETE SET NULL;
ALTER TABLE ai_usage ADD COLUMN agent_id uuid;
ALTER TABLE ai_usage ADD COLUMN tokens_estimated boolean;
CREATE INDEX ai_usage_tenant_brand_date ON ai_usage (tenant_id, brand_id, created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_token_accounts','ai_token_reservations','ai_token_alerts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON ai_token_accounts TO crm_app;
GRANT SELECT, INSERT, DELETE ON ai_token_reservations TO crm_app;
GRANT SELECT, INSERT ON ai_token_alerts TO crm_app;
