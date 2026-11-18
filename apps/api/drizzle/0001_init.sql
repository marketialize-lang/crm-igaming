-- 0001_init — esquema inicial da Fase 1
-- Roda como o DONO das tabelas (crm_owner). A API roda como crm_app, sujeita a RLS.
-- Regra: toda tabela de negocio tem tenant_id; RLS ENABLE + FORCE com politica por app.tenant_id.
-- Excecao documentada: tenants, users, sessions e api_keys ficam com RLS ENABLE (sem FORCE)
-- para que as funcoes SECURITY DEFINER de login/sessao/ingestao (que rodam como dono) consigam
-- localizar o registro ANTES de saber o tenant. crm_app continua sujeito a RLS nessas tabelas.

GRANT USAGE ON SCHEMA public TO crm_app;

CREATE TABLE tenants (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  base_currency text NOT NULL DEFAULT 'USD',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name          text NOT NULL,
  email         text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('owner','admin','manager','agent','influencer_manager','viewer')),
  brand_ids     uuid[],              -- NULL = todas as casas do tenant
  locale        text NOT NULL DEFAULT 'pt-BR',
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));

CREATE TABLE sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  ip          text,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE brands (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL,
  slug       text NOT NULL,
  settings   jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, slug)
);

CREATE TABLE api_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id     uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name         text NOT NULL,
  public_key   text NOT NULL UNIQUE,
  secret_enc   text NOT NULL,       -- AES-256-GCM (o HMAC precisa do segredo em claro no servidor)
  secret_hash  text NOT NULL,       -- sha256 do segredo, para auditoria/conferencia
  allowed_ips  text[] NOT NULL DEFAULT '{}',
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

CREATE TABLE field_mappings (
  brand_id   uuid PRIMARY KEY REFERENCES brands(id) ON DELETE CASCADE,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rules      jsonb NOT NULL DEFAULT '[]',
  version    int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Eventos brutos: fonte da verdade. (Particionamento mensal fica para a Fase 5; ver README.)
CREATE TABLE events_raw (
  id            bigserial PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id      uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  event_id      text,
  type          text,
  player_ext_id text,
  occurred_at   timestamptz,
  received_at   timestamptz NOT NULL DEFAULT now(),
  payload       jsonb NOT NULL,
  status        text NOT NULL CHECK (status IN ('pending','processed','rejected','failed')),
  error         text,
  historical    boolean NOT NULL DEFAULT false,  -- > 90 dias: sem regua/Pixel
  fresh         boolean NOT NULL DEFAULT true,   -- <= 2h de atraso: pode disparar automacao
  processed_at  timestamptz
);
CREATE UNIQUE INDEX events_raw_dedup_uq ON events_raw (brand_id, event_id) WHERE status <> 'rejected';
CREATE INDEX events_raw_brand_idx ON events_raw (brand_id, id DESC);
CREATE INDEX events_raw_status_idx ON events_raw (brand_id, status, id DESC);

CREATE TABLE players (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id               uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  external_id            text NOT NULL,
  name                   text,
  phone_enc              text,
  phone_hash             text,
  phone_last4            text,
  phone_cc               text,
  email_enc              text,
  country                text,
  language               text,
  currency               text,
  ref_id                 text,
  coupon                 text,
  utm                    jsonb NOT NULL DEFAULT '{}',
  ad                     jsonb NOT NULL DEFAULT '{}',
  ip                     text,
  user_agent             text,
  device_id              text,
  document_hash          text,
  birth_year             int,
  marketing_consent      jsonb NOT NULL DEFAULT '{}',
  registered_at          timestamptz,
  incomplete             boolean NOT NULL DEFAULT false,
  self_excluded          boolean NOT NULL DEFAULT false,
  self_excluded_until    timestamptz,
  kyc_status             text,
  open_tickets           int NOT NULL DEFAULT 0,
  chargebacks            int NOT NULL DEFAULT 0,
  last_login_at          timestamptz,
  tags                   text[] NOT NULL DEFAULT '{}',
  assignee_id            uuid REFERENCES users(id) ON DELETE SET NULL,
  -- numeros calculados (recalculados a partir de transactions a cada evento)
  deposit_count          int NOT NULL DEFAULT 0,
  total_deposited        numeric(20,8) NOT NULL DEFAULT 0,  -- moeda da casa
  total_deposited_base   numeric(20,8) NOT NULL DEFAULT 0,  -- moeda base do dono
  total_withdrawn        numeric(20,8) NOT NULL DEFAULT 0,
  first_deposit_at       timestamptz,
  second_deposit_at      timestamptz,
  last_deposit_at        timestamptz,
  deposits_7d            int NOT NULL DEFAULT 0,
  deposits_30d           int NOT NULL DEFAULT 0,
  avg_interval_days      numeric(12,4),
  pending_deposits       int NOT NULL DEFAULT 0,
  temperature            text NOT NULL DEFAULT 'novo',
  temperature_since      timestamptz NOT NULL DEFAULT now(),
  locked                 boolean NOT NULL DEFAULT false,
  next_eval_at           timestamptz,
  risk_score             int NOT NULL DEFAULT 0,
  revenue_at_risk_base   numeric(20,8) NOT NULL DEFAULT 0,
  value_tier             text,
  source_type            text NOT NULL DEFAULT 'unknown',
  source_label           text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, external_id)
);
CREATE INDEX players_board_idx ON players (tenant_id, brand_id, temperature, temperature_since DESC);
CREATE INDEX players_next_eval_idx ON players (next_eval_at) WHERE next_eval_at IS NOT NULL;
CREATE INDEX players_phone_hash_idx ON players (tenant_id, phone_hash);
CREATE INDEX players_ref_idx ON players (brand_id, ref_id);

