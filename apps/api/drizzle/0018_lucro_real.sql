-- 0018_lucro_real — MOTOR 1: lucro real por jogador/casa/pais/jogo.
-- Contrato de eventos v1.1: by_game no resumo diario. Tabelas de custo por tenant, ledger diario materializado e jobs.

ALTER TABLE bet_daily ADD COLUMN by_game jsonb NOT NULL DEFAULT '[]';

-- Configuracao de custos do tenant: royalty padrao para provedor desconhecido e taxa de pagamento padrao.
CREATE TABLE cost_settings (
  tenant_id              uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  default_royalty_pct    numeric(7,4) NOT NULL DEFAULT 12 CHECK (default_royalty_pct >= 0 AND default_royalty_pct <= 100),
  default_payment_pct    numeric(7,4) NOT NULL DEFAULT 0 CHECK (default_payment_pct >= 0 AND default_payment_pct <= 100),
  default_payment_fixed  numeric(20,8) NOT NULL DEFAULT 0 CHECK (default_payment_fixed >= 0),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cost_providers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider           text NOT NULL CHECK (provider ~ '^[a-z0-9][a-z0-9_.-]{0,63}$'),
  name               text NOT NULL,
  royalty_pct        numeric(7,4) NOT NULL CHECK (royalty_pct >= 0 AND royalty_pct <= 100),
  is_creator_studio  boolean NOT NULL DEFAULT false,
  prioritized        boolean NOT NULL DEFAULT false,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider)
);

CREATE TABLE cost_games (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  game_id    text NOT NULL,
  provider   text NOT NULL,
  name       text,
  rtp        numeric(6,3) CHECK (rtp IS NULL OR (rtp > 0 AND rtp <= 100)),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, game_id)
);

CREATE TABLE cost_payment_fees (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  method     text NOT NULL,                 -- "pix", "upi"... ou "*" (qualquer metodo)
  direction  text NOT NULL CHECK (direction IN ('deposit','withdraw')),
  pct        numeric(7,4) NOT NULL DEFAULT 0 CHECK (pct >= 0 AND pct <= 100),
  fixed      numeric(20,8) NOT NULL DEFAULT 0 CHECK (fixed >= 0),
  currency   text NOT NULL,                 -- moeda do valor fixo
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, method, direction)
);

CREATE TABLE cost_country_taxes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  country          text NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  base             text NOT NULL CHECK (base IN ('ggr','stake')),
  rate             numeric(9,6) NOT NULL CHECK (rate >= 0 AND rate <= 1),   -- 0.12 = 12%
  valid_from       date NOT NULL,
  valid_to         date,
  monthly_minimum  numeric(20,8) NOT NULL DEFAULT 0 CHECK (monthly_minimum >= 0),
  currency         text NOT NULL,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, country, valid_from),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

-- Ledger diario por jogador (moeda base do tenant).
CREATE TABLE player_profit_daily (
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id       uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id      uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  date           date NOT NULL,
  country        text NOT NULL DEFAULT '',
  currency       text NOT NULL,              -- moeda base do tenant na hora do calculo
  stake          numeric(24,8) NOT NULL DEFAULT 0,
  payout         numeric(24,8) NOT NULL DEFAULT 0,
  ggr            numeric(24,8) NOT NULL DEFAULT 0,
  bonus_cost     numeric(24,8) NOT NULL DEFAULT 0,
  royalty_cost   numeric(24,8) NOT NULL DEFAULT 0,
  payment_fees   numeric(24,8) NOT NULL DEFAULT 0,
  tax            numeric(24,8) NOT NULL DEFAULT 0,
  commissions    numeric(24,8) NOT NULL DEFAULT 0,
  net_profit     numeric(24,8) NOT NULL DEFAULT 0,
  computed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_id, player_id, date)
);
CREATE INDEX player_profit_daily_tenant_idx ON player_profit_daily (tenant_id, brand_id, date);
CREATE INDEX player_profit_daily_player_idx ON player_profit_daily (player_id, date);

-- Agregado por jogo (game_id '_unspecified' / provider '_unknown' = parte do dia sem by_game).
CREATE TABLE game_profit_daily (
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id       uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  date           date NOT NULL,
  country        text NOT NULL DEFAULT '',
  game_id        text NOT NULL,
  provider       text NOT NULL,
  currency       text NOT NULL,
  stake          numeric(24,8) NOT NULL DEFAULT 0,
  payout         numeric(24,8) NOT NULL DEFAULT 0,
  ggr            numeric(24,8) NOT NULL DEFAULT 0,
  royalty_cost   numeric(24,8) NOT NULL DEFAULT 0,
  net            numeric(24,8) NOT NULL DEFAULT 0,
  bets_count     int NOT NULL DEFAULT 0,
  computed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_id, date, country, game_id, provider)
);
CREATE INDEX game_profit_daily_tenant_idx ON game_profit_daily (tenant_id, brand_id, date);

-- Linha fixa mensal por casa/pais: complemento do minimo mensal garantido de imposto (nao e rateado no jogador).
CREATE TABLE profit_fixed_monthly (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id    uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  country     text NOT NULL,
  month       text NOT NULL CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  currency    text NOT NULL,
  tax_minimum_topup numeric(24,8) NOT NULL DEFAULT 0,
  computed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_id, country, month)
);

-- Execucoes do job (idempotencia do D-1 diario por casa).
CREATE TABLE profit_runs (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id   uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  day        date NOT NULL,
  ran_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_id, day)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cost_settings','cost_providers','cost_games','cost_payment_fees','cost_country_taxes',
                           'player_profit_daily','game_profit_daily','profit_fixed_monthly','profit_runs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
  END LOOP;
END $$;

-- Defaults editaveis para tenants ja existentes (novos tenants recebem o mesmo conjunto na primeira leitura).
INSERT INTO cost_settings (tenant_id) SELECT id FROM tenants ON CONFLICT DO NOTHING;
INSERT INTO cost_providers (tenant_id, provider, name, royalty_pct, is_creator_studio, prioritized)
SELECT t.id, v.provider, v.name, v.pct, v.creator, v.creator
FROM tenants t
CROSS JOIN (VALUES
  ('caiyuan-originals', 'CAIYUAN Originals (jogos do criador)', 0::numeric, true),
  ('pgsoft', 'PG Soft', 12::numeric, false),
  ('pragmatic', 'Pragmatic Play', 12::numeric, false),
  ('evolution', 'Evolution', 12::numeric, false)
) AS v(provider, name, pct, creator)
ON CONFLICT DO NOTHING;
