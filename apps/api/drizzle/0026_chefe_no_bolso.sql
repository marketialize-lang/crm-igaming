-- CHEFE NO BOLSO: o dono opera pelo celular (Telegram do proprio dono e WhatsApp pela BM dele): 日报, alertas, fila de dinheiro com
-- codigo de confirmacao, perguntas aos dados e resposta em audio (TTS plugavel). Tudo configuravel; so usuarios vinculados.

CREATE TABLE pocket_channels (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel    text NOT NULL CHECK (channel IN ('telegram','whatsapp')),
  hook_id    text NOT NULL UNIQUE,                          -- parte secreta da URL do webhook
  enabled    boolean NOT NULL DEFAULT true,
  token_enc  text,                                          -- token do bot / token de acesso da BM (cifrado)
  secret_enc text,                                          -- telegram: secret_token do webhook; whatsapp: app secret (assinatura)
  config     jsonb NOT NULL DEFAULT '{}',                   -- telegram: {botUsername}; whatsapp: {phoneNumberId, verifyToken, templateName, templateLang, displayPhone}
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, channel)
);

CREATE TABLE pocket_settings (
  tenant_id  uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  tts        jsonb NOT NULL DEFAULT '{"provider":"none"}',  -- {provider: none|http, url, tokenEnc, format}
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pocket_links (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel       text NOT NULL CHECK (channel IN ('telegram','whatsapp')),
  chat_id       text NOT NULL,                              -- telegram: id do chat; whatsapp: numero E.164 sem +
  active        boolean NOT NULL DEFAULT true,
  locale        text CHECK (locale IN ('pt-BR','en','zh-CN')),
  report_enabled boolean NOT NULL DEFAULT true,
  report_hour   integer NOT NULL DEFAULT 9 CHECK (report_hour BETWEEN 0 AND 23),
  top_actions   boolean NOT NULL DEFAULT true,
  alerts        jsonb NOT NULL DEFAULT '["autopausa","liquidez","baleia","queda_depositos"]',
  voice         boolean NOT NULL DEFAULT false,
  drop_pct      integer NOT NULL DEFAULT 40 CHECK (drop_pct BETWEEN 10 AND 90),   -- queda de depositos (6h vs media dos 7 dias anteriores)
  pending_text  text,                                       -- WhatsApp fora da janela de 24h: o texto espera a proxima resposta
  last_inbound_at timestamptz,                              -- janela de 24h do WhatsApp
  last_alert_id bigint NOT NULL DEFAULT 0,                  -- cursor de money_alerts
  last_audit_id bigint NOT NULL DEFAULT 0,                  -- cursor de audit_log (auto-pausas)
  linked_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, channel, chat_id),
  UNIQUE (tenant_id, user_id, channel)
);

CREATE TABLE pocket_link_codes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel    text NOT NULL CHECK (channel IN ('telegram','whatsapp')),
  code_hash  text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);
CREATE INDEX pocket_link_codes_idx ON pocket_link_codes (tenant_id, channel, code_hash) WHERE used_at IS NULL;

-- codigo curto de uso unico para aprovar/recusar uma acao da fila de dinheiro
CREATE TABLE pocket_confirmations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  link_id    uuid NOT NULL REFERENCES pocket_links(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code       text NOT NULL,
  action_key text NOT NULL,
  summary    text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  decision   text CHECK (decision IN ('aprovada','recusada')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX pocket_confirmations_open_uq ON pocket_confirmations (tenant_id, link_id, code) WHERE used_at IS NULL;

-- idempotencia dos envios agendados (日报 do dia, alertas de queda)
CREATE TABLE pocket_sent (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  link_id   uuid NOT NULL REFERENCES pocket_links(id) ON DELETE CASCADE,
  dedup_key text NOT NULL,
  sent_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, link_id, dedup_key)
);

-- o webhook publico so conhece o hook_id: esta funcao devolve o tenant (unico acesso fora da RLS)
CREATE FUNCTION pocket_hook_tenant(p_hook text)
RETURNS TABLE (tenant_id uuid, channel text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.tenant_id, c.channel FROM pocket_channels c WHERE c.hook_id = p_hook AND c.enabled LIMIT 1;
$$;
REVOKE ALL ON FUNCTION pocket_hook_tenant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pocket_hook_tenant(text) TO crm_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pocket_settings','pocket_links','pocket_link_codes','pocket_confirmations','pocket_sent'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

-- Excecao documentada (como api_keys): pocket_channels fica com RLS ENABLE sem FORCE para a funcao SECURITY DEFINER achar o tenant pelo
-- hook_id do webhook; o papel crm_app continua sujeito a politica por tenant.
ALTER TABLE pocket_channels ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pocket_channels
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON pocket_channels, pocket_settings, pocket_links, pocket_link_codes, pocket_confirmations, pocket_sent TO crm_app;
