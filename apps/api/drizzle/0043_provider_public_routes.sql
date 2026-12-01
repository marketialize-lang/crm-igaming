-- Webhooks/polling precisam descobrir o tenant antes de acessar a tabela de mapeamentos, que FORCE RLS protege.
-- Tabelas de rota guardam apenas IDs e agendamento. ENABLE sem FORCE permite o lookup pelas funções abaixo como crm_owner;
-- crm_app continua sujeito à tenant_isolation. Mesmo padrão de sms_webhook_routes/pocket_channels.
CREATE TABLE fin_provider_webhook_routes (
  webhook_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  mapping_id uuid NOT NULL UNIQUE REFERENCES fin_provider_mappings(id) ON DELETE CASCADE
);
ALTER TABLE fin_provider_webhook_routes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fin_provider_webhook_routes
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON fin_provider_webhook_routes TO crm_app;

CREATE TABLE fin_provider_poll_routes (
  mapping_id uuid PRIMARY KEY REFERENCES fin_provider_mappings(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  poll_interval_seconds integer NOT NULL CHECK (poll_interval_seconds BETWEEN 60 AND 86400),
  last_polled_at timestamptz
);
ALTER TABLE fin_provider_poll_routes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fin_provider_poll_routes
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON fin_provider_poll_routes TO crm_app;

DROP FUNCTION provider_mapping_by_webhook(uuid);
CREATE FUNCTION provider_mapping_by_webhook(p_id uuid)
RETURNS TABLE (tenant_id uuid, mapping_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT r.tenant_id, r.mapping_id FROM public.fin_provider_webhook_routes r WHERE r.webhook_id = p_id
$$;
REVOKE ALL ON FUNCTION provider_mapping_by_webhook(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION provider_mapping_by_webhook(uuid) TO crm_app;

DROP FUNCTION provider_mappings_due();
CREATE FUNCTION provider_mappings_due()
RETURNS TABLE (tenant_id uuid, id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT r.tenant_id, r.mapping_id FROM public.fin_provider_poll_routes r
  WHERE r.last_polled_at IS NULL OR r.last_polled_at < now() - make_interval(secs => r.poll_interval_seconds)
  ORDER BY r.last_polled_at NULLS FIRST LIMIT 100
$$;
REVOKE ALL ON FUNCTION provider_mappings_due() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION provider_mappings_due() TO crm_app;
