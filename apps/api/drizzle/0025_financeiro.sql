-- Modulo FINANCEIRO (gestao gerencial; nao substitui contabilidade oficial): plano de contas, centros de custo, contas financeiras,
-- lancamentos / contas a pagar e a receber, baixas, recorrencias, orcamento, periodos fechados e conciliacao. Tudo configuravel pelo dono.

CREATE TABLE fin_settings (
  tenant_id  uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  config     jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fin_categories (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code       text NOT NULL CHECK (length(code) BETWEEN 1 AND 20),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  names      jsonb NOT NULL DEFAULT '{}',                 -- { "en": "...", "zh-CN": "..." }
  kind       text NOT NULL CHECK (kind IN ('revenue','cost','expense')),
  system_key text,                                        -- origem dos lancamentos automaticos (unico por tenant)
  active     boolean NOT NULL DEFAULT true,
  sort       integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);
CREATE UNIQUE INDEX fin_categories_sys_uq ON fin_categories (tenant_id, system_key) WHERE system_key IS NOT NULL;

CREATE TABLE fin_cost_centers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind       text NOT NULL DEFAULT 'sector' CHECK (kind IN ('brand','country','sector')),
  brand_id   uuid REFERENCES brands(id) ON DELETE SET NULL,
  country    text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE fin_accounts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind            text NOT NULL DEFAULT 'bank' CHECK (kind IN ('bank','wallet','payment_channel','crypto','cash')),
  currency        text NOT NULL,
  opening_balance numeric(24,2) NOT NULL DEFAULT 0,
  opening_date    date NOT NULL DEFAULT current_date,
  brand_id        uuid REFERENCES brands(id) ON DELETE SET NULL,
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE fin_parties (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  kind       text NOT NULL DEFAULT 'supplier' CHECK (kind IN ('supplier','customer','both')),
  document   text,
  note       text,
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE fin_recurrences (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  direction      text NOT NULL CHECK (direction IN ('in','out')),
  description    text NOT NULL,
  category_id    uuid NOT NULL REFERENCES fin_categories(id),
  cost_center_id uuid REFERENCES fin_cost_centers(id),
  party_id       uuid REFERENCES fin_parties(id),
  account_id     uuid REFERENCES fin_accounts(id),
  brand_id       uuid REFERENCES brands(id) ON DELETE SET NULL,
  country        text,
  currency       text NOT NULL,
  amount         numeric(24,2) NOT NULL CHECK (amount > 0),
  frequency      text NOT NULL CHECK (frequency IN ('weekly','monthly','yearly')),
  interval_n     integer NOT NULL DEFAULT 1 CHECK (interval_n BETWEEN 1 AND 52),
  start_date     date NOT NULL,
  end_date       date,
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fin_entries (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  direction          text NOT NULL CHECK (direction IN ('in','out')),
  description        text NOT NULL CHECK (length(description) BETWEEN 1 AND 300),
  category_id        uuid NOT NULL REFERENCES fin_categories(id),
  cost_center_id     uuid REFERENCES fin_cost_centers(id),
  account_id         uuid REFERENCES fin_accounts(id),          -- conta prevista para a baixa
  party_id           uuid REFERENCES fin_parties(id),
  brand_id           uuid REFERENCES brands(id) ON DELETE SET NULL,
  country            text,
  currency           text NOT NULL,
  amount             numeric(24,2) NOT NULL CHECK (amount > 0),
  fx_rate            numeric(24,12) NOT NULL,                   -- moeda do lancamento -> moeda base, na data de competencia
  amount_base        numeric(24,2) NOT NULL,
  competence_date    date NOT NULL,
  due_date           date,
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','canceled')),
  paid_amount        numeric(24,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  cash               boolean NOT NULL DEFAULT true,             -- false = so competencia (resultado de jogo, carteira pre-paga): fora do fluxo de caixa
  source             text,                                      -- game | payroll | influencer | team | messages | recurrence | NULL (manual)
  source_key         text,                                      -- chave idempotente da origem
  source_ref         jsonb NOT NULL DEFAULT '{}',               -- rastreio: ids da origem
  group_id           uuid,                                      -- parcelas
  installment_no     integer,
  installments_total integer,
  recurrence_id      uuid REFERENCES fin_recurrences(id) ON DELETE SET NULL,
  attachment_url     text CHECK (attachment_url IS NULL OR length(attachment_url) <= 1000),
  notes              text,
  created_by         uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_key)
);
CREATE INDEX fin_entries_comp_idx ON fin_entries (tenant_id, competence_date);
CREATE INDEX fin_entries_due_idx ON fin_entries (tenant_id, status, due_date);

CREATE TABLE fin_settlements (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entry_id       uuid NOT NULL REFERENCES fin_entries(id) ON DELETE CASCADE,
  direction      text NOT NULL CHECK (direction IN ('in','out')),
  account_id     uuid REFERENCES fin_accounts(id),
  paid_on        date NOT NULL,
  amount         numeric(24,2) NOT NULL CHECK (amount > 0),     -- na moeda do lancamento
  fx_rate        numeric(24,12) NOT NULL,                       -- na data da baixa
  amount_base    numeric(24,2) NOT NULL,
  account_amount numeric(24,2),                                 -- na moeda da conta
  note           text,
  voided_at      timestamptz,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fin_settlements_entry_idx ON fin_settlements (entry_id);
CREATE INDEX fin_settlements_day_idx ON fin_settlements (tenant_id, paid_on);

CREATE TABLE fin_budgets (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period         text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  category_id    uuid NOT NULL REFERENCES fin_categories(id) ON DELETE CASCADE,
  cost_center_id uuid REFERENCES fin_cost_centers(id) ON DELETE CASCADE,
  amount_base    numeric(24,2) NOT NULL CHECK (amount_base >= 0),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX fin_budgets_uq ON fin_budgets (tenant_id, period, category_id, coalesce(cost_center_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- Periodo fechado (linha = fechado). Reabrir apaga a linha e registra o motivo em fin_period_events (so INSERT/SELECT).
CREATE TABLE fin_periods (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period    text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  closed_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid,
  PRIMARY KEY (tenant_id, period)
);
CREATE TABLE fin_period_events (
  id        bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period    text NOT NULL,
  action    text NOT NULL CHECK (action IN ('close','reopen')),
  reason    text,
  by_user   uuid,
  by_name   text,
  at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE fin_bank_lines (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id    uuid NOT NULL REFERENCES fin_accounts(id) ON DELETE CASCADE,
  line_date     date NOT NULL,
  description   text NOT NULL DEFAULT '',
  amount        numeric(24,2) NOT NULL,                         -- com sinal: entrada > 0, saida < 0
  hash          text NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','matched','ignored')),
  settlement_id uuid REFERENCES fin_settlements(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, account_id, hash)
);

-- Fechamento: lancamento de competencia fechada nao nasce, nao muda valor/categoria/data e nao e cancelado (baixa so altera paid_amount/status).
CREATE FUNCTION fin_entries_period_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF; -- exclusao em cascata (purge do tenant)
  IF TG_OP IN ('UPDATE','DELETE') THEN
    SELECT EXISTS (SELECT 1 FROM fin_periods WHERE tenant_id = OLD.tenant_id AND period = to_char(OLD.competence_date, 'YYYY-MM')) INTO closed;
    IF closed AND (TG_OP = 'DELETE' OR NEW.direction IS DISTINCT FROM OLD.direction OR NEW.category_id IS DISTINCT FROM OLD.category_id
       OR NEW.amount_base IS DISTINCT FROM OLD.amount_base OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.competence_date IS DISTINCT FROM OLD.competence_date
       OR NEW.brand_id IS DISTINCT FROM OLD.brand_id OR NEW.country IS DISTINCT FROM OLD.country OR NEW.cost_center_id IS DISTINCT FROM OLD.cost_center_id
       OR (NEW.status = 'canceled' AND OLD.status <> 'canceled')) THEN
      RAISE EXCEPTION 'periodo financeiro fechado e imutavel (%)', to_char(OLD.competence_date, 'YYYY-MM') USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') THEN
    SELECT EXISTS (SELECT 1 FROM fin_periods WHERE tenant_id = NEW.tenant_id AND period = to_char(NEW.competence_date, 'YYYY-MM')) INTO closed;
    IF closed AND (TG_OP = 'INSERT' OR NEW.competence_date IS DISTINCT FROM OLD.competence_date) THEN
      RAISE EXCEPTION 'periodo financeiro fechado e imutavel (%)', to_char(NEW.competence_date, 'YYYY-MM') USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER fin_entries_period_guard_t BEFORE INSERT OR UPDATE OR DELETE ON fin_entries FOR EACH ROW EXECUTE FUNCTION fin_entries_period_guard();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fin_settings','fin_categories','fin_cost_centers','fin_accounts','fin_parties','fin_recurrences','fin_entries','fin_settlements',
                           'fin_budgets','fin_periods','fin_period_events','fin_bank_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON fin_settings, fin_categories, fin_cost_centers, fin_accounts, fin_parties, fin_recurrences, fin_entries, fin_settlements, fin_bank_lines TO crm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON fin_budgets, fin_periods TO crm_app;
GRANT SELECT, INSERT ON fin_period_events TO crm_app;
GRANT USAGE, SELECT ON SEQUENCE fin_period_events_id_seq TO crm_app;
