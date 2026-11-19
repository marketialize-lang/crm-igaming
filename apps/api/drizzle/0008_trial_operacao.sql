-- 0008_trial_operacao — operacao do teste gratis (docs/OPERACAO-TRIAL.md §8): alimentador, janitor e painel do vendedor.

-- Registro minimo do lead (fica depois da exclusao do tenant) + controle idempotente do janitor.
ALTER TABLE signups
  ADD COLUMN company           text,
  ADD COLUMN contact_name      text,
  ADD COLUMN country           text,
  ADD COLUMN locale            text,
  ADD COLUMN starter           text,
  ADD COLUMN reminder_d5_at    timestamptz,
  ADD COLUMN reminder_d6_at    timestamptz,
  ADD COLUMN expired_at        timestamptz,
  ADD COLUMN revoked_key_ids   uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN extended_days     int NOT NULL DEFAULT 0,
  ADD COLUMN purged_at         timestamptz;
CREATE INDEX signups_tenant_idx ON signups (tenant_id);

-- Casa com dados de exemplo (alimentada pelo trial-feeder).
ALTER TABLE brands
  ADD COLUMN sample_data   boolean NOT NULL DEFAULT false,
  ADD COLUMN sample_seeded boolean NOT NULL DEFAULT false;

-- Testes gratis existentes (o agendador/alimentador/painel do vendedor nao sabem o tenant antes).
CREATE FUNCTION trial_tenants()
RETURNS TABLE (id uuid, name text, trial_ends_at timestamptz, purge_after timestamptz, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id, name, trial_ends_at, purge_after, created_at FROM tenants WHERE plan = 'trial' ORDER BY created_at;
$$;

-- "+N dias": estende a partir do maior entre o fim atual e agora; a carencia acompanha.
CREATE FUNCTION extend_trial(p_tenant uuid, p_days int)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t timestamptz; grace interval;
BEGIN
  IF p_days < 1 OR p_days > 60 THEN RAISE EXCEPTION 'dias invalidos'; END IF;
  SELECT coalesce(purge_after - trial_ends_at, interval '7 days') INTO grace FROM tenants WHERE id = p_tenant AND plan = 'trial';
  IF grace IS NULL THEN RETURN NULL; END IF;
  UPDATE tenants SET trial_ends_at = greatest(trial_ends_at, now()) + make_interval(days => p_days)
   WHERE id = p_tenant AND plan = 'trial' RETURNING trial_ends_at INTO t;
  UPDATE tenants SET purge_after = t + grace WHERE id = p_tenant;
  UPDATE signups SET extended_days = extended_days + p_days, reminder_d5_at = NULL, reminder_d6_at = NULL, expired_at = NULL
   WHERE tenant_id = p_tenant;
  RETURN t;
END $$;

-- "Apagar agora" (pedido do interessado / LGPD). So tenant de TESTE.
CREATE FUNCTION purge_trial(p_tenant uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  DELETE FROM tenants WHERE id = p_tenant AND plan = 'trial';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN UPDATE signups SET purged_at = now() WHERE tenant_id = p_tenant AND purged_at IS NULL; END IF;
  RETURN n > 0;
END $$;

-- Exclusao automatica agora tambem marca o lead como apagado.
CREATE OR REPLACE FUNCTION purge_expired_trials()
RETURNS SETOF uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r uuid;
BEGIN
  FOR r IN DELETE FROM tenants WHERE plan = 'trial' AND purge_after IS NOT NULL AND purge_after < now() RETURNING id LOOP
    UPDATE signups SET purged_at = now() WHERE tenant_id = r AND purged_at IS NULL;
    RETURN NEXT r;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION trial_tenants(), extend_trial(uuid, int), purge_trial(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION trial_tenants(), extend_trial(uuid, int), purge_trial(uuid) TO crm_app;
