-- 0010_fase3 — Fase 3 (docs/specs/fase3-influenciadores-pixel.md):
--  * influenciadores: cadastro, acordos versionados, links/codigos (encurtador), vinculo do jogador, casos de fraude,
--    periodos mensais fechados (snapshot IMUTAVEL com hash) e extratos com status;
--  * Pixel da Meta: meta_pixel_config + meta_capi_log (docs/CONTRATO-META-CAPI.md §5);
--  * pendencias: limite diario de eventos do teste gratis, texto das mensagens de saida criptografado.

-- ---------------------------------------------------------------- influenciadores
CREATE TABLE influencers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id     uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  ref_id       text NOT NULL CHECK (ref_id ~ '^[A-Za-z0-9_-]{2,64}$'),   -- sem "." (o formato INF-0001.sub separa o sub-ID)
  name         text NOT NULL,
  public_name  text,
  socials      jsonb NOT NULL DEFAULT '[]',     -- [{ network, handle }]
  country      text,
  language     text,
  contact_enc  text,                            -- contato opcional, criptografado
  parent_id    uuid REFERENCES influencers(id) ON DELETE SET NULL,
  status       text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','pausado','encerrado')),
  currency     text NOT NULL,                   -- moeda do acordo
  notes        text,
  starts_on    date,
  ends_on      date,
  person_key   text,                            -- vinculo opcional "mesma pessoa" entre casas do dono
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX influencers_ref_uq ON influencers (brand_id, lower(ref_id));
CREATE INDEX influencers_parent_idx ON influencers (parent_id);

-- Versoes do acordo (DealVersion do @crm/commission): nunca editadas, so novas versoes.
CREATE TABLE influencer_deals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id      uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  influencer_id uuid NOT NULL REFERENCES influencers(id) ON DELETE CASCADE,
  version       int NOT NULL,
  starts_on     date NOT NULL,
  currency      text NOT NULL,
  terms         jsonb NOT NULL,                 -- { fixo?, cpa?, revshare?, minimo?, overridePct? }
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (influencer_id, version)
);

