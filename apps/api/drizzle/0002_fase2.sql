-- 0002_fase2 — catalogo de bonus, reguas (jornadas), mensagens de saida, campanhas, links rastreados,
-- equipes e filas, contatos, tarefas, sinais de jogo responsavel e protecoes de seguranca.
-- Mesma regra da 0001: toda tabela com tenant_id, RLS ENABLE + FORCE.

ALTER TABLE tenants ADD COLUMN settings jsonb NOT NULL DEFAULT '{}';

-- Jogador: jogo responsavel, opt-out, data de nascimento (se a casa enviar), equipe/fila
ALTER TABLE players
  ADD COLUMN rg_level        smallint NOT NULL DEFAULT 0,      -- 0..3 (3 = suprime ofertas e vai para contato de cuidado)
  ADD COLUMN rg_hold_until   timestamptz,                      -- trava de risco: sem ofertas/automacao ate esta data
  ADD COLUMN withdrawals_cancelled int NOT NULL DEFAULT 0,
  ADD COLUMN opted_out_at    timestamptz,                      -- pediu para sair (SAIR/PARAR) ou marcado manualmente
  ADD COLUMN birth_date      date,
  ADD COLUMN team_id         uuid,
  ADD COLUMN queue           text CHECK (queue IN ('conversao','manutencao'));

CREATE TABLE rg_signals (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id  uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  type       text NOT NULL,          -- saque_cancelado | manual | ...
  details    jsonb NOT NULL DEFAULT '{}',
  at         timestamptz NOT NULL
);
CREATE INDEX rg_signals_player_idx ON rg_signals (player_id, at);

-- ---------------------------------------------------------------- catalogo de bonus
CREATE TABLE bonus_catalog (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name        text NOT NULL,
  type        text NOT NULL CHECK (type IN ('deposito','cashback','free_spins','aposta_gratis','outro')),
  value       text NOT NULL,          -- texto exibido em {bonus}: "100% ate R$ 200", "50 giros"
  code        text,                   -- {codigo_bonus}
  valid_until timestamptz,
  rules_text  text,
  active      boolean NOT NULL DEFAULT true,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bonus_catalog_brand_idx ON bonus_catalog (brand_id, active);

-- Quem recebeu cada bonus (por mensagem nao suprimida). Deposito depois e calculado na consulta (janela 72h).
CREATE TABLE bonus_offers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  bonus_id    uuid NOT NULL REFERENCES bonus_catalog(id) ON DELETE CASCADE,
  player_id   uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  source_type text NOT NULL CHECK (source_type IN ('journey','campaign','manual')),
  source_id   uuid,
  message_id  uuid,
  offered_at  timestamptz NOT NULL
);
CREATE INDEX bonus_offers_bonus_idx ON bonus_offers (bonus_id, offered_at);

-- ---------------------------------------------------------------- equipes e filas
CREATE TABLE teams (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('conversao','manutencao','outro')),
  brand_ids  uuid[],                  -- NULL = todas as casas
  languages  text[] NOT NULL DEFAULT '{}',   -- vazio = qualquer idioma
  countries  text[] NOT NULL DEFAULT '{}',   -- vazio = qualquer pais
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE players ADD CONSTRAINT players_team_fk FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE SET NULL;

CREATE TABLE team_members (
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  team_id          uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active           boolean NOT NULL DEFAULT true,
  last_assigned_at timestamptz,
  PRIMARY KEY (team_id, user_id)
);

-- Historico de dono do jogador (roleta, passagem no 1o deposito, transferencia de carteira, manual, regua)
CREATE TABLE player_assignments (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id  uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  from_user  uuid,
  to_user    uuid,
  team_id    uuid,
  queue      text,
  reason     text NOT NULL CHECK (reason IN ('roleta','passagem_1o_deposito','transferencia','manual','regua')),
  by_user    uuid,
  at         timestamptz NOT NULL
);
CREATE INDEX player_assignments_player_idx ON player_assignments (player_id, at);

