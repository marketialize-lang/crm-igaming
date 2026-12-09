-- Convites de teste criados exclusivamente pela Central do Proprietario.
-- Mantem signups como registro comercial global (fora de um tenant), igual aos cadastros antigos.
ALTER TABLE signups
  ADD COLUMN origin text NOT NULL DEFAULT 'public' CHECK (origin IN ('public', 'owner_invite')),
  ADD COLUMN trial_days int CHECK (trial_days BETWEEN 1 AND 60);

ALTER TABLE tenants DROP CONSTRAINT tenants_created_via_check;
ALTER TABLE tenants ADD CONSTRAINT tenants_created_via_check
  CHECK (created_via IN ('install', 'signup', 'seed', 'owner_invite'));

-- Funcao separada para que a rota publica antiga continue limitada pelo seu prazo historico.
CREATE FUNCTION create_owner_trial_tenant(p_name text, p_base_currency text, p_trial_days int, p_grace_days int)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t uuid;
BEGIN
  IF p_trial_days < 1 OR p_trial_days > 60 OR p_grace_days < 0 OR p_grace_days > 30 THEN
    RAISE EXCEPTION 'prazo de teste invalido';
  END IF;
  INSERT INTO tenants (name, base_currency, plan, trial_ends_at, purge_after, created_via)
  VALUES (p_name, p_base_currency, 'trial', now() + make_interval(days => p_trial_days),
          now() + make_interval(days => p_trial_days + p_grace_days), 'owner_invite')
  RETURNING id INTO t;
  RETURN t;
END $$;
REVOKE ALL ON FUNCTION create_owner_trial_tenant(text, text, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_owner_trial_tenant(text, text, int, int) TO crm_app;
