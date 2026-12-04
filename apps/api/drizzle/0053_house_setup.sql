-- T53: reusable payment account metadata and scoped setup invitations.
-- These records configure reporting/ingestion only; they never proxy payment traffic.
CREATE TABLE payment_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  provider text NOT NULL CHECK (length(provider) BETWEEN 1 AND 100),
  currency text NOT NULL CHECK (length(currency) BETWEEN 3 AND 10),
  methods jsonb NOT NULL DEFAULT '{}'::jsonb,
  settlement_days integer NOT NULL DEFAULT 0 CHECK (settlement_days BETWEEN 0 AND 365),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);
CREATE TABLE payment_account_brands (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES payment_accounts(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, brand_id)
);
CREATE INDEX payment_account_brands_brand_idx ON payment_account_brands (tenant_id, brand_id);
ALTER TABLE payout_channels ADD COLUMN account_id uuid REFERENCES payment_accounts(id) ON DELETE SET NULL;
CREATE INDEX payout_channels_account_idx ON payout_channels (account_id) WHERE account_id IS NOT NULL;

CREATE TABLE platform_setup_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  api_key_id uuid NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  api_public_key text NOT NULL,
  api_secret_enc text NOT NULL,
  locale text NOT NULL DEFAULT 'zh-CN' CHECK (locale IN ('pt-BR','en','zh-CN','es')),
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_setup_invites_brand_idx ON platform_setup_invites (tenant_id, brand_id, created_at DESC);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['payment_accounts','payment_account_brands','platform_setup_invites'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
  END LOOP;
END $$;
