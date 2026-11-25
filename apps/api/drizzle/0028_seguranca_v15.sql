-- V1.5 seguranca (V15-9, V15-10).

-- V15-10: acao de saida reservada antes do envio (status 'enviando' + lease), para dois processos nao entregarem a mesma linha.
ALTER TABLE outbound_actions ADD COLUMN IF NOT EXISTS locked_until timestamptz;
ALTER TABLE outbound_actions DROP CONSTRAINT IF EXISTS outbound_actions_status_check;
ALTER TABLE outbound_actions ADD CONSTRAINT outbound_actions_status_check CHECK (status IN ('pendente','enviando','enviada','rejeitada','desistiu','sem_endpoint'));

-- V15-9: guarda do periodo fechado cobre TODOS os campos contabeis (vencimento, moeda, cambio, parte, conta, descricao, anexo), nao so valor/categoria/data.
CREATE OR REPLACE FUNCTION fin_entries_period_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF; -- exclusao em cascata (purge do tenant)
  IF TG_OP IN ('UPDATE','DELETE') THEN
    SELECT EXISTS (SELECT 1 FROM fin_periods WHERE tenant_id = OLD.tenant_id AND period = to_char(OLD.competence_date, 'YYYY-MM')) INTO closed;
    IF closed AND (TG_OP = 'DELETE' OR NEW.direction IS DISTINCT FROM OLD.direction OR NEW.category_id IS DISTINCT FROM OLD.category_id
       OR NEW.amount_base IS DISTINCT FROM OLD.amount_base OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.competence_date IS DISTINCT FROM OLD.competence_date
       OR NEW.brand_id IS DISTINCT FROM OLD.brand_id OR NEW.country IS DISTINCT FROM OLD.country OR NEW.cost_center_id IS DISTINCT FROM OLD.cost_center_id
       OR NEW.due_date IS DISTINCT FROM OLD.due_date OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.fx_rate IS DISTINCT FROM OLD.fx_rate
       OR NEW.party_id IS DISTINCT FROM OLD.party_id OR NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url OR NEW.cash IS DISTINCT FROM OLD.cash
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

-- V15-9: baixa/estorno com data de pagamento em periodo fechado tambem e barrado no banco.
CREATE FUNCTION fin_settlements_period_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT EXISTS (SELECT 1 FROM fin_periods WHERE tenant_id = NEW.tenant_id AND period = to_char(NEW.paid_on, 'YYYY-MM')) INTO closed;
  ELSIF NEW.voided_at IS DISTINCT FROM OLD.voided_at OR NEW.paid_on IS DISTINCT FROM OLD.paid_on OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.amount_base IS DISTINCT FROM OLD.amount_base THEN
    SELECT EXISTS (SELECT 1 FROM fin_periods WHERE tenant_id = OLD.tenant_id AND period IN (to_char(OLD.paid_on, 'YYYY-MM'), to_char(NEW.paid_on, 'YYYY-MM'))) INTO closed;
  ELSE
    closed := false;
  END IF;
  IF closed THEN RAISE EXCEPTION 'periodo financeiro fechado e imutavel (baixa/estorno)' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_settlements_period_guard_t BEFORE INSERT OR UPDATE ON fin_settlements FOR EACH ROW EXECUTE FUNCTION fin_settlements_period_guard();

-- V15-9: reabrir (DELETE em fin_periods) so com o evento 'reopen' (com motivo) gravado na MESMA transacao.
CREATE FUNCTION fin_periods_reopen_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN OLD; END IF; -- exclusao em cascata (purge do tenant)
  IF NOT EXISTS (SELECT 1 FROM fin_period_events WHERE tenant_id = OLD.tenant_id AND period = OLD.period AND action = 'reopen'
                 AND at = now() AND length(btrim(coalesce(reason, ''))) >= 5) THEN
    RAISE EXCEPTION 'reabrir periodo financeiro exige o evento de reabertura com motivo (%)', OLD.period USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER fin_periods_reopen_guard_t BEFORE DELETE ON fin_periods FOR EACH ROW EXECUTE FUNCTION fin_periods_reopen_guard();
