-- Simulador de lucro antes do disparo, prometido x entregue e Fila de dinheiro (acoes com valor esperado + log).

-- Ajustes do dono (1 linha por tenant): custo da licenca e priors CONSERVADORES do simulador (usados so sem historico suficiente).
CREATE TABLE money_settings (
  tenant_id           uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  license_cost_month  numeric(20,2) CHECK (license_cost_month IS NULL OR license_cost_month >= 0),
  prior_return_pct    numeric(6,3) NOT NULL DEFAULT 1.5  CHECK (prior_return_pct BETWEEN 0 AND 100),
  prior_baseline_pct  numeric(6,3) NOT NULL DEFAULT 4    CHECK (prior_baseline_pct BETWEEN 0 AND 100),
  prior_margin_pct    numeric(6,3) NOT NULL DEFAULT 10   CHECK (prior_margin_pct BETWEEN 0 AND 100),
  prior_bonus_pct     numeric(6,3) NOT NULL DEFAULT 5    CHECK (prior_bonus_pct BETWEEN 0 AND 1000),
  prior_deposits      numeric(6,2) NOT NULL DEFAULT 2.5  CHECK (prior_deposits BETWEEN 0.1 AND 1000),
  -- Fila de dinheiro: % do dinheiro em risco que se espera recuperar em cada tipo de acao (heuristicas, editaveis)
  whale_recover_pct   numeric(6,3) NOT NULL DEFAULT 15   CHECK (whale_recover_pct BETWEEN 0 AND 100),
  stall_loss_pct      numeric(6,3) NOT NULL DEFAULT 4    CHECK (stall_loss_pct BETWEEN 0 AND 100),
  migrate_pct         numeric(6,3) NOT NULL DEFAULT 10   CHECK (migrate_pct BETWEEN 0 AND 100),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- "Previsto" congelado no momento do disparo (ou ao simular com salvar): base do "prometido x entregue".
CREATE TABLE forecast_snapshots (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id        uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  automation_kind text NOT NULL CHECK (automation_kind IN ('journey','campaign')),
  automation_id   uuid NOT NULL,
  created_by      uuid,
  source          text NOT NULL DEFAULT 'simulacao' CHECK (source IN ('simulacao','disparo')),
  net_p10         numeric(24,8) NOT NULL,
  net_p50         numeric(24,8) NOT NULL,
  net_p90         numeric(24,8) NOT NULL,
  message_cost    numeric(24,8) NOT NULL DEFAULT 0,
  weak            boolean NOT NULL,
  input           jsonb NOT NULL DEFAULT '{}',
  result          jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX forecast_snapshots_auto_idx ON forecast_snapshots (automation_id, created_at DESC);

-- Log da Fila de dinheiro: toda acao executada (ou aberta ja preenchida) com quem confirmou e o valor esperado na hora.
CREATE TABLE money_queue_log (
  id            bigserial PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id      uuid,
  action_key    text NOT NULL,
  kind          text NOT NULL,
  mode          text NOT NULL CHECK (mode IN ('executada','aberta')),
  actor         uuid,
  expected_low  numeric(24,8),
  expected_mid  numeric(24,8),
  expected_high numeric(24,8),
  confidence    numeric(5,4),
  summary       text NOT NULL,
  details       jsonb NOT NULL DEFAULT '{}',
  at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX money_queue_log_idx ON money_queue_log (tenant_id, at DESC);
CREATE INDEX money_queue_log_key_idx ON money_queue_log (tenant_id, action_key, at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['money_settings','forecast_snapshots','money_queue_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON money_settings TO crm_app;
GRANT SELECT, INSERT ON forecast_snapshots TO crm_app;
GRANT SELECT, INSERT ON money_queue_log TO crm_app;
GRANT USAGE, SELECT ON SEQUENCE money_queue_log_id_seq TO crm_app;
