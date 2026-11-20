-- 0011_fase4 — conversa transferida entre numeros (W-5) e Fase 4 (camada de dinheiro).

-- ---------------------------------------------------------------- WhatsApp: conversation.transferred (W-5)
-- A janela de 24h e por numero: window_inbound_at = ultima mensagem do jogador recebida NO numero atual da conversa.
-- Na transferencia a conversa passa para o numero novo e a janela recomeca (so abre quando a pessoa escrever para ele).
ALTER TABLE wa_conversations
  ADD COLUMN window_inbound_at           timestamptz,
  ADD COLUMN transferred_at              timestamptz,
  ADD COLUMN transferred_from_account_id uuid,
  ADD COLUMN transfer_reason             text CHECK (transfer_reason IN ('disabled','removed'));
UPDATE wa_conversations SET window_inbound_at = last_inbound_at WHERE window_inbound_at IS NULL;

-- ---------------------------------------------------------------- Fase 4: jogador (risco de dano, baleia precoce, cacador de bonus)
ALTER TABLE players
  ADD COLUMN rg_level_at          timestamptz,           -- ultima mudanca de nivel de risco de dano
  ADD COLUMN rg_released_at       timestamptz,           -- liberacao manual (volta ao nivel 1)
  ADD COLUMN rg_released_by       uuid,
  ADD COLUMN early_whale_score    numeric(8,4),          -- 0..1 (media ponderada de percentis nos primeiros 15 dias)
  ADD COLUMN early_whale_at       timestamptz,           -- passou do limiar (alerta + fila do dia)
  ADD COLUMN early_whale_details  jsonb,
  ADD COLUMN bonus_hunter         boolean NOT NULL DEFAULT false,
  ADD COLUMN bonus_hunter_at      timestamptz,
  ADD COLUMN bonus_hunter_reasons text[] NOT NULL DEFAULT '{}',
  ADD COLUMN bonus_hunter_released_at timestamptz,       -- liberado pelo dono: nao volta a marcar pelos mesmos fatos
  ADD COLUMN ignores_automation_at timestamptz;          -- VIP que ignora a automacao: sai da regua, entra na fila (4)
CREATE INDEX players_rg_level_idx ON players (tenant_id, brand_id, rg_level) WHERE rg_level >= 2;

-- Deposito com bonus (contrato v1: deposito.bonus_id) para "dependencia de bonus" e cacador de bonus.
ALTER TABLE transactions ADD COLUMN bonus_id text;

-- Historico de estados do jogador (elegibilidade do 提成 NO MOMENTO do deposito): risco_dano (nivel), cacador_bonus (0/1).
CREATE TABLE player_state_history (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id  uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('risco_dano','cacador_bonus')),
  value      int NOT NULL,
  reason     text,
  by_user    uuid,
  at         timestamptz NOT NULL
);
CREATE INDEX player_state_history_idx ON player_state_history (player_id, kind, at);

-- Fuso do usuario (fila do dia as 08:00 e 日报 as 09:00 no fuso do destinatario). NULL = fuso da 1a casa / UTC.
ALTER TABLE users ADD COLUMN timezone text;

-- Equipe: regra de 提成 (TeamCommissionRule do @crm/commission).
ALTER TABLE teams ADD COLUMN commission_rule jsonb;

-- Notas: "ligacao" (contato valido para atribuicao).
ALTER TABLE player_notes DROP CONSTRAINT IF EXISTS player_notes_kind_check;
ALTER TABLE player_notes ADD CONSTRAINT player_notes_kind_check CHECK (kind IN ('note','contact','care','system','call'));

-- ---------------------------------------------------------------- alertas da camada de dinheiro
CREATE TABLE money_alerts (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('baleia_esfriando','baleia_precoce','risco_dano','gateway_caiu','queda_aprovacao',
                                           'saque_vip','saque_sla','bonus_prejuizo','cacador_bonus')),
  dedup_key  text NOT NULL,
  player_id  uuid REFERENCES players(id) ON DELETE CASCADE,
  details    jsonb NOT NULL DEFAULT '{}',
  at         timestamptz NOT NULL,
  ack_at     timestamptz,
  ack_by     uuid,
  UNIQUE (tenant_id, kind, dedup_key)
);
CREATE INDEX money_alerts_brand_idx ON money_alerts (tenant_id, brand_id, at DESC);

-- ---------------------------------------------------------------- fila do dia
CREATE TABLE queue_days (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day          date NOT NULL,
  generated_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, day)
);
CREATE TABLE queue_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id       uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id      uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day            date NOT NULL,
  section        smallint NOT NULL CHECK (section BETWEEN 1 AND 7),
  reason_code    text NOT NULL,
  reason_args    jsonb NOT NULL DEFAULT '{}',
  value_base     numeric(20,8) NOT NULL DEFAULT 0,
  predicted90_base numeric(20,8) NOT NULL DEFAULT 0,
  offer_allowed  boolean NOT NULL DEFAULT true,
  status         text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto','contatado','sem_resposta','nao_quis','depositou','nao_contatar_hoje')),
  outcome_at     timestamptz,
  outcome_by     uuid,
  attributed_transaction_id text,
  is_new         boolean NOT NULL DEFAULT false,        -- entrou depois da geracao das 08:00 (destaque)
  created_at     timestamptz NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, day, player_id)
);
CREATE INDEX queue_items_day_idx ON queue_items (tenant_id, day, user_id, section);

-- ---------------------------------------------------------------- 日报
CREATE TABLE report_subscriptions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope      text NOT NULL CHECK (scope IN ('all','brand','team','agent')),
  scope_id   uuid,
  hour       smallint NOT NULL DEFAULT 9 CHECK (hour BETWEEN 0 AND 23),
  locale     text,                                   -- NULL = idioma do destinatario
  channel    text NOT NULL DEFAULT 'painel' CHECK (channel IN ('painel')),
  active     boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE daily_reports (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscription_id uuid REFERENCES report_subscriptions(id) ON DELETE SET NULL,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope           text NOT NULL,
  scope_id        uuid,
  report_date     date NOT NULL,
  locale          text NOT NULL,
  content         jsonb NOT NULL,
  generated_at    timestamptz NOT NULL,
  UNIQUE (user_id, scope, scope_id, report_date)
);
CREATE UNIQUE INDEX daily_reports_all_uq ON daily_reports (user_id, scope, report_date) WHERE scope_id IS NULL;

-- Cambio para a moeda base dentro de consultas (taxa mais recente ate o dia; sem ela, a mais antiga; moeda base = 1).
CREATE FUNCTION crm_rate_to_base(cur text, d date) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN cur IS NULL THEN NULL
    WHEN cur = (SELECT base_currency FROM tenants WHERE id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) THEN 1::numeric
    ELSE coalesce(
      (SELECT rate_to_base FROM fx_rates WHERE currency = cur AND date <= d ORDER BY date DESC LIMIT 1),
      (SELECT rate_to_base FROM fx_rates WHERE currency = cur ORDER BY date ASC LIMIT 1))
  END
$$;
GRANT EXECUTE ON FUNCTION crm_rate_to_base(text, date) TO crm_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['player_state_history','money_alerts','queue_days','queue_items','report_subscriptions','daily_reports'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON money_alerts, queue_days, queue_items, report_subscriptions, daily_reports TO crm_app;
GRANT DELETE ON report_subscriptions TO crm_app;
-- Historico de estado: so INSERT/SELECT.
GRANT SELECT, INSERT ON player_state_history TO crm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO crm_app;