CREATE TABLE transactions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id       uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id      uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('deposit','withdrawal','chargeback')),
  transaction_id text NOT NULL,
  status         text NOT NULL,     -- deposit: iniciado|falhou|confirmado ; withdrawal: solicitado|pago|recusado ; chargeback: registrado
  state_rank     int NOT NULL,
  last_event_id  text,
  amount         numeric(20,8),
  currency       text,
  amount_base    numeric(20,8),
  method         text,
  gateway        text,
  reason         text,
  occurred_at    timestamptz NOT NULL, -- quando aconteceu o estado atual
  first_seen_at  timestamptz NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, kind, transaction_id)
);
CREATE INDEX transactions_player_idx ON transactions (player_id, kind, status, occurred_at);
CREATE INDEX transactions_brand_time_idx ON transactions (tenant_id, brand_id, kind, status, occurred_at);

CREATE TABLE bonus_grants (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id       uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id      uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  bonus_grant_id text NOT NULL,
  bonus_id       text,
  bonus_type     text,
  amount         numeric(20,8),
  currency       text,
  amount_base    numeric(20,8),
  status         text NOT NULL CHECK (status IN ('concedido','cumprido','cancelado')),
  converted_amount numeric(20,8),
  reason         text,
  granted_at     timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, bonus_grant_id)
);

CREATE TABLE bet_daily (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id   uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  date        date NOT NULL,
  bets_count  int NOT NULL DEFAULT 0,
  stake       numeric(20,8) NOT NULL DEFAULT 0,
  payout      numeric(20,8) NOT NULL DEFAULT 0,
  currency    text NOT NULL,
  bonus_stake numeric(20,8),
  valid_stake numeric(20,8),
  by_category jsonb NOT NULL DEFAULT '[]',
  source      text NOT NULL DEFAULT 'resumo',  -- resumo | apostas
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_id, player_id, date)
);

CREATE TABLE temperature_history (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id  uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  from_temp  text,
  to_temp    text NOT NULL,
  manual     boolean NOT NULL DEFAULT false,
  user_id    uuid,
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX temperature_history_player_idx ON temperature_history (player_id, at);
CREATE INDEX temperature_history_brand_at_idx ON temperature_history (tenant_id, brand_id, at);

CREATE TABLE player_notes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id  uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  author_id  uuid,
  author_name text,
  text       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX player_notes_player_idx ON player_notes (player_id, created_at);

-- Cambio: 1 unidade de `currency` = `rate_to_base` unidades da moeda base do tenant.
CREATE TABLE fx_rates (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  currency     text NOT NULL,
  date         date NOT NULL,
  rate_to_base numeric(24,12) NOT NULL,
  PRIMARY KEY (tenant_id, currency, date)
);

-- Auditoria: crm_app so pode INSERT e SELECT (imutavel para a aplicacao).
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     uuid,
  user_name   text,
  action      text NOT NULL,
  target_type text,
  target_id   text,
  details     jsonb NOT NULL DEFAULT '{}',
  ip          text,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_tenant_idx ON audit_log (tenant_id, at DESC);

-- ---------------------------------------------------------------- RLS
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['brands','field_mappings','events_raw','players','transactions','bonus_grants',
                           'bet_daily','temperature_history','player_notes','fx_rates','audit_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
  -- Tabelas de acesso: RLS para crm_app, sem FORCE (as funcoes SECURITY DEFINER abaixo as leem como dono).
  FOREACH t IN ARRAY ARRAY['users','sessions','api_keys'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON tenants
  USING (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- ---------------------------------------------------------------- funcoes de acesso (SECURITY DEFINER)
-- Expoem somente o minimo necessario para login, sessao, ingestao e agendador.

CREATE FUNCTION auth_user_by_email(p_email text)
RETURNS TABLE (id uuid, tenant_id uuid, password_hash text, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id, u.tenant_id, u.password_hash, u.active FROM users u WHERE lower(u.email) = lower(p_email) LIMIT 1;
$$;

CREATE FUNCTION auth_session(p_token_hash text)
RETURNS TABLE (session_id uuid, user_id uuid, tenant_id uuid, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id, s.user_id, s.tenant_id, s.expires_at FROM sessions s
  JOIN users u ON u.id = s.user_id AND u.active
  WHERE s.token_hash = p_token_hash AND s.expires_at > now() LIMIT 1;
$$;

CREATE FUNCTION ingest_api_key(p_public_key text)
RETURNS TABLE (id uuid, tenant_id uuid, brand_id uuid, secret_enc text, allowed_ips text[], revoked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT k.id, k.tenant_id, k.brand_id, k.secret_enc, k.allowed_ips, k.revoked_at FROM api_keys k
  WHERE k.public_key = p_public_key LIMIT 1;
$$;

CREATE FUNCTION scheduler_tenant_ids()
RETURNS TABLE (id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.id FROM tenants t;
$$;

REVOKE ALL ON FUNCTION auth_user_by_email(text), auth_session(text), ingest_api_key(text), scheduler_tenant_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_user_by_email(text), auth_session(text), ingest_api_key(text), scheduler_tenant_ids() TO crm_app;

-- ---------------------------------------------------------------- permissoes do papel da aplicacao
GRANT SELECT, INSERT, UPDATE, DELETE ON
  tenants, users, sessions, brands, api_keys, field_mappings, events_raw, players, transactions,
  bonus_grants, bet_daily, temperature_history, player_notes, fx_rates
TO crm_app;
GRANT SELECT, INSERT ON audit_log TO crm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO crm_app;
