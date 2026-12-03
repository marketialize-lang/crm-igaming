-- T52/T51: mapeamentos de planilha lembrados por casa e tipo de relatório.
CREATE TABLE spreadsheet_mappings (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  report_type text NOT NULL CHECK (report_type IN ('players','deposits','withdrawals','bets_ggr','bonuses','payment_transactions')),
  rules jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_headers jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_id, report_type)
);
ALTER TABLE spreadsheet_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE spreadsheet_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON spreadsheet_mappings
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON spreadsheet_mappings TO crm_app;
