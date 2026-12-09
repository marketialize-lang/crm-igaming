-- Expira somente tenants de avaliacao criados pela Central do Proprietario.
-- A rotina antiga continua disponivel para instalacoes que usavam o fluxo hospedado legado.
CREATE FUNCTION purge_expired_owner_trials()
RETURNS SETOF uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r uuid;
BEGIN
  FOR r IN
    DELETE FROM tenants t
    WHERE t.plan = 'trial'
      AND t.created_via = 'owner_invite'
      AND t.purge_after IS NOT NULL
      AND t.purge_after < now()
      AND EXISTS (
        SELECT 1 FROM signups s
        WHERE s.tenant_id = t.id AND s.origin = 'owner_invite'
      )
    RETURNING t.id
  LOOP
    UPDATE signups SET purged_at = now()
      WHERE tenant_id = r AND origin = 'owner_invite' AND purged_at IS NULL;
    RETURN NEXT r;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION purge_expired_owner_trials() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_expired_owner_trials() TO crm_app;

-- A limpeza legada do worker só pode apagar tenants criados pelo antigo cadastro público.
-- Convites da Central são apagados exclusivamente por purge_expired_owner_trials().
CREATE OR REPLACE FUNCTION purge_expired_trials()
RETURNS SETOF uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r uuid;
BEGIN
  FOR r IN
    DELETE FROM tenants t
    WHERE t.plan = 'trial'
      AND t.created_via = 'signup'
      AND t.purge_after IS NOT NULL
      AND t.purge_after < now()
    RETURNING t.id
  LOOP
    UPDATE signups SET purged_at = now()
      WHERE tenant_id = r AND origin = 'public' AND purged_at IS NULL;
    RETURN NEXT r;
  END LOOP;
END $$;