-- Contato -> jogador -> atendente -> horario (base do 提成)
CREATE TABLE contact_log (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id  uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  user_id    uuid,
  channel    text NOT NULL CHECK (channel IN ('whatsapp','telefone','nota','outro')),
  direction  text NOT NULL DEFAULT 'saida' CHECK (direction IN ('saida','entrada')),
  message_id uuid,
  note       text,
  at         timestamptz NOT NULL
);
CREATE INDEX contact_log_player_idx ON contact_log (player_id, at);
CREATE INDEX contact_log_user_idx ON contact_log (tenant_id, user_id, at);

CREATE TABLE player_tasks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id   uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  title       text NOT NULL,
  due_at      timestamptz,
  assignee_id uuid REFERENCES users(id) ON DELETE SET NULL,
  status      text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','feita','cancelada')),
  source_type text NOT NULL CHECK (source_type IN ('regua','usuario')),
  source_id   uuid,
  created_by  uuid,
  created_at  timestamptz NOT NULL,
  done_at     timestamptz
);
CREATE INDEX player_tasks_assignee_idx ON player_tasks (tenant_id, assignee_id, status, due_at);

-- ---------------------------------------------------------------- reguas (jornadas) com versoes
CREATE TABLE journeys (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id       uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name           text NOT NULL,
  library_key    text,
  status         text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','ativa','pausada','arquivada')),
  active_version int,
  trigger_type   text NOT NULL,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX journeys_brand_idx ON journeys (brand_id, status, trigger_type);

CREATE TABLE journey_versions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  journey_id uuid NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  version    int NOT NULL,
  definition jsonb NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (journey_id, version)
);

CREATE TABLE journey_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  journey_id  uuid NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  version     int NOT NULL,
  player_id   uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  dedupe_key  text NOT NULL,     -- evita repetir a mesma entrada (ex.: mesma transacao, mesma mudanca de temperatura)
  status      text NOT NULL CHECK (status IN ('ativa','aguardando','concluida','saiu','falhou')),
  step_index  int NOT NULL DEFAULT 0,
  next_at     timestamptz,
  context     jsonb NOT NULL DEFAULT '{}',
  started_at  timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL,
  exit_reason text,
  UNIQUE (journey_id, player_id, dedupe_key)
);
CREATE INDEX journey_runs_due_idx ON journey_runs (tenant_id, status, next_at);
CREATE INDEX journey_runs_player_idx ON journey_runs (player_id);

-- ---------------------------------------------------------------- campanhas manuais
CREATE TABLE campaigns (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id      uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name          text NOT NULL,
  status        text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','agendada','enviando','concluida','cancelada')),
  filters       jsonb NOT NULL DEFAULT '{}',
  message       jsonb NOT NULL,      -- { body: { "pt-BR": "...", "en": "...", "zh-CN": "..." }, bonusId?, linkUrl? }
  control_pct   int NOT NULL DEFAULT 10 CHECK (control_pct BETWEEN 0 AND 50),
  scheduled_for timestamptz,
  started_at    timestamptz,
  completed_at  timestamptz,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE campaign_recipients (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  player_id   uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  grp         text NOT NULL CHECK (grp IN ('teste','controle')),
  message_id  uuid,
  PRIMARY KEY (campaign_id, player_id)
);

-- ---------------------------------------------------------------- mensagens de saida (fila do gateway)
CREATE TABLE outbound_messages (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id           uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id          uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  channel            text NOT NULL DEFAULT 'whatsapp',
  locale             text,
  body               text NOT NULL,
  variables          jsonb NOT NULL DEFAULT '{}',
  source_type        text NOT NULL CHECK (source_type IN ('journey','campaign','manual','system')),
  source_id          uuid,
  run_id             uuid,
  bonus_id           uuid,
  is_offer           boolean NOT NULL DEFAULT false,
  status             text NOT NULL CHECK (status IN ('na_fila','suprimida','enviada','entregue','lida','falhou','cancelada')),
  suppression_reason text,
  scheduled_for      timestamptz NOT NULL,
  account_id         uuid,
  external_id        text,
  created_at         timestamptz NOT NULL,
  sent_at            timestamptz,
  delivered_at       timestamptz,
  read_at            timestamptz,
  failed_reason      text,
  phone_hash         text        -- copia para o limite diario por pessoa somando casas
);
CREATE INDEX outbound_due_idx ON outbound_messages (tenant_id, status, scheduled_for);
CREATE INDEX outbound_player_idx ON outbound_messages (player_id, created_at);
CREATE INDEX outbound_phone_day_idx ON outbound_messages (tenant_id, phone_hash, created_at);
CREATE INDEX outbound_source_idx ON outbound_messages (source_type, source_id);

-- ---------------------------------------------------------------- links rastreados (/r/:code)
CREATE TABLE tracked_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  code        text NOT NULL UNIQUE,
  target_url  text NOT NULL,
  player_id   uuid REFERENCES players(id) ON DELETE CASCADE,
  message_id  uuid,
  campaign_id uuid,
  run_id      uuid,
  clicks      int NOT NULL DEFAULT 0,
  first_clicked_at timestamptz,
  last_clicked_at  timestamptz,
  created_at  timestamptz NOT NULL
);
CREATE INDEX tracked_links_message_idx ON tracked_links (message_id);
CREATE INDEX tracked_links_campaign_idx ON tracked_links (campaign_id);

