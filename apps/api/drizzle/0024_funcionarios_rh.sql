-- Modulo FUNCIONARIOS (RH): cadastro, ponto, escalas, ocorrencias, folha por competencia e eventos para o futuro modulo financeiro.
-- Nenhuma regra trabalhista de pais e embutida: tudo vem de hr_settings.config e de hr_pay_items (definidos pelo dono).

CREATE TABLE hr_settings (
  tenant_id  uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  config     jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Chave publica da pagina de ponto com PIN. RLS ENABLE sem FORCE (mesma excecao de tenants/users): a funcao SECURITY DEFINER abaixo
-- resolve o tenant sem sessao; a aplicacao so enxerga a chave do proprio tenant.
CREATE TABLE hr_punch_keys (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  punch_key text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '')
);
ALTER TABLE hr_punch_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hr_punch_keys
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON hr_punch_keys TO crm_app;

CREATE TABLE hr_schedules (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL,
  -- [{ "dow": 0-6 (0=domingo), "start": "HH:MM", "end": "HH:MM" (end <= start = vira o dia), "breakMin": 60 }]
  days       jsonb NOT NULL DEFAULT '[]',
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hr_employees (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id          uuid REFERENCES users(id) ON DELETE SET NULL,
  code             text NOT NULL,                       -- matricula usada no ponto com PIN
  name             text NOT NULL,
  doc_enc          text,                                -- documento cifrado (CryptoService)
  doc_last4        text,
  job_title        text,
  sector           text,
  brand_ids        uuid[] NOT NULL DEFAULT '{}',
  country          text,
  currency         text NOT NULL,
  contract_type    text,
  hire_date        date NOT NULL,
  termination_date date,
  salary_amount    numeric(20,2) NOT NULL DEFAULT 0 CHECK (salary_amount >= 0),
  salary_basis     text NOT NULL DEFAULT 'month' CHECK (salary_basis IN ('month','hour','day')),
  timezone         text NOT NULL DEFAULT 'UTC',
  schedule_id      uuid REFERENCES hr_schedules(id) ON DELETE SET NULL,
  bank_opening_min integer NOT NULL DEFAULT 0,          -- saldo inicial do banco de horas (minutos)
  pin_hash         text,
  pin_failed       integer NOT NULL DEFAULT 0,
  pin_locked_until timestamptz,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','terminated')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);
CREATE UNIQUE INDEX hr_employees_user_uq ON hr_employees (tenant_id, user_id) WHERE user_id IS NOT NULL;

-- Registros de ponto: IMUTAVEIS (crm_app so tem SELECT/INSERT). Correcoes vao em hr_punch_adjustments.
CREATE TABLE hr_punches (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('in','break_start','break_end','out')),
  at          timestamptz NOT NULL DEFAULT now(),       -- horario do SERVIDOR
  tz          text NOT NULL,
  ip          text,
  device      text,
  source      text NOT NULL CHECK (source IN ('self','pin'))
);
CREATE INDEX hr_punches_emp_idx ON hr_punches (employee_id, at);

-- Ajustes manuais (gestor + justificativa). edit/void referenciam o registro original; add cria um registro novo (esquecido).
CREATE TABLE hr_punch_adjustments (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
  punch_id    bigint REFERENCES hr_punches(id),
  action      text NOT NULL CHECK (action IN ('edit','void','add')),
  new_at      timestamptz,
  new_kind    text CHECK (new_kind IN ('in','break_start','break_end','out')),
  reason      text NOT NULL CHECK (length(btrim(reason)) >= 3),
  by_user     uuid,
  by_name     text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((action = 'add' AND punch_id IS NULL AND new_at IS NOT NULL AND new_kind IS NOT NULL)
      OR (action = 'edit' AND punch_id IS NOT NULL AND (new_at IS NOT NULL OR new_kind IS NOT NULL))
      OR (action = 'void' AND punch_id IS NOT NULL))
);
CREATE INDEX hr_punch_adj_emp_idx ON hr_punch_adjustments (employee_id, created_at);

CREATE TABLE hr_occurrences (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('falta','atestado','ferias','folga','outro')),
  from_date   date NOT NULL,
  to_date     date NOT NULL CHECK (to_date >= from_date),
  paid        boolean NOT NULL DEFAULT true,            -- falta: nao paga e descontada; demais: paga conforme o dono marcar
  note        text,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hr_occurrences_emp_idx ON hr_occurrences (employee_id, from_date);

-- Proventos/descontos configuraveis (encargos e impostos do pais do dono).
CREATE TABLE hr_pay_items (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL,
  type       text NOT NULL CHECK (type IN ('earning','deduction')),
  calc       text NOT NULL CHECK (calc IN ('pct_base','pct_gross','fixed')),
  value      numeric(20,6) NOT NULL CHECK (value >= 0),
  country    text,                                      -- NULL = todos os paises
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Lancamentos manuais do mes (bonus, adiantamento, outros).
CREATE TABLE hr_manual_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
  period      text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  kind        text NOT NULL CHECK (kind IN ('bonus','advance','other_earning','other_deduction')),
  label       text NOT NULL,
  amount      numeric(20,2) NOT NULL CHECK (amount >= 0),
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hr_manual_period_idx ON hr_manual_entries (tenant_id, period);

CREATE TABLE hr_payrolls (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period        text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  base_currency text NOT NULL,
  total_base    numeric(24,2) NOT NULL DEFAULT 0,
  revision      integer NOT NULL DEFAULT 1,             -- sobe a cada reabertura
  closed_at     timestamptz,
  closed_by     uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, period)
);

CREATE TABLE hr_payroll_lines (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payroll_id  uuid NOT NULL REFERENCES hr_payrolls(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
  employee_name text NOT NULL,
  brand_id    uuid,
  currency    text NOT NULL,
  gross       numeric(20,2) NOT NULL,
  deductions  numeric(20,2) NOT NULL,
  net         numeric(20,2) NOT NULL,
  net_base    numeric(24,2) NOT NULL,
  gross_base  numeric(24,2) NOT NULL,
  details     jsonb NOT NULL,                           -- { earnings:[{key,label,amount}], deductions:[...], mirror:{...}, warnings:[] }
  UNIQUE (payroll_id, employee_id)
);

-- Fechada = imutavel: o banco recusa alterar/apagar linhas de folha fechada (a reabertura e auditada e muda o status antes).
CREATE FUNCTION hr_lines_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text; pid uuid;
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF; -- exclusao em cascata (purge do tenant)
  pid := CASE WHEN TG_OP = 'INSERT' THEN NEW.payroll_id ELSE OLD.payroll_id END;
  SELECT status INTO st FROM hr_payrolls WHERE id = pid;
  IF st = 'closed' THEN RAISE EXCEPTION 'folha fechada e imutavel' USING ERRCODE = 'check_violation'; END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER hr_lines_guard_t BEFORE INSERT OR UPDATE OR DELETE ON hr_payroll_lines FOR EACH ROW EXECUTE FUNCTION hr_lines_guard();

-- Ponto de integracao com o futuro modulo financeiro: 1 linha por funcionario e folha fechada (formato em docs/FUNCIONARIOS.md).
CREATE TABLE hr_payroll_expenses (
  id           bigserial PRIMARY KEY,
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  payroll_id   uuid NOT NULL REFERENCES hr_payrolls(id) ON DELETE CASCADE,
  revision     integer NOT NULL,
  period       text NOT NULL,
  employee_id  uuid NOT NULL,
  brand_id     uuid,
  category     text NOT NULL DEFAULT 'payroll',
  currency     text NOT NULL,
  gross        numeric(20,2) NOT NULL,
  net          numeric(20,2) NOT NULL,
  amount_base  numeric(24,2) NOT NULL,                  -- custo de folha (proventos) na moeda base
  base_currency text NOT NULL,
  voided_at    timestamptz,                             -- preenchido na reabertura (o consumidor estorna)
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hr_payroll_expenses_idx ON hr_payroll_expenses (tenant_id, period);

CREATE TABLE hr_events (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type        text NOT NULL CHECK (type IN ('payroll_closed','payroll_reopened')),
  payload     jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz
);
CREATE INDEX hr_events_pending_idx ON hr_events (tenant_id, id) WHERE consumed_at IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_settings','hr_schedules','hr_employees','hr_punches','hr_punch_adjustments','hr_occurrences','hr_pay_items',
                           'hr_manual_entries','hr_payrolls','hr_payroll_lines','hr_payroll_expenses','hr_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON hr_settings, hr_schedules, hr_employees, hr_payrolls, hr_payroll_expenses, hr_events TO crm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON hr_occurrences, hr_pay_items, hr_manual_entries, hr_payroll_lines TO crm_app;
GRANT SELECT, INSERT ON hr_punches, hr_punch_adjustments TO crm_app;
GRANT USAGE, SELECT ON SEQUENCE hr_punches_id_seq, hr_punch_adjustments_id_seq, hr_payroll_expenses_id_seq, hr_events_id_seq TO crm_app;

-- Ponto com PIN sem login: acha o tenant pela chave publica da pagina de ponto (sem RLS, so devolve o id).
CREATE FUNCTION hr_tenant_by_punch_key(p_key text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT tenant_id FROM hr_punch_keys WHERE punch_key = p_key;
$$;
REVOKE ALL ON FUNCTION hr_tenant_by_punch_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hr_tenant_by_punch_key(text) TO crm_app;
