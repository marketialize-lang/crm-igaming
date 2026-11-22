-- 0009_whatsapp_api — lado API do CONTRATO-WHATSAPP: conversas, status sem regressao, saude diaria, pedidos de opt-in,
-- consentimentos registrados. Opt-out continua em contact_opt_outs (Postgres = fonte da verdade, G-3).

-- Conversas (caixa de entrada): uma por casa + pessoa (hash do celular).
CREATE TABLE wa_conversations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id        uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id       uuid REFERENCES players(id) ON DELETE SET NULL,
  phone_hash      text NOT NULL,
  account_id      uuid REFERENCES wa_accounts(id) ON DELETE SET NULL,
  assignee_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  status          text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','fechada')),
  unread_count    int NOT NULL DEFAULT 0,
  opt_out_flag    boolean NOT NULL DEFAULT false,   -- "pediu para sair": etiqueta para o atendente conferir (G-9)
  last_inbound_at  timestamptz,
  last_outbound_at timestamptz,
  last_message_at  timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, phone_hash)
);
CREATE INDEX wa_conversations_inbox_idx ON wa_conversations (tenant_id, brand_id, status, last_message_at DESC);

ALTER TABLE inbound_messages ADD COLUMN conversation_id uuid REFERENCES wa_conversations(id) ON DELETE CASCADE;
CREATE INDEX inbound_conversation_idx ON inbound_messages (conversation_id, at);

-- Mensagens de saida: status do gateway (sem regressao), motivo de bloqueio, conversa, resposta do jogador.
ALTER TABLE outbound_messages DROP CONSTRAINT IF EXISTS outbound_messages_status_check;
ALTER TABLE outbound_messages ADD CONSTRAINT outbound_messages_status_check
  CHECK (status IN ('na_fila','despachada','suprimida','bloqueada','expirada','enviada','entregue','lida','falhou','cancelada'));
ALTER TABLE outbound_messages
  ADD COLUMN conversation_id uuid,
  ADD COLUMN status_rank     int NOT NULL DEFAULT 0,
  ADD COLUMN block_reason    text,
  ADD COLUMN error_code      text,
  ADD COLUMN expires_at      timestamptz,
  ADD COLUMN replied_at      timestamptz,
  ADD COLUMN campaign_id     uuid,
  ADD COLUMN status_at       timestamptz;
CREATE INDEX outbound_conversation_idx ON outbound_messages (conversation_id, created_at);
CREATE INDEX outbound_campaign_idx ON outbound_messages (campaign_id);

-- Retrato diario por numero (evento account.health a cada 60 s; guarda o ultimo do dia).
CREATE TABLE wa_account_health_daily (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES wa_accounts(id) ON DELETE CASCADE,
  date       date NOT NULL,
  sent       int NOT NULL DEFAULT 0,
  delivered  int NOT NULL DEFAULT 0,
  read       int NOT NULL DEFAULT 0,
  failed     int NOT NULL DEFAULT 0,
  replies    int NOT NULL DEFAULT 0,
  quality    text,
  status     text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, date)
);

-- Pedido de voltar ("VOLTAR/START"): so registra; nunca reativa sozinho.
CREATE TABLE wa_opt_in_requests (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  phone_hash text NOT NULL,
  account_id uuid,
  keyword    text,
  at         timestamptz NOT NULL,
  handled_at timestamptz,
  handled_by uuid
);
CREATE INDEX wa_opt_in_requests_open_idx ON wa_opt_in_requests (brand_id, handled_at);

-- Consentimento registrado (base para contact.optin).
CREATE TABLE contact_consents (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone_hash text NOT NULL,
  player_id  uuid REFERENCES players(id) ON DELETE SET NULL,
  channel    text NOT NULL DEFAULT 'whatsapp',
  source     text NOT NULL,           -- painel | casa | whatsapp
  evidence   text NOT NULL,           -- texto/descricao do consentimento (ex.: "respondeu VOLTAR e confirmou por telefone")
  by_user    uuid,
  at         timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_conversations','wa_account_health_daily','wa_opt_in_requests','contact_consents'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON wa_conversations, wa_account_health_daily, wa_opt_in_requests TO crm_app;
GRANT SELECT, INSERT ON contact_consents TO crm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO crm_app;
