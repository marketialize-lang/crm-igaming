-- A fila organiza excecoes operacionais sem interferir no processamento de pagamentos.
CREATE TABLE payment_exception_sla (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  withdrawal_hours integer NOT NULL DEFAULT 24 CHECK (withdrawal_hours BETWEEN 1 AND 720),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, brand_id)
);

CREATE TABLE payment_exception_work (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('deposit_pending','withdrawal_delayed','chargeback')),
  transaction_id text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved','dismissed')),
  owner text,
  resolution text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  PRIMARY KEY (tenant_id, brand_id, kind, transaction_id)
);

ALTER TABLE payment_exception_sla ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_exception_sla FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_exception_sla
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE payment_exception_work ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_exception_work FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_exception_work
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON payment_exception_sla, payment_exception_work TO crm_app;
