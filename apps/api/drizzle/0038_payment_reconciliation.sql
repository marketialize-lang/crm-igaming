-- Mapeamentos por provedor e divergencias normalizadas da conciliacao de pagamentos.
-- O CSV original nao e persistido.
CREATE TABLE fin_provider_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES fin_accounts(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (length(provider) BETWEEN 1 AND 80),
  payment_method text NOT NULL CHECK (length(payment_method) BETWEEN 1 AND 64),
  columns jsonb NOT NULL,
  delimiter text NOT NULL DEFAULT ',' CHECK (delimiter IN (',',';',E'\\t')),
  tolerance_minutes integer NOT NULL DEFAULT 1440 CHECK (tolerance_minutes BETWEEN 0 AND 10080),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, account_id, provider)
);

CREATE TABLE fin_provider_recon_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES fin_accounts(id) ON DELETE CASCADE,
  provider text NOT NULL,
  row_number integer NOT NULL CHECK (row_number > 0),
  provider_transaction_id text,
  transaction_id text,
  statement_date timestamptz,
  statement_amount numeric(24,8),
  statement_currency text,
  statement_fee numeric(24,8),
  provider_status text,
  crm_amount numeric(24,8),
  crm_currency text,
  expected_fee numeric(24,8),
  issue text NOT NULL CHECK (issue IN ('unmatched_crm','unmatched_statement','duplicate','amount_difference','fee_difference','fx_difference','payout_pending')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  resolution_note text,
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'open' AND resolved_at IS NULL) OR (status = 'resolved' AND resolved_at IS NOT NULL))
);
CREATE INDEX fin_provider_recon_open_idx ON fin_provider_recon_items (tenant_id, account_id, created_at DESC) WHERE status = 'open';
CREATE INDEX fin_provider_recon_ref_idx ON fin_provider_recon_items (tenant_id, brand_id, provider, provider_transaction_id);

ALTER TABLE fin_provider_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin_provider_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fin_provider_mappings
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE fin_provider_recon_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin_provider_recon_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fin_provider_recon_items
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON fin_provider_mappings, fin_provider_recon_items TO crm_app;
