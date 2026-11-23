-- 0014_custos_janelas_carteira — custo por mensagem (Cloud API), janelas gratis, origem de anuncio e carteira de creditos (modo revenda).

-- Origem de anuncio (Click-to-WhatsApp / CTA) e janela "free entry point" de 72h por conversa.
ALTER TABLE wa_conversations
  ADD COLUMN ctwa_clid       text,
  ADD COLUMN ad_id           text,
  ADD COLUMN ad_campaign_id  text,
  ADD COLUMN ad_source_type  text,
  ADD COLUMN ad_headline     text,
  ADD COLUMN fep_referral_at timestamptz,   -- chegada do anuncio que pode abrir a janela (a empresa tem 24h para responder)
  ADD COLUMN fep_opened_at   timestamptz,   -- resposta da empresa dentro das 24h: abre a janela
  ADD COLUMN fep_expires_at  timestamptz;   -- fep_opened_at + 72h
-- Primeiro anuncio que trouxe o jogador (origem do jogador).
ALTER TABLE players
  ADD COLUMN ctwa_clid      text,
  ADD COLUMN ad_id          text,
  ADD COLUMN ad_campaign_id text,
  ADD COLUMN ad_source_type text,
  ADD COLUMN ad_origin_at   timestamptz;

-- Custo por mensagem: classe esperada (antes de enviar) e custo real (status da Meta com `pricing`).
CREATE TABLE wa_message_costs (
  message_id        uuid PRIMARY KEY REFERENCES outbound_messages(id) ON DELETE CASCADE,
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id          uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  campaign_id       uuid,
  account_id        uuid,
  country           text,
  cost_class        text NOT NULL CHECK (cost_class IN ('free_fep','free_service','free_utility_window','utility','marketing')),
  reason            text NOT NULL,
  charge_category   text NOT NULL CHECK (charge_category IN ('marketing','utility')),
  currency          text,                      -- moeda da tabela de precos usada
  list_price        numeric(14,6),             -- tarifa cheia da categoria (null = sem preco configurado)
  expected_cost     numeric(14,6),             -- 0 se gratis; null = sem preco
  actual_cost       numeric(14,6),             -- custo real (status com pricing)
  pricing_category  text,
  pricing_billable  boolean,
  pricing_model     text,
  mismatch          boolean NOT NULL DEFAULT false,   -- esperado x Meta divergem (categoria ou cobrar/nao cobrar)
  unpriced          boolean NOT NULL DEFAULT false,
  sale_price_usd    numeric(14,6) NOT NULL DEFAULT 0, -- carteira: quanto foi debitado do tenant (preco de venda)
  created_at        timestamptz NOT NULL DEFAULT now(),
  actual_at         timestamptz
);
CREATE INDEX wa_message_costs_campaign_idx ON wa_message_costs (campaign_id) WHERE campaign_id IS NOT NULL;
CREATE INDEX wa_message_costs_allowance_idx ON wa_message_costs (account_id, created_at) WHERE cost_class = 'free_service';

-- Carteira de creditos por tenant (modo revenda; desligado por padrao). Saldo em USD.
CREATE TABLE wa_wallets (
  tenant_id        uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  enabled          boolean NOT NULL DEFAULT false,
  balance_usd      numeric(16,6) NOT NULL DEFAULT 0 CHECK (balance_usd >= 0),
  -- { multiplier: 1.2, fixed?: { marketing: { "*": 0.05, "BR": 0.04 }, utility: {...} } }  (USD por mensagem; pode ser < custo Meta)
  pricing          jsonb NOT NULL DEFAULT '{"multiplier": 1}',
  low_balance_usd  numeric(16,6) NOT NULL DEFAULT 5,
  low_alerted_at   timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
-- Extrato imutavel (so INSERT/SELECT).
CREATE TABLE wa_wallet_ledger (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('topup','debit','refund','adjust')),
  amount_usd       numeric(16,6) NOT NULL,           -- com sinal: recarga/estorno > 0, debito < 0
  balance_after_usd numeric(16,6) NOT NULL,
  message_id       uuid,
  campaign_id      uuid,
  category         text,
  country          text,
  cost_class       text,
  meta_cost_usd    numeric(14,6),
  note             text,
  by_user          uuid,
  by_name          text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wa_wallet_ledger_idx ON wa_wallet_ledger (tenant_id, created_at DESC);
-- Um debito e um estorno por mensagem (idempotencia).
CREATE UNIQUE INDEX wa_wallet_ledger_msg_uq ON wa_wallet_ledger (message_id, kind) WHERE message_id IS NOT NULL AND kind IN ('debit','refund');

-- Opcoes de disparo inteligente por campanha.
ALTER TABLE campaigns ADD COLUMN smart jsonb NOT NULL DEFAULT '{}';

-- Modo "somente janelas gratis": mensagem que nao pode sair de graca espera a janela do jogador (fila por jogador, com validade).
ALTER TABLE outbound_messages DROP CONSTRAINT IF EXISTS outbound_messages_status_check;
ALTER TABLE outbound_messages ADD CONSTRAINT outbound_messages_status_check
  CHECK (status IN ('na_fila','despachada','suprimida','bloqueada','expirada','enviada','entregue','lida','falhou','cancelada','aguardando_janela'));
CREATE TABLE wa_window_queue (
  message_id   uuid PRIMARY KEY REFERENCES outbound_messages(id) ON DELETE CASCADE,
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id     uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id    uuid NOT NULL,
  phone_hash   text NOT NULL,
  campaign_id  uuid,
  priority     int NOT NULL,
  status       text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','liberada','vencida','cancelada')),
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz
);
CREATE INDEX wa_window_queue_player_idx ON wa_window_queue (brand_id, player_id) WHERE status = 'pendente';
CREATE INDEX wa_window_queue_phone_idx ON wa_window_queue (brand_id, phone_hash) WHERE status = 'pendente';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_message_costs','wa_wallets','wa_wallet_ledger','wa_window_queue'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON wa_message_costs, wa_wallets, wa_window_queue TO crm_app;
GRANT SELECT, INSERT ON wa_wallet_ledger TO crm_app;
