-- 0058: serializa mutacoes financeiras com fechamento/reabertura por tenant e periodo.

-- Nao escolha silenciosamente qual extrato e correto: se uma baixa ja estiver
-- conciliada a varias linhas, preserve todos os registros e interrompa a migracao
-- com IDs para saneamento manual antes de instalar a restricao.
DO $$
DECLARE conflicts text;
BEGIN
  SELECT string_agg(format('%s (%s linhas)', settlement_id, line_count), ', ' ORDER BY settlement_id)
    INTO conflicts
  FROM (
    SELECT settlement_id, count(*) AS line_count
    FROM fin_bank_lines
    WHERE status = 'matched' AND settlement_id IS NOT NULL
    GROUP BY settlement_id
    HAVING count(*) > 1
    ORDER BY settlement_id
    LIMIT 10
  ) duplicate_links;

  IF conflicts IS NOT NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = 'nao foi possivel instalar a unicidade de conciliacao financeira',
      DETAIL = format('Baixas ja vinculadas a mais de uma linha: %s. Nenhum registro foi alterado; saneie os vinculos e rode a migracao novamente.', conflicts);
  END IF;
END $$;

CREATE UNIQUE INDEX fin_bank_lines_one_matched_per_settlement_uq
  ON fin_bank_lines (settlement_id)
  WHERE status = 'matched' AND settlement_id IS NOT NULL;

-- Uma chave comum e deterministica; hash collision apenas serializa chaves extras,
-- sem enfraquecer o isolamento. O lock e transacional e funciona entre processos.
CREATE FUNCTION finance_lock_period(p_tenant_id uuid, p_period text)
RETURNS void LANGUAGE sql VOLATILE AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(p_tenant_id::text || ':' || p_period, 0))
$$;
REVOKE ALL ON FUNCTION finance_lock_period(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance_lock_period(uuid, text) TO crm_app;

-- O fechamento e a reabertura usam a mesma chave dos lancamentos e baixas.
CREATE FUNCTION fin_periods_lock_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_period text; new_period text;
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN old_period := OLD.period; END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN new_period := NEW.period; END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM finance_lock_period(NEW.tenant_id, new_period);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM finance_lock_period(OLD.tenant_id, old_period);
  ELSIF OLD.tenant_id = NEW.tenant_id AND old_period = new_period THEN
    PERFORM finance_lock_period(NEW.tenant_id, new_period);
  ELSIF ROW(OLD.tenant_id::text, old_period) < ROW(NEW.tenant_id::text, new_period) THEN
    PERFORM finance_lock_period(OLD.tenant_id, old_period);
    PERFORM finance_lock_period(NEW.tenant_id, new_period);
  ELSE
    PERFORM finance_lock_period(NEW.tenant_id, new_period);
    PERFORM finance_lock_period(OLD.tenant_id, old_period);
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER fin_periods_lock_guard_t
  BEFORE INSERT OR UPDATE OR DELETE ON fin_periods
  FOR EACH ROW EXECUTE FUNCTION fin_periods_lock_guard();

-- A checagem de fechamento ocorre depois de obter todos os locks envolvidos.
CREATE OR REPLACE FUNCTION fin_entries_period_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean; old_period text; new_period text;
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN old_period := to_char(OLD.competence_date, 'YYYY-MM'); END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN new_period := to_char(NEW.competence_date, 'YYYY-MM'); END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM finance_lock_period(NEW.tenant_id, new_period);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM finance_lock_period(OLD.tenant_id, old_period);
  ELSIF OLD.tenant_id = NEW.tenant_id AND old_period = new_period THEN
    PERFORM finance_lock_period(NEW.tenant_id, new_period);
  ELSIF ROW(OLD.tenant_id::text, old_period) < ROW(NEW.tenant_id::text, new_period) THEN
    PERFORM finance_lock_period(OLD.tenant_id, old_period);
    PERFORM finance_lock_period(NEW.tenant_id, new_period);
  ELSE
    PERFORM finance_lock_period(NEW.tenant_id, new_period);
    PERFORM finance_lock_period(OLD.tenant_id, old_period);
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT EXISTS (SELECT 1 FROM fin_periods WHERE tenant_id = OLD.tenant_id AND period = old_period) INTO closed;
    IF closed AND (TG_OP = 'DELETE' OR NEW.direction IS DISTINCT FROM OLD.direction OR NEW.category_id IS DISTINCT FROM OLD.category_id
       OR NEW.amount_base IS DISTINCT FROM OLD.amount_base OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.competence_date IS DISTINCT FROM OLD.competence_date
       OR NEW.brand_id IS DISTINCT FROM OLD.brand_id OR NEW.country IS DISTINCT FROM OLD.country OR NEW.cost_center_id IS DISTINCT FROM OLD.cost_center_id
       OR NEW.due_date IS DISTINCT FROM OLD.due_date OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.fx_rate IS DISTINCT FROM OLD.fx_rate
       OR NEW.party_id IS DISTINCT FROM OLD.party_id OR NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url OR NEW.cash IS DISTINCT FROM OLD.cash
       OR (NEW.status = 'canceled' AND OLD.status <> 'canceled')) THEN
      RAISE EXCEPTION 'periodo financeiro fechado e imutavel (%)', old_period USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT EXISTS (SELECT 1 FROM fin_periods WHERE tenant_id = NEW.tenant_id AND period = new_period) INTO closed;
    IF closed AND (TG_OP = 'INSERT' OR NEW.competence_date IS DISTINCT FROM OLD.competence_date) THEN
      RAISE EXCEPTION 'periodo financeiro fechado e imutavel (%)', new_period USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE OR REPLACE FUNCTION fin_settlements_period_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean; old_period text; new_period text; must_check boolean := false;
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    new_period := to_char(NEW.paid_on, 'YYYY-MM');
    PERFORM finance_lock_period(NEW.tenant_id, new_period);
    must_check := true;
  ELSIF NEW.voided_at IS DISTINCT FROM OLD.voided_at OR NEW.paid_on IS DISTINCT FROM OLD.paid_on
       OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.amount_base IS DISTINCT FROM OLD.amount_base THEN
    old_period := to_char(OLD.paid_on, 'YYYY-MM');
    new_period := to_char(NEW.paid_on, 'YYYY-MM');
    IF OLD.tenant_id = NEW.tenant_id AND old_period = new_period THEN
      PERFORM finance_lock_period(NEW.tenant_id, new_period);
    ELSIF ROW(OLD.tenant_id::text, old_period) < ROW(NEW.tenant_id::text, new_period) THEN
      PERFORM finance_lock_period(OLD.tenant_id, old_period);
      PERFORM finance_lock_period(NEW.tenant_id, new_period);
    ELSE
      PERFORM finance_lock_period(NEW.tenant_id, new_period);
      PERFORM finance_lock_period(OLD.tenant_id, old_period);
    END IF;
    must_check := true;
  END IF;

  IF must_check THEN
    IF TG_OP = 'INSERT' THEN
      SELECT EXISTS (SELECT 1 FROM fin_periods WHERE tenant_id = NEW.tenant_id AND period = new_period) INTO closed;
    ELSE
      SELECT EXISTS (SELECT 1 FROM fin_periods WHERE tenant_id = OLD.tenant_id AND period IN (old_period, new_period)) INTO closed;
    END IF;
    IF closed THEN RAISE EXCEPTION 'periodo financeiro fechado e imutavel (baixa/estorno)' USING ERRCODE = 'P0001'; END IF;
  END IF;
  RETURN NEW;
END $$;