CREATE TABLE link_clicks (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  link_id    uuid NOT NULL REFERENCES tracked_links(id) ON DELETE CASCADE,
  at         timestamptz NOT NULL,
  ip_hash    text,
  user_agent text
);

-- ---------------------------------------------------------------- seguranca
CREATE TABLE exports (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid,
  user_name  text,
  row_count  int NOT NULL,
  filters    jsonb NOT NULL DEFAULT '{}',
  ip         text,
  at         timestamptz NOT NULL DEFAULT now()
);
-- Contatos-isca unicos por exportacao (honeytokens): se alguem contatar, sabe-se qual arquivo vazou.
CREATE TABLE export_decoys (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  export_id   uuid NOT NULL REFERENCES exports(id) ON DELETE CASCADE,
  name        text NOT NULL,
  phone       text NOT NULL,
  email       text,
  external_id text NOT NULL
);
CREATE INDEX export_decoys_phone_idx ON export_decoys (tenant_id, phone);
CREATE INDEX export_decoys_ext_idx ON export_decoys (tenant_id, external_id);

CREATE TABLE user_logins (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip         text,
  country    text,
  user_agent text,
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_logins_user_idx ON user_logins (user_id, at);

CREATE TABLE api_key_ips (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key_id     uuid NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  ip         text NOT NULL,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen  timestamptz NOT NULL DEFAULT now(),
  hits       bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (key_id, ip)
);

-- ---------------------------------------------------------------- RLS
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rg_signals','bonus_catalog','bonus_offers','teams','team_members','player_assignments','contact_log',
                           'player_tasks','journeys','journey_versions','journey_runs','campaigns','campaign_recipients',
                           'outbound_messages','tracked_links','link_clicks','exports','export_decoys','user_logins','api_key_ips'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

-- Redirecionamento publico do link curto: localiza o link sem saber o tenant (so devolve o minimo).
CREATE FUNCTION link_by_code(p_code text)
RETURNS TABLE (id uuid, tenant_id uuid, target_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.id, l.tenant_id, l.target_url FROM tracked_links l WHERE l.code = p_code LIMIT 1;
$$;
-- tracked_links tem FORCE: a funcao (dono) precisa enxergar sem tenant. Politica extra so para o dono via funcao:
ALTER TABLE tracked_links NO FORCE ROW LEVEL SECURITY;
REVOKE ALL ON FUNCTION link_by_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION link_by_code(text) TO crm_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  rg_signals, bonus_catalog, bonus_offers, teams, team_members, player_assignments, contact_log, player_tasks,
  journeys, journey_versions, journey_runs, campaigns, campaign_recipients, outbound_messages, tracked_links,
  link_clicks, api_key_ips
TO crm_app;
-- Registros de seguranca: so INSERT/SELECT para a aplicacao (imutaveis).
GRANT SELECT, INSERT ON exports, export_decoys, user_logins TO crm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO crm_app;
