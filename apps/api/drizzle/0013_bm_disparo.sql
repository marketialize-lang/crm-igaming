-- 0013_bm_disparo — "BM de disparo": Business Manager / WhatsApp Business Account do PROPRIO dono.
-- BM (WABA + token de usuario do sistema criptografado), modelos da Meta por BM, campanha por BM com ritmo e estimativa de custo.

CREATE TABLE wa_business_accounts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id        uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name            text NOT NULL,
  waba_id         text NOT NULL CHECK (waba_id ~ '^\d{5,30}$'),
  access_token_enc text NOT NULL,                       -- token de usuario do sistema, criptografado (nunca volta na API)
  api_version     text NOT NULL DEFAULT 'v23.0',
  simulated       boolean NOT NULL DEFAULT false,       -- BM de demonstracao: nao fala com a Meta
  status          text NOT NULL DEFAULT 'connecting' CHECK (status IN ('connecting','connected','error')),
  last_error      text,
  last_synced_at  timestamptz,
  -- Tabela de preco do dono: { currency, rates: { marketing: { "*": 0.0625, "BR": 0.0625 }, utility: {...} } } (por mensagem)
  pricing         jsonb NOT NULL DEFAULT '{}',
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  removed_at      timestamptz
);
-- Cada WABA so pode estar ligada a UMA casa ativa (o webhook da Meta identifica a conta pela WABA).
CREATE UNIQUE INDEX wa_business_accounts_waba_uq ON wa_business_accounts (waba_id) WHERE removed_at IS NULL;
CREATE INDEX wa_business_accounts_brand_idx ON wa_business_accounts (brand_id) WHERE removed_at IS NULL;

ALTER TABLE wa_accounts
  ADD COLUMN bm_id uuid REFERENCES wa_business_accounts(id) ON DELETE SET NULL,
  ADD COLUMN bm_phone_id text;
CREATE UNIQUE INDEX wa_accounts_bm_phone_uq ON wa_accounts (bm_id, bm_phone_id) WHERE bm_id IS NOT NULL AND removed_at IS NULL;

-- Modelos da Meta por BM (a aprovacao e da WABA, vale para todos os numeros dela).
CREATE TABLE wa_bm_templates (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id         uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  bm_id            uuid NOT NULL REFERENCES wa_business_accounts(id) ON DELETE CASCADE,
  name             text NOT NULL,
  language         text NOT NULL,
  category         text NOT NULL,
  components       jsonb NOT NULL DEFAULT '[]',
  variables        text[] NOT NULL DEFAULT '{}',        -- variaveis do CRM na ordem de {{1}}, {{2}}...
  url_button_var   text,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','paused','disabled')),
  reason           text,                                -- motivo da recusa/pausa (Meta ou erro de envio)
  meta_template_id text,
  origin           text NOT NULL DEFAULT 'crm' CHECK (origin IN ('crm','meta')),
  submitted_by     uuid,
  submitted_at     timestamptz,
  status_at        timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bm_id, name, language)
);

-- Campanha por BM.
ALTER TABLE campaigns DROP CONSTRAINT IF EXISTS campaigns_status_check;
ALTER TABLE campaigns ADD CONSTRAINT campaigns_status_check CHECK (status IN ('rascunho','agendada','enviando','pausada','concluida','cancelada'));
ALTER TABLE campaigns
  ADD COLUMN bm_id            uuid REFERENCES wa_business_accounts(id) ON DELETE SET NULL,
  ADD COLUMN bm_account_ids   uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN bm_template_id   uuid REFERENCES wa_bm_templates(id) ON DELETE SET NULL,
  ADD COLUMN max_per_second   int,
  ADD COLUMN estimate         jsonb,
  ADD COLUMN estimated_at     timestamptz,
  ADD COLUMN pause_reason     text,
  ADD COLUMN paused_at        timestamptz,
  ADD COLUMN pace_until       timestamptz;             -- ritmo: proximo instante livre do teto de mensagens/segundo
CREATE INDEX campaigns_bm_active_idx ON campaigns (tenant_id, status) WHERE bm_id IS NOT NULL;

-- Mensagens de campanha por BM sao despachadas pelo ritmo da campanha (nunca pelo despachante geral).
ALTER TABLE outbound_messages
  ADD COLUMN paced          boolean NOT NULL DEFAULT false,
  ADD COLUMN bm_template_id uuid;
CREATE INDEX outbound_paced_idx ON outbound_messages (campaign_id, scheduled_for) WHERE paced AND status = 'na_fila';
CREATE INDEX outbound_account_sent_idx ON outbound_messages (account_id, dispatched_at) WHERE account_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_business_accounts','wa_bm_templates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON wa_business_accounts, wa_bm_templates TO crm_app;
GRANT DELETE ON wa_bm_templates TO crm_app;
