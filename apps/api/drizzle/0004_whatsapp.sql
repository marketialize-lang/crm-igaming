-- 0004_whatsapp — lado API do gateway de WhatsApp (contrato em apps/whatsapp-gateway/src/contract.ts / docs/CONTRATO-WHATSAPP.md).
-- Opt-out persistido aqui (Postgres = fonte da verdade; o Redis do gateway e so cache) — A1 / G-3.

-- Mensagem entregue ao gateway (fila wa-send) e ainda sem confirmacao de envio.
ALTER TABLE outbound_messages DROP CONSTRAINT IF EXISTS outbound_messages_status_check;
ALTER TABLE outbound_messages ADD CONSTRAINT outbound_messages_status_check
  CHECK (status IN ('na_fila','despachada','suprimida','enviada','entregue','lida','falhou','cancelada'));
ALTER TABLE outbound_messages
  ADD COLUMN category      text NOT NULL DEFAULT 'marketing' CHECK (category IN ('marketing','utility','service')),
  ADD COLUMN template_id   uuid,
  ADD COLUMN media         jsonb,
  ADD COLUMN sent_by       uuid,
  ADD COLUMN dispatched_at timestamptz;
CREATE INDEX outbound_external_idx ON outbound_messages (external_id);

-- ---------------------------------------------------------------- contas (numeros) de WhatsApp
CREATE TABLE wa_accounts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id        uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  provider        text NOT NULL CHECK (provider ~ '^(cloud|simulated|plugin:[a-z0-9-]{1,40})$'),
  label           text NOT NULL,
  phone_number    text NOT NULL,
  enabled         boolean NOT NULL DEFAULT true,
  daily_limit     int NOT NULL DEFAULT 250 CHECK (daily_limit BETWEEN 1 AND 100000),
  agent_ids       uuid[] NOT NULL DEFAULT '{}',
  cloud           jsonb,           -- { phoneNumberId, wabaId, accessTokenEnc, appSecretEnc?, apiVersion } (segredos criptografados)
  simulated       jsonb,
  risk_acceptance jsonb,           -- plugin QR: { acceptedByUserId, acceptedAt, termsVersion }
  status          text NOT NULL DEFAULT 'connecting',
  quality         text NOT NULL DEFAULT 'UNKNOWN',
  messaging_tier  text,
  health          jsonb NOT NULL DEFAULT '{}',
  last_error      text,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  removed_at      timestamptz
);
CREATE INDEX wa_accounts_brand_idx ON wa_accounts (brand_id) WHERE removed_at IS NULL;

-- ---------------------------------------------------------------- modelos de mensagem (3+ idiomas)
CREATE TABLE message_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name        text NOT NULL,
  category    text NOT NULL DEFAULT 'marketing' CHECK (category IN ('marketing','utility','service')),
  body        jsonb NOT NULL,        -- { "pt-BR": "...", "en": "...", "zh-CN": "..." }
  media       jsonb,                 -- { type: image|video|document, link }
  meta        jsonb NOT NULL DEFAULT '{}',  -- template aprovado na Meta por idioma: { "pt-BR": { name, language } }
  active      boolean NOT NULL DEFAULT true,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX message_templates_brand_idx ON message_templates (brand_id, active);

-- Templates aprovados na Meta (sincronizados pelo gateway)
CREATE TABLE wa_meta_templates (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES wa_accounts(id) ON DELETE CASCADE,
  name       text NOT NULL,
  language   text NOT NULL,
  status     text NOT NULL,
  category   text,
  components jsonb NOT NULL DEFAULT '[]',
  synced_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, name, language)
);

-- ---------------------------------------------------------------- conversas (mensagens recebidas)
CREATE TABLE inbound_messages (
  id                  bigserial PRIMARY KEY,
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id            uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id           uuid REFERENCES players(id) ON DELETE CASCADE,
  account_id          uuid,
  provider_message_id text NOT NULL,
  phone_hash          text NOT NULL,
  text_enc            text,          -- conteudo criptografado (dado pessoal)
  media_type          text,
  reply_to_message_id uuid,
  is_opt_out          boolean NOT NULL DEFAULT false,
  is_opt_in           boolean NOT NULL DEFAULT false,
  read_by             uuid,
  read_at             timestamptz,
  at                  timestamptz NOT NULL,
  UNIQUE (tenant_id, provider_message_id)
);
CREATE INDEX inbound_player_idx ON inbound_messages (player_id, at);
CREATE INDEX inbound_brand_unread_idx ON inbound_messages (brand_id, read_at, at);

-- ---------------------------------------------------------------- opt-out por pessoa (todas as casas do dono)
CREATE TABLE contact_opt_outs (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  phone_hash text NOT NULL,
  opted_out  boolean NOT NULL,
  keyword    text,
  source     text NOT NULL,          -- whatsapp | painel | casa | control
  account_id uuid,
  by_user    uuid,
  at         timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, phone_hash)
);

-- Deduplicacao dos eventos do gateway (eventId)
CREATE TABLE wa_event_log (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_id  text NOT NULL,
  type      text NOT NULL,
  at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, event_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_accounts','message_templates','wa_meta_templates','inbound_messages','contact_opt_outs','wa_event_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON wa_accounts, message_templates, wa_meta_templates, inbound_messages, contact_opt_outs TO crm_app;
GRANT DELETE ON wa_meta_templates TO crm_app;
GRANT SELECT, INSERT ON wa_event_log TO crm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO crm_app;
