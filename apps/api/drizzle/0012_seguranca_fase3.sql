-- 0012_seguranca_fase3 — correcoes da avaliacao docs/avaliacao/fase3-a1-seguranca.md (F3-3, F3-6, F3-9, B-5).

-- ---------------------------------------------------------------- F3-3: extratos e periodos de comissao
-- (a) Maquina de estados imposta no banco: pendente -> aprovado -> pago; pendente|aprovado -> contestado -> pendente.
--     history so cresce (1 entrada por transicao, com from/to coerentes); number/brand/tenant nunca mudam;
--     pagamento so na ida para "pago" (e depois nunca muda); "pago" e final. Cada transicao vai para o audit_log.
CREATE OR REPLACE FUNCTION commission_statement_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  ok boolean;
  last jsonb;
BEGIN
  IF NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.hash IS DISTINCT FROM OLD.hash
     OR NEW.next_state IS DISTINCT FROM OLD.next_state OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.period IS DISTINCT FROM OLD.period OR NEW.influencer_id IS DISTINCT FROM OLD.influencer_id
     OR NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.number IS DISTINCT FROM OLD.number OR NEW.brand_id IS DISTINCT FROM OLD.brand_id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'extrato de periodo fechado e imutavel (snapshot/hash/numero)';
  END IF;
  IF NEW.status = OLD.status THEN
    -- Sem transicao: nada alem de updated_at pode mudar.
    IF NEW.history IS DISTINCT FROM OLD.history OR NEW.payment IS DISTINCT FROM OLD.payment OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.approved_by IS DISTINCT FROM OLD.approved_by THEN
      RAISE EXCEPTION 'extrato: alteracao fora de uma transicao de status';
    END IF;
    RETURN NEW;
  END IF;
  ok := (OLD.status, NEW.status) IN (('pendente','aprovado'), ('aprovado','pago'), ('pendente','contestado'), ('aprovado','contestado'), ('contestado','pendente'));
  IF NOT ok THEN
    RAISE EXCEPTION 'extrato: transicao de status invalida (% -> %)', OLD.status, NEW.status;
  END IF;
  IF jsonb_typeof(NEW.history) <> 'array' OR jsonb_array_length(NEW.history) <> jsonb_array_length(OLD.history) + 1
     OR NEW.history - (jsonb_array_length(NEW.history) - 1) IS DISTINCT FROM OLD.history THEN
    RAISE EXCEPTION 'extrato: o historico so cresce (uma entrada por transicao)';
  END IF;
  last := NEW.history -> -1;
  IF last->>'from' IS DISTINCT FROM OLD.status OR last->>'to' IS DISTINCT FROM NEW.status THEN
    RAISE EXCEPTION 'extrato: entrada do historico nao confere com a transicao';
  END IF;
  IF NEW.status = 'pago' THEN
    IF OLD.payment IS NOT NULL OR NEW.payment IS NULL OR NEW.paid_at IS NULL THEN
      RAISE EXCEPTION 'extrato: pagamento so e registrado uma vez, na ida para pago';
    END IF;
  ELSIF NEW.payment IS DISTINCT FROM OLD.payment OR NEW.paid_at IS DISTINCT FROM OLD.paid_at THEN
    RAISE EXCEPTION 'extrato: pagamento so muda na ida para pago';
  END IF;
  IF NEW.status = 'aprovado' THEN
    IF NEW.approved_at IS NULL THEN RAISE EXCEPTION 'extrato: aprovacao sem data'; END IF;
  ELSIF NEW.status = 'contestado' THEN
    IF NEW.approved_at IS NOT NULL OR NEW.approved_by IS NOT NULL THEN RAISE EXCEPTION 'extrato: contestado limpa a aprovacao'; END IF;
  ELSIF NEW.approved_at IS DISTINCT FROM OLD.approved_at OR NEW.approved_by IS DISTINCT FROM OLD.approved_by THEN
    RAISE EXCEPTION 'extrato: aprovacao so muda na ida para aprovado ou contestado';
  END IF;
  INSERT INTO audit_log (tenant_id, user_id, user_name, action, target_type, target_id, details)
  VALUES (NEW.tenant_id, NULLIF(last->>'by', '')::uuid, last->>'byName', 'commission.statement_status_db', 'commission_statement', NEW.id::text,
          jsonb_build_object('from', OLD.status, 'to', NEW.status, 'number', NEW.number));
  RETURN NEW;
END $$;

-- (b) O crm_app nao insere mais extratos nem periodos: o fechamento passa por uma funcao dedicada, que confere a casa
--     do tenant da sessao, recusa periodo ja fechado ou ANTERIOR ao ultimo fechado (sem data retroativa) e grava cada
--     extrato como "pendente" com uma unica entrada de historico.
REVOKE INSERT ON commission_statements, commission_periods FROM crm_app;
REVOKE UPDATE, DELETE ON commission_periods FROM crm_app;

