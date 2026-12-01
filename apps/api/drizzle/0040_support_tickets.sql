-- Chamados ao vendedor, vinculados a cada instalacao e sem referencia a dados de jogadores.
ALTER TABLE instance_support ADD COLUMN first_response_business_days smallint CHECK (first_response_business_days BETWEEN 1 AND 30);

CREATE TABLE seller_support_tickets (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject       varchar(120) NOT NULL CHECK (char_length(subject) >= 3),
  description   varchar(5000) NOT NULL CHECK (char_length(description) >= 10),
  doctor_report text CHECK (doctor_report IS NULL OR char_length(doctor_report) <= 65536),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX seller_support_tickets_tenant_created_idx ON seller_support_tickets (tenant_id, created_at DESC);
ALTER TABLE seller_support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE seller_support_tickets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON seller_support_tickets
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON seller_support_tickets TO crm_app;
