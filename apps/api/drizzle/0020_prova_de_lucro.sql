-- Motores 2 e 3: holdout que prova lucro, piloto automatico, bonus desperdicado, rodadas gratis em jogos do criador.

-- ---------------------------------------------------------------- rodadas gratis (catalogo de bonus + custo dos jogos)
ALTER TABLE bonus_catalog DROP CONSTRAINT IF EXISTS bonus_catalog_type_check;
ALTER TABLE bonus_catalog ADD CONSTRAINT bonus_catalog_type_check
  CHECK (type IN ('deposito','cashback','free_spins','aposta_gratis','outro','rodadas_gratis'));
ALTER TABLE bonus_catalog
  ADD COLUMN fs_game_id         text,
  ADD COLUMN fs_rounds          int CHECK (fs_rounds IS NULL OR fs_rounds BETWEEN 1 AND 10000),
  ADD COLUMN fs_value_per_round numeric(20,8) CHECK (fs_value_per_round IS NULL OR fs_value_per_round > 0),
  ADD COLUMN fs_currency        text;
-- taxa de rodada gratis cobrada pelo provedor, em % sobre o valor apostado (0 para jogos do criador)
ALTER TABLE cost_games ADD COLUMN fs_provider_fee_pct numeric(6,3) NOT NULL DEFAULT 0 CHECK (fs_provider_fee_pct >= 0 AND fs_provider_fee_pct <= 100);

-- alerta no painel: automacao pausada sozinha por prejuizo provado
ALTER TABLE money_alerts DROP CONSTRAINT IF EXISTS money_alerts_kind_check;
ALTER TABLE money_alerts ADD CONSTRAINT money_alerts_kind_check
  CHECK (kind IN ('baleia_esfriando','baleia_precoce','risco_dano','gateway_caiu','queda_aprovacao',
                  'saque_vip','saque_sla','bonus_prejuizo','cacador_bonus','auto_pausa'));

-- ---------------------------------------------------------------- configuracao do dono (1 linha por tenant)
CREATE TABLE uplift_settings (
  tenant_id           uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  global_holdout_pct  numeric(5,2) NOT NULL DEFAULT 5  CHECK (global_holdout_pct BETWEEN 0 AND 20),
  default_control_pct numeric(5,2) NOT NULL DEFAULT 10 CHECK (default_control_pct BETWEEN 2 AND 50),
  -- min_control_pct: a API so aceita >= 1; 0 so por SQL (testes antigos)
  min_control_pct     numeric(5,2) NOT NULL DEFAULT 2  CHECK (min_control_pct BETWEEN 0 AND 50),
  auto_pause          boolean NOT NULL DEFAULT true,
  monthly_budget      numeric(20,2) CHECK (monthly_budget IS NULL OR monthly_budget >= 0),
  min_return          numeric(8,3) NOT NULL DEFAULT 0,       -- retorno minimo: lucro incremental / custo de bonus
  exploration_pct     numeric(5,2) NOT NULL DEFAULT 5  CHECK (exploration_pct BETWEEN 0 AND 100),
  variant_cap_pct     numeric(5,2) NOT NULL DEFAULT 70 CHECK (variant_cap_pct BETWEEN 1 AND 100),
  window_days         int NOT NULL DEFAULT 7  CHECK (window_days BETWEEN 1 AND 90),
  min_days            int NOT NULL DEFAULT 7  CHECK (min_days BETWEEN 1 AND 365),
  min_players_arm     int NOT NULL DEFAULT 100 CHECK (min_players_arm BETWEEN 2 AND 1000000),
  seg_min_players     int NOT NULL DEFAULT 100 CHECK (seg_min_players BETWEEN 2 AND 1000000),
  winsor_pct          numeric(5,2) NOT NULL DEFAULT 1 CHECK (winsor_pct BETWEEN 0 AND 10),
  alpha               numeric(5,4) NOT NULL DEFAULT 0.05 CHECK (alpha BETWEEN 0.001 AND 0.2),
  bonus_cap_30d       numeric(20,2) CHECK (bonus_cap_30d IS NULL OR bonus_cap_30d >= 0),   -- teto de bonus por jogador em 30 dias
  loss_block_amount   numeric(20,2) CHECK (loss_block_amount IS NULL OR loss_block_amount >= 0), -- sem bonus apos perda >= X em 24h
  creator_priority    boolean NOT NULL DEFAULT true,
  budget_blocked      boolean NOT NULL DEFAULT false,
  budget_spent        numeric(20,2) NOT NULL DEFAULT 0,
  last_run_day        date,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- quem esta em qual braco, por automacao (1a decisao e definitiva)
CREATE TABLE automation_assignments (
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id      uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  automation_kind text NOT NULL CHECK (automation_kind IN ('journey','campaign')),
  automation_id uuid NOT NULL,
  player_id     uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  grp           text NOT NULL CHECK (grp IN ('tratado','controle','holdout_global')),
  variant_id    uuid,
  assigned_on   date NOT NULL,
  temperature   text,
  country       text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (automation_id, player_id)
);
CREATE INDEX automation_assignments_player_idx ON automation_assignments (player_id, assigned_on);
CREATE INDEX automation_assignments_brand_idx ON automation_assignments (tenant_id, brand_id, assigned_on);

-- ajustes por automacao (controle %, auto-pausa propria, pausa do piloto, soneca apos "desfazer")
CREATE TABLE automation_controls (
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  automation_id uuid PRIMARY KEY,
  automation_kind text NOT NULL CHECK (automation_kind IN ('journey','campaign')),
  control_pct   numeric(5,2) CHECK (control_pct IS NULL OR control_pct BETWEEN 0 AND 50),
  auto_pause    boolean,
  paused_by_autopilot boolean NOT NULL DEFAULT false,
  prev_status   text,
  snoozed_until date,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- prova diaria (historico do intervalo sequencial)
CREATE TABLE automation_proof (
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id      uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  automation_kind text NOT NULL,
  automation_id uuid NOT NULL,
  day           date NOT NULL,
  state         text NOT NULL CHECK (state IN ('aprendendo','provado_lucro','sem_prova','prejuizo_provado')),
  n_treated     int NOT NULL DEFAULT 0,
  n_control     int NOT NULL DEFAULT 0,
  mean_treated  numeric(24,8) NOT NULL DEFAULT 0,
  mean_control  numeric(24,8) NOT NULL DEFAULT 0,
  diff          numeric(24,8) NOT NULL DEFAULT 0,
  ci_low        numeric(24,8),
  ci_high       numeric(24,8),
  incremental_total numeric(24,8) NOT NULL DEFAULT 0,   -- diff x tratados
  bonus_cost    numeric(24,8) NOT NULL DEFAULT 0,
  days_observed int NOT NULL DEFAULT 0,
  roi           numeric(12,4),
  computed_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (automation_id, day)
);
CREATE INDEX automation_proof_brand_idx ON automation_proof (tenant_id, brand_id, day);

-- variantes de oferta de uma campanha (Thompson sampling)
CREATE TABLE offer_variants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  bonus_id    uuid NOT NULL REFERENCES bonus_catalog(id) ON DELETE CASCADE,
  weight      numeric(8,6) NOT NULL DEFAULT 0,
  cap_pct     numeric(5,2) CHECK (cap_pct IS NULL OR cap_pct BETWEEN 1 AND 100),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, bonus_id)
);