-- Links rastreados por campanha/rede (sub-ID) + cupom opcional; o encurtador reaproveita tracked_links (/r/:code).
CREATE TABLE influencer_links (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id        uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  influencer_id   uuid NOT NULL REFERENCES influencers(id) ON DELETE CASCADE,
  sub_id          text NOT NULL CHECK (sub_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  base_url        text NOT NULL,
  destination     text NOT NULL,                -- base_url + ?ref=...&sub=...
  coupon          text CHECK (coupon IS NULL OR coupon ~ '^[A-Za-z0-9_-]{2,64}$'),
  tracked_link_id uuid REFERENCES tracked_links(id) ON DELETE SET NULL,
  active          boolean NOT NULL DEFAULT true,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (influencer_id, sub_id)
);
CREATE UNIQUE INDEX influencer_links_coupon_uq ON influencer_links (brand_id, lower(coupon)) WHERE coupon IS NOT NULL;

ALTER TABLE tracked_links ADD COLUMN influencer_link_id uuid;
ALTER TABLE link_clicks ADD COLUMN country text;   -- clique: so hash do IP + pais

-- Vinculo do jogador (primeiro vinculo vale). ip_enc: ultimo IP criptografado (client_ip_address da Conversions API).
ALTER TABLE players
  ADD COLUMN influencer_id        uuid REFERENCES influencers(id) ON DELETE SET NULL,
  ADD COLUMN influencer_linked_at timestamptz,
  ADD COLUMN ip_enc               text;
CREATE INDEX players_influencer_idx ON players (influencer_id) WHERE influencer_id IS NOT NULL;
CREATE INDEX players_unlinked_ref_idx ON players (brand_id, lower(ref_id)) WHERE influencer_id IS NULL AND ref_id IS NOT NULL;

-- Fixo por entrega (acordo "fixo" com periodicidade "entrega").
CREATE TABLE influencer_deliveries (
  id            bigserial PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id      uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  influencer_id uuid NOT NULL REFERENCES influencers(id) ON DELETE CASCADE,
  day           date NOT NULL,
  amount        numeric(20,8),                  -- null = valor do acordo vigente
  ref           text,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX influencer_deliveries_inf_idx ON influencer_deliveries (influencer_id, day);

-- Sinais de fraude por jogador ligado (secao 5.3). Sinal != culpa: o gestor confirma ou descarta (auditado).
CREATE TABLE influencer_fraud_cases (
  player_id     uuid PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id      uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  influencer_id uuid REFERENCES influencers(id) ON DELETE SET NULL,
  signals       text[] NOT NULL DEFAULT '{}',
  opened_at     timestamptz NOT NULL,           -- 1a deteccao (relogio do CRM): o snapshot so ve casos abertos ate o fechamento
  decision      text CHECK (decision IN ('confirmar','descartar')),
  decided_at    timestamptz,
  decided_by    uuid,
  decision_note text,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX influencer_fraud_cases_brand_idx ON influencer_fraud_cases (brand_id, decision);

-- Periodos FECHADOS por casa (aberto = sem linha).
CREATE TABLE commission_periods (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  period     text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  closed_at  timestamptz NOT NULL,
  closed_by  uuid,
  auto       boolean NOT NULL DEFAULT false,
  PRIMARY KEY (brand_id, period)
);

-- Extrato de um periodo fechado: snapshot do motor + hash (imutaveis); so status/pagamento/historico mudam.
CREATE TABLE commission_statements (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id      uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  influencer_id uuid NOT NULL REFERENCES influencers(id) ON DELETE CASCADE,
  period        text NOT NULL,
  number        text NOT NULL,
  currency      text NOT NULL,
  total         numeric(20,2) NOT NULL,
  snapshot      jsonb NOT NULL,
  next_state    jsonb NOT NULL,
  hash          text NOT NULL,
  closed_at     timestamptz NOT NULL,
  status        text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente','aprovado','pago','contestado')),
  history       jsonb NOT NULL DEFAULT '[]',
  payment       jsonb,
  approved_at   timestamptz,
  approved_by   uuid,
  paid_at       timestamptz,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (influencer_id, period)
);
CREATE INDEX commission_statements_brand_idx ON commission_statements (brand_id, period, status);

CREATE FUNCTION commission_statement_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.hash IS DISTINCT FROM OLD.hash
     OR NEW.next_state IS DISTINCT FROM OLD.next_state OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.period IS DISTINCT FROM OLD.period OR NEW.influencer_id IS DISTINCT FROM OLD.influencer_id
     OR NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.currency IS DISTINCT FROM OLD.currency THEN
    RAISE EXCEPTION 'extrato de periodo fechado e imutavel (snapshot/hash)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commission_statements_immutable BEFORE UPDATE ON commission_statements
  FOR EACH ROW EXECUTE FUNCTION commission_statement_immutable();

CREATE FUNCTION commission_period_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'periodo fechado e imutavel';
END $$;
CREATE TRIGGER commission_periods_immutable BEFORE UPDATE ON commission_periods
  FOR EACH ROW EXECUTE FUNCTION commission_period_immutable();

-- ---------------------------------------------------------------- Pixel da Meta (CONTRATO-META-CAPI §5)
CREATE TABLE meta_pixel_config (
  brand_id            uuid PRIMARY KEY REFERENCES brands(id) ON DELETE CASCADE,
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  enabled             boolean NOT NULL DEFAULT false,
  provider            text NOT NULL DEFAULT 'graph' CHECK (provider IN ('graph','simulated')),
  pixel_id            text NOT NULL CHECK (pixel_id ~ '^\d{5,20}$'),
  access_token_enc    text,
  api_version         text,
  test_event_code     text,
  modo_teste          boolean NOT NULL DEFAULT false,
  exigir_consentimento_ads boolean NOT NULL DEFAULT false,
  base_legal_aceite   jsonb,
  frescor_minutos     integer NOT NULL DEFAULT 120 CHECK (frescor_minutos BETWEEN 1 AND 10080),
  website_url         text,
  event_map           jsonb NOT NULL DEFAULT '{"cadastro":"CompleteRegistration","deposito":"Purchase","ftd":"FTD","segundoDeposito":"SegundoDeposito"}',
  updated_by          uuid REFERENCES users(id),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE meta_capi_log (
  id              bigserial PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id        uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id       uuid,
  source_event_id text NOT NULL,
  source          text NOT NULL,
  event_name      text NOT NULL DEFAULT '-',
  status          text NOT NULL CHECK (status IN ('enviado','erro','suprimido','retentando')),
  motivo          text,
  error_code      text,
  attempts        integer NOT NULL DEFAULT 1,
  teste           boolean NOT NULL DEFAULT false,
  events_received integer,
  fbtrace_id      text,
  meta_messages   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, source_event_id, event_name)
);
CREATE INDEX meta_capi_log_brand_time ON meta_capi_log (brand_id, updated_at DESC);
CREATE INDEX meta_capi_log_status ON meta_capi_log (brand_id, status, updated_at DESC);

-- ---------------------------------------------------------------- pendencias
-- Teste gratis: eventos aceitos por tenant e dia (UTC), para o limite de 200 mil/dia.
CREATE TABLE tenant_event_usage (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day       date NOT NULL,
  events    int NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, day)
);

-- Texto das mensagens de saida criptografado (o claro e apagado pela migracao de dados 0010b).
ALTER TABLE outbound_messages ALTER COLUMN body DROP NOT NULL;
ALTER TABLE outbound_messages ADD COLUMN body_enc text, ADD COLUMN variables_enc text;

-- Fatos de comissao por jogador (le os eventos brutos processados do jogador).
CREATE INDEX events_raw_player_type_idx ON events_raw (brand_id, player_ext_id, type) WHERE status = 'processed';

-- ---------------------------------------------------------------- RLS e permissoes
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['influencers','influencer_deals','influencer_links','influencer_deliveries','influencer_fraud_cases',
                           'commission_periods','commission_statements','meta_pixel_config','meta_capi_log','tenant_event_usage'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON influencers, influencer_links, influencer_fraud_cases, commission_statements,
  meta_pixel_config, meta_capi_log, tenant_event_usage TO crm_app;
-- Versoes de acordo, entregas e periodos fechados: so INSERT/SELECT (historico).
GRANT SELECT, INSERT ON influencer_deals, influencer_deliveries, commission_periods TO crm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO crm_app;
