-- 0019_ia_sms_suporte — Agente de IA (chave propria do dono, BYOK), canal SMS (provedor do dono) e suporte do vendedor.

-- ============================================================ IA
-- Configuracao por dono (tenant). A chave do provedor fica CRIPTOGRAFADA (api_key_enc); key_last4 so para exibir.
CREATE TABLE ai_settings (
  tenant_id       uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  enabled         boolean NOT NULL DEFAULT true,
  provider        text NOT NULL DEFAULT 'anthropic' CHECK (provider IN ('anthropic','openai','openai_compat')),
  model           text NOT NULL DEFAULT '',
  base_url        text,
  api_key_enc     text,
  key_last4       text,
  monthly_cap_usd numeric(12,2) NOT NULL DEFAULT 20 CHECK (monthly_cap_usd >= 0),
  autonomy        text NOT NULL DEFAULT 'aprovar' CHECK (autonomy IN ('sugerir','aprovar','piloto')),
  pilot_daily_cap int NOT NULL DEFAULT 20 CHECK (pilot_daily_cap BETWEEN 0 AND 1000),
  price_in_per_mtok  numeric(12,4),
  price_out_per_mtok numeric(12,4),
  updated_by      uuid,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Uso por chamada (tokens e custo estimado). Nunca guarda o texto enviado ou recebido.
CREATE TABLE ai_usage (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id       uuid,
  fn            text NOT NULL,
  provider      text NOT NULL,
  model         text NOT NULL,
  input_tokens  int NOT NULL DEFAULT 0,
  output_tokens int NOT NULL DEFAULT 0,
  cost_usd      numeric(14,6) NOT NULL DEFAULT 0,
  ok            boolean NOT NULL DEFAULT true,
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_usage_month_idx ON ai_usage (tenant_id, created_at);

-- Acoes propostas pela IA que enviam mensagem a jogador. Sem aprovacao humana nada sai (so no nivel piloto, dentro do teto diario).
CREATE TABLE ai_actions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid REFERENCES brands(id) ON DELETE CASCADE,
  player_id   uuid REFERENCES players(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('send_message')),
  status      text NOT NULL DEFAULT 'sugerida' CHECK (status IN ('sugerida','aprovada','executada','rejeitada','bloqueada','falhou')),
  title       text,
  payload_enc text NOT NULL,           -- { channel, text } criptografado
  result      jsonb,
  automatic   boolean NOT NULL DEFAULT false,
  created_by  uuid,
  decided_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_at  timestamptz
);
CREATE INDEX ai_actions_idx ON ai_actions (tenant_id, created_at);

-- ============================================================ SMS
-- brand_channels.sms: { enabled, provider: 'twilio'|'vonage'|'http', senderId, ...config, secretEnc, webhookSecretEnc, quiet... }
ALTER TABLE brand_channels ADD COLUMN sms jsonb NOT NULL DEFAULT '{}';

-- Tabela de custo por pais (editavel). country '*' = padrao da casa.
CREATE TABLE sms_country_costs (
  tenant_id         uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id          uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  country           text NOT NULL,
  currency          text NOT NULL DEFAULT 'USD',
  price_per_segment numeric(14,6) NOT NULL CHECK (price_per_segment >= 0),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_id, country)
);

-- Lista de opt-out por numero (quem respondeu PARAR/STOP, mesmo sem cadastro no CRM, e entradas manuais).
CREATE TABLE sms_blocklist (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  phone_hash text NOT NULL,
  source     text NOT NULL DEFAULT 'manual',
  at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_id, phone_hash)
);

ALTER TABLE channel_messages DROP CONSTRAINT channel_messages_channel_check;
ALTER TABLE channel_messages ADD CONSTRAINT channel_messages_channel_check CHECK (channel IN ('email','webpush','popup','sms'));
ALTER TABLE channel_messages ADD COLUMN segments int, ADD COLUMN encoding text, ADD COLUMN currency text;
ALTER TABLE channel_opt_outs DROP CONSTRAINT channel_opt_outs_channel_check;
ALTER TABLE channel_opt_outs ADD CONSTRAINT channel_opt_outs_channel_check CHECK (channel IN ('email','webpush','popup','sms'));
CREATE INDEX channel_messages_ext_idx ON channel_messages (external_id) WHERE external_id IS NOT NULL;

-- ============================================================ Suporte do vendedor (uma linha por instalacao; sem RLS)
CREATE TABLE instance_support (
  id         int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  whatsapp   text,
  telegram   text,
  email      text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_settings','ai_usage','ai_actions','sms_country_costs','sms_blocklist'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_settings, ai_actions, sms_country_costs, sms_blocklist TO crm_app;
GRANT SELECT, INSERT ON ai_usage TO crm_app;
GRANT SELECT, INSERT, UPDATE ON instance_support TO crm_app;

-- Webhook de recibos do SMS (rota publica assinada): a rota so conhece o id da casa. Tabela de acesso (RLS sem FORCE, como api_keys)
-- para a funcao SECURITY DEFINER achar o dono; so existe para casas que geraram segredo de webhook.
CREATE TABLE sms_webhook_routes (
  brand_id  uuid PRIMARY KEY REFERENCES brands(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE
);
ALTER TABLE sms_webhook_routes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sms_webhook_routes
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON sms_webhook_routes TO crm_app;

CREATE FUNCTION sms_webhook_brand(p_brand uuid)
RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.tenant_id FROM sms_webhook_routes r WHERE r.brand_id = p_brand LIMIT 1;
$$;
REVOKE ALL ON FUNCTION sms_webhook_brand(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sms_webhook_brand(uuid) TO crm_app;