-- log de auditoria do piloto automatico (com "desfazer")
CREATE TABLE autopilot_log (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid,
  automation_id uuid,
  kind        text NOT NULL CHECK (kind IN ('auto_pausa','realocacao','supressao','orcamento','configuracao','desfazer')),
  actor       text NOT NULL,                       -- 'autopilot' ou id do usuario
  summary     text NOT NULL,
  details     jsonb NOT NULL DEFAULT '{}',
  undo        jsonb,
  undone_at   timestamptz,
  undone_by   uuid,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX autopilot_log_idx ON autopilot_log (tenant_id, at DESC);

-- regras de supressao de bonus por segmento (editaveis e reversiveis)
CREATE TABLE bonus_suppression_rules (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid REFERENCES brands(id) ON DELETE CASCADE,
  temperature text,
  value_band  text CHECK (value_band IS NULL OR value_band IN ('baixo','medio','alto')),
  country     text,
  source      text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','detector')),
  klass       text,                                -- classe do detector que originou a regra
  active      boolean NOT NULL DEFAULT true,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  reverted_at timestamptz
);
CREATE INDEX bonus_suppression_rules_idx ON bonus_suppression_rules (tenant_id, active);

-- cortes dos decis de lucro real 90d por casa (para classificar o jogador na faixa de valor)
CREATE TABLE value_cutoffs (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  cuts        jsonb NOT NULL,
  computed_on date NOT NULL,
  PRIMARY KEY (brand_id)
);

-- ---------------------------------------------------------------- acao de saida assinada (HMAC-SHA256) para a plataforma da casa
CREATE TABLE action_endpoints (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid PRIMARY KEY REFERENCES brands(id) ON DELETE CASCADE,
  url        text NOT NULL,
  secret_enc text NOT NULL,
  enabled    boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE outbound_actions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id        uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id       uuid REFERENCES players(id) ON DELETE SET NULL,
  kind            text NOT NULL CHECK (kind IN ('conceder_rodadas_gratis')),
  idempotency_key text NOT NULL,
  payload         jsonb NOT NULL,
  expected_cost   numeric(20,8) NOT NULL DEFAULT 0,
  status          text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','enviada','rejeitada','desistiu','sem_endpoint')),
  attempts        int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text,
  last_status     int,
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz,
  UNIQUE (brand_id, idempotency_key)
);
CREATE INDEX outbound_actions_due_idx ON outbound_actions (tenant_id, status, next_attempt_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['uplift_settings','automation_assignments','automation_controls','automation_proof','offer_variants','autopilot_log',
                           'bonus_suppression_rules','value_cutoffs','action_endpoints','outbound_actions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
  END LOOP;
END $$;
GRANT USAGE, SELECT ON SEQUENCE autopilot_log_id_seq TO crm_app;
