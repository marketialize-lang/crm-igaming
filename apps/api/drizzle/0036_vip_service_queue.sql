-- Fila operacional VIP por casa. Não usa perda, saldo ou receita como critério de prioridade.
CREATE TABLE vip_service_sla (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  value_tier text NOT NULL CHECK (value_tier IN ('ouro','diamante')),
  hours integer NOT NULL CHECK (hours BETWEEN 1 AND 720),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, brand_id, value_tier)
);

CREATE TABLE vip_service_work (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('service','payment')),
  transaction_id text,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 240),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved','dismissed')),
  owner text,
  resolution text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CHECK ((kind = 'service' AND transaction_id IS NULL) OR (kind = 'payment' AND transaction_id IS NOT NULL)),
  UNIQUE (tenant_id, brand_id, kind, transaction_id)
);
CREATE INDEX vip_service_work_open_idx ON vip_service_work (tenant_id, brand_id, created_at) WHERE status IN ('open','in_progress');

ALTER TABLE vip_service_sla ENABLE ROW LEVEL SECURITY;
ALTER TABLE vip_service_sla FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vip_service_sla
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE vip_service_work ENABLE ROW LEVEL SECURITY;
ALTER TABLE vip_service_work FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON vip_service_work
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON vip_service_sla, vip_service_work TO crm_app;

-- Habilita o novo aviso nos vínculos existentes do Chefe no bolso sem alterar os demais alertas.
UPDATE pocket_links SET alerts = alerts || '["vip"]'::jsonb WHERE NOT (alerts ? 'vip');

