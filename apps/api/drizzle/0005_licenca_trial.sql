-- 0005_licenca_trial — licenca offline (Ed25519) da instalacao e teste gratis de 7 dias na instancia hospedada.

-- ID unico desta instalacao (vai dentro da licenca assinada pelo vendedor). Uma linha so.
CREATE TABLE installation (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  singleton  boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO installation DEFAULT VALUES;

-- Licenca instalada (texto assinado). Vale para a instalacao inteira (nao e dado de tenant).
CREATE TABLE license (
  singleton   boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  key         text NOT NULL,
  uploaded_by uuid,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

-- Plano do tenant na instancia hospedada (teste gratis).
ALTER TABLE tenants
  ADD COLUMN plan          text NOT NULL DEFAULT 'licensed' CHECK (plan IN ('licensed','trial')),
  ADD COLUMN trial_ends_at timestamptz,
  ADD COLUMN purge_after   timestamptz,
  ADD COLUMN created_via   text NOT NULL DEFAULT 'install' CHECK (created_via IN ('install','signup','seed'));

-- Casa de demonstracao (sem licenca): limite de jogadores e sem WhatsApp real.
ALTER TABLE brands ADD COLUMN is_demo boolean NOT NULL DEFAULT false;

-- Cadastros do teste gratis (pendentes de verificacao de e-mail) e controle de abuso.
CREATE TABLE signups (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  email_domain  text NOT NULL,
  ip            text,
  data_enc      text NOT NULL,        -- dados do cadastro (empresa, senha ja com hash, pais, moeda...) criptografados
  code_hash     text NOT NULL,
  attempts      int NOT NULL DEFAULT 0,
  expires_at    timestamptz NOT NULL,
  verified_at   timestamptz,
  tenant_id     uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX signups_email_idx ON signups (email, created_at);
CREATE INDEX signups_ip_idx ON signups (ip, created_at);
CREATE INDEX signups_domain_idx ON signups (email_domain, created_at);

-- Sem RLS (nao pertencem a um tenant): so a aplicacao, por funcoes e consultas da camada de cadastro.
GRANT SELECT ON installation TO crm_app;
GRANT SELECT, INSERT, UPDATE ON license TO crm_app;
GRANT SELECT, INSERT, UPDATE ON signups TO crm_app;

-- Criacao do tenant do teste gratis (crm_app nao insere tenants diretamente).
CREATE FUNCTION create_trial_tenant(p_name text, p_base_currency text, p_trial_days int, p_grace_days int)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t uuid;
BEGIN
  IF p_trial_days < 1 OR p_trial_days > 30 OR p_grace_days < 0 OR p_grace_days > 30 THEN
    RAISE EXCEPTION 'prazo de teste invalido';
  END IF;
  INSERT INTO tenants (name, base_currency, plan, trial_ends_at, purge_after, created_via)
  VALUES (p_name, p_base_currency, 'trial', now() + make_interval(days => p_trial_days),
          now() + make_interval(days => p_trial_days + p_grace_days), 'signup')
  RETURNING id INTO t;
  RETURN t;
END $$;
REVOKE ALL ON FUNCTION create_trial_tenant(text, text, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_trial_tenant(text, text, int, int) TO crm_app;

-- Exclusao automatica (LGPD/GDPR) do teste vencido: so apaga tenant de TESTE cujo prazo de carencia ja passou.
CREATE FUNCTION purge_expired_trials()
RETURNS SETOF uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN QUERY
    DELETE FROM tenants WHERE plan = 'trial' AND purge_after IS NOT NULL AND purge_after < now() RETURNING id;
END $$;
REVOKE ALL ON FUNCTION purge_expired_trials() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_expired_trials() TO crm_app;

-- Plano do tenant (lido sem RLS no guard de plano, antes de abrir a transacao do tenant).
CREATE FUNCTION tenant_plan(p_tenant uuid)
RETURNS TABLE (plan text, trial_ends_at timestamptz, purge_after timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT plan, trial_ends_at, purge_after FROM tenants WHERE id = p_tenant;
$$;
REVOKE ALL ON FUNCTION tenant_plan(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tenant_plan(uuid) TO crm_app;
