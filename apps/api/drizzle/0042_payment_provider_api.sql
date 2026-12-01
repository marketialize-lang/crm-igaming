ALTER TABLE fin_provider_mappings
  ADD COLUMN webhook_secret_enc text,
  ADD COLUMN api_secret_enc text,
  ADD COLUMN api_auth_header text NOT NULL DEFAULT 'authorization',
  ADD COLUMN poll_url text,
  ADD COLUMN poll_interval_seconds integer NOT NULL DEFAULT 300 CHECK (poll_interval_seconds BETWEEN 60 AND 86400),
  ADD COLUMN adapter_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN last_polled_at timestamptz;
ALTER TABLE fin_provider_mappings ADD COLUMN webhook_id uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX fin_provider_mappings_webhook_id_idx ON fin_provider_mappings(webhook_id);

ALTER TABLE fin_provider_recon_items DROP CONSTRAINT fin_provider_recon_items_issue_check;
ALTER TABLE fin_provider_recon_items ADD CONSTRAINT fin_provider_recon_items_issue_check
  CHECK (issue IN ('unmatched_crm','unmatched_statement','duplicate','amount_difference','fee_difference','fx_difference','payout_pending','out_of_order'));

CREATE TABLE fin_provider_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  mapping_id uuid NOT NULL REFERENCES fin_provider_mappings(id) ON DELETE CASCADE,
  event_id text NOT NULL,
  provider_transaction_id text,
  occurred_at timestamptz,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mapping_id, event_id)
);
ALTER TABLE fin_provider_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin_provider_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fin_provider_events
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON fin_provider_events TO crm_app;
CREATE FUNCTION provider_mapping_by_webhook(p_id uuid)
RETURNS TABLE (tenant_id uuid, mapping_id uuid, secret_enc text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT m.tenant_id, m.id, m.webhook_secret_enc FROM public.fin_provider_mappings m WHERE m.webhook_id = p_id AND m.webhook_secret_enc IS NOT NULL
$$;
REVOKE ALL ON FUNCTION provider_mapping_by_webhook(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION provider_mapping_by_webhook(uuid) TO crm_app;
CREATE FUNCTION provider_mappings_due()
RETURNS TABLE (tenant_id uuid, id uuid, poll_url text, provider text, adapter_config jsonb, api_secret_enc text, api_auth_header text)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT m.tenant_id, m.id, m.poll_url, m.provider, m.adapter_config, m.api_secret_enc, m.api_auth_header
  FROM public.fin_provider_mappings m
  WHERE m.poll_url IS NOT NULL AND (m.last_polled_at IS NULL OR m.last_polled_at < now() - make_interval(secs => m.poll_interval_seconds))
  ORDER BY m.last_polled_at NULLS FIRST LIMIT 100
$$;
REVOKE ALL ON FUNCTION provider_mappings_due() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION provider_mappings_due() TO crm_app;