CREATE FUNCTION close_commission_period(p_brand uuid, p_period text, p_closed_at timestamptz, p_closed_by uuid, p_auto boolean, p_statements jsonb)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  s jsonb;
  n int := 0;
BEGIN
  IF t IS NULL OR NOT EXISTS (SELECT 1 FROM brands WHERE id = p_brand AND tenant_id = t) THEN
    RAISE EXCEPTION 'close_commission_period: casa fora do tenant da sessao';
  END IF;
  IF p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'close_commission_period: periodo invalido'; END IF;
  IF to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month' > p_closed_at + interval '14 hours' THEN
    RAISE EXCEPTION 'close_commission_period: o periodo ainda nao terminou';
  END IF;
  IF EXISTS (SELECT 1 FROM commission_periods WHERE brand_id = p_brand AND period >= p_period) THEN
    RAISE EXCEPTION 'close_commission_period: periodo ja fechado ou anterior ao ultimo fechado';
  END IF;
  INSERT INTO commission_periods (tenant_id, brand_id, period, closed_at, closed_by, auto) VALUES (t, p_brand, p_period, p_closed_at, p_closed_by, p_auto);
  FOR s IN SELECT * FROM jsonb_array_elements(coalesce(p_statements, '[]'::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM influencers WHERE id = (s->>'influencerId')::uuid AND brand_id = p_brand AND tenant_id = t) THEN
      RAISE EXCEPTION 'close_commission_period: influenciador fora da casa';
    END IF;
    IF (s->'snapshot'->>'periodo') IS DISTINCT FROM p_period OR (s->'snapshot'->'resumo'->>'total')::numeric IS DISTINCT FROM (s->>'total')::numeric THEN
      RAISE EXCEPTION 'close_commission_period: extrato nao confere com o snapshot';
    END IF;
    INSERT INTO commission_statements (tenant_id, brand_id, influencer_id, period, number, currency, total, snapshot, next_state, hash, closed_at, history)
    VALUES (t, p_brand, (s->>'influencerId')::uuid, p_period, s->>'number', s->>'currency', (s->>'total')::numeric, s->'snapshot', s->'nextState',
            s->>'hash', p_closed_at,
            jsonb_build_array(jsonb_build_object('at', p_closed_at, 'to', 'pendente', 'by', p_closed_by, 'byName', coalesce(s->>'byName', 'sistema'),
                                                 'comment', CASE WHEN p_auto THEN 'fechamento automatico' ELSE 'fechamento' END)));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION close_commission_period(uuid, text, timestamptz, uuid, boolean, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION close_commission_period(uuid, text, timestamptz, uuid, boolean, jsonb) TO crm_app;

-- ---------------------------------------------------------------- F3-6: e-mail unico POR TENANT (sem enumeracao nem reserva)
DROP INDEX IF EXISTS users_email_uq;
CREATE UNIQUE INDEX users_tenant_email_uq ON users (tenant_id, lower(email));
-- Login: todos os usuarios com o e-mail (a senha decide qual; nunca mais de 20).
CREATE FUNCTION auth_users_by_email(p_email text)
RETURNS TABLE (id uuid, tenant_id uuid, password_hash text, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id, u.tenant_id, u.password_hash, u.active FROM users u WHERE lower(u.email) = lower(p_email) ORDER BY u.created_at, u.id LIMIT 20;
$$;
REVOKE ALL ON FUNCTION auth_users_by_email(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_users_by_email(text) TO crm_app;

-- ---------------------------------------------------------------- F3-9: phoneNumberId unico entre contas ativas (todos os tenants)
CREATE UNIQUE INDEX wa_accounts_phone_number_id_uq ON wa_accounts ((cloud->>'phoneNumberId'))
  WHERE provider = 'cloud' AND removed_at IS NULL AND cloud->>'phoneNumberId' IS NOT NULL;

-- ---------------------------------------------------------------- B-5: expiracao por inatividade
ALTER TABLE sessions ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT now();
CREATE FUNCTION auth_session_active(p_token_hash text, p_idle_minutes int)
RETURNS TABLE (session_id uuid, user_id uuid, tenant_id uuid, expires_at timestamptz, last_seen_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id, s.user_id, s.tenant_id, s.expires_at, s.last_seen_at FROM sessions s
  JOIN users u ON u.id = s.user_id AND u.active
  WHERE s.token_hash = p_token_hash AND s.expires_at > now()
    AND (p_idle_minutes <= 0 OR s.last_seen_at > now() - make_interval(mins => p_idle_minutes)) LIMIT 1;
$$;
REVOKE ALL ON FUNCTION auth_session_active(text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_session_active(text, int) TO crm_app;
