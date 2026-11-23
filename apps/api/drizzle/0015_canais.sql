-- 0015_canais — canais gratuitos alem do WhatsApp: e-mail, notificacao web (Web Push) e pop-up no site.

-- Configuracao dos canais por casa. SMTP proprio (senha criptografada) ou o SMTP global da instancia.
CREATE TABLE brand_channels (
  brand_id   uuid PRIMARY KEY REFERENCES brands(id) ON DELETE CASCADE,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email      jsonb NOT NULL DEFAULT '{}',   -- { enabled, mode: 'instance'|'brand', host, port, secure, user, passEnc, fromName, fromEmail, replyTo }
  push       jsonb NOT NULL DEFAULT '{}',   -- { enabled, ttlSeconds, iconUrl }
  popup      jsonb NOT NULL DEFAULT '{}',   -- { enabled, ttlHours }
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Chaves VAPID da instancia (uma por instalacao; a privada criptografada). Variaveis VAPID_* tem prioridade.
CREATE TABLE instance_vapid (
  id              int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  public_key      text NOT NULL,
  private_key_enc text NOT NULL,
  subject         text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Modelos de e-mail: { "pt-BR": { subject, html?, text? }, "en": {...}, "zh-CN": {...} } com variaveis {nome} {bonus} ...
CREATE TABLE email_templates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name       text NOT NULL,
  content    jsonb NOT NULL,
  active     boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, name)
);

-- Inscricoes de Web Push (uma por navegador do jogador). Endpoint e chaves criptografados; o hash do endpoint evita duplicatas.
CREATE TABLE push_subscriptions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id        uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id       uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  endpoint_hash   text NOT NULL,
  endpoint_enc    text NOT NULL,
  keys_enc        text NOT NULL,
  user_agent      text,
  language        text,
  failure_count   int NOT NULL DEFAULT 0,
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_success_at timestamptz,
  UNIQUE (brand_id, endpoint_hash)
);
CREATE INDEX push_subscriptions_player_idx ON push_subscriptions (player_id);

-- Quando o jogador foi visto no site (token assinado): o pop-up so e candidato a quem esta navegando.
CREATE TABLE player_site_presence (
  player_id    uuid PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id     uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL
);

-- Opt-out por canal (autoritativo: uma nova atualizacao de cadastro da casa nao reativa).
CREATE TABLE channel_opt_outs (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id  uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  channel   text NOT NULL CHECK (channel IN ('email','webpush','popup')),
  at        timestamptz NOT NULL DEFAULT now(),
  source    text NOT NULL DEFAULT 'link',
  PRIMARY KEY (player_id, channel)
);

-- Mensagens dos canais gratuitos. Status: na_fila -> enviada (aceita pelo SMTP/push service/entregue ao site) -> entregue
-- (push/pop-up: exibido; e-mail: aceito pelo servidor de destino) ; opened_at = aberto (e-mail) ou exibido (push/pop-up).
CREATE TABLE channel_messages (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id           uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id          uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  channel            text NOT NULL CHECK (channel IN ('email','webpush','popup')),
  locale             text,
  status             text NOT NULL CHECK (status IN ('na_fila','suprimida','enviada','entregue','falhou','expirada','cancelada')),
  suppression_reason text,
  failed_reason      text,
  source_type        text NOT NULL CHECK (source_type IN ('journey','campaign','manual','system')),
  source_id          uuid,
  run_id             uuid,
  campaign_id        uuid,
  bonus_id           uuid,
  category           text NOT NULL DEFAULT 'marketing' CHECK (category IN ('marketing','utility')),
  is_offer           boolean NOT NULL DEFAULT false,
  email_template_id  uuid,
  title_enc          text,                  -- assunto (e-mail) ou titulo (push/pop-up)
  body_enc           text,
  variables_enc      text,
  plan               jsonb,                 -- canais restantes para tentar se este falhar (so Web Push sem inscricao valida)
  scheduled_for      timestamptz NOT NULL,
  expires_at         timestamptz,
  created_at         timestamptz NOT NULL,
  dispatched_at      timestamptz,
  sent_at            timestamptz,
  delivered_at       timestamptz,
  opened_at          timestamptz,
  clicked_at         timestamptz,
  external_id        text,
  cost               numeric(14,6) NOT NULL DEFAULT 0
);
CREATE INDEX channel_messages_due_idx ON channel_messages (tenant_id, status, scheduled_for) WHERE status = 'na_fila';
CREATE INDEX channel_messages_player_idx ON channel_messages (player_id, created_at);
CREATE INDEX channel_messages_campaign_idx ON channel_messages (campaign_id) WHERE campaign_id IS NOT NULL;
CREATE INDEX channel_messages_source_idx ON channel_messages (source_type, source_id);
CREATE INDEX channel_messages_popup_idx ON channel_messages (player_id, scheduled_for) WHERE channel = 'popup' AND status = 'na_fila';

-- Link rastreado de uma mensagem de canal gratuito: o clique em /r/:code marca clicked_at.
ALTER TABLE tracked_links ADD COLUMN channel_message_id uuid;
CREATE INDEX tracked_links_channel_msg_idx ON tracked_links (channel_message_id) WHERE channel_message_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['brand_channels','email_templates','push_subscriptions','player_site_presence','channel_opt_outs','channel_messages'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON brand_channels, email_templates, push_subscriptions, player_site_presence, channel_opt_outs, channel_messages TO crm_app;
-- Chaves VAPID: instancia inteira (sem RLS); a aplicacao so cria e le.
GRANT SELECT, INSERT ON instance_vapid TO crm_app;
