-- T50: additive S2S postback and read-only database integrations.
CREATE TABLE postback_configs (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid PRIMARY KEY REFERENCES brands(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  token_enc text NOT NULL,
  secret_enc text,
  signature_required boolean NOT NULL DEFAULT false,
  allowed_ips text[] NOT NULL DEFAULT '{}',
  mappings jsonb NOT NULL DEFAULT '{}',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE database_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  driver text NOT NULL CHECK (driver IN ('postgres','mysql','sqlserver')),
  host text NOT NULL CHECK (length(host) BETWEEN 1 AND 253),
  port integer NOT NULL CHECK (port BETWEEN 1 AND 65535),
  database_name text NOT NULL CHECK (length(database_name) BETWEEN 1 AND 128),
  schema_name text NOT NULL DEFAULT 'public' CHECK (length(schema_name) BETWEEN 1 AND 128),
  table_name text NOT NULL CHECK (length(table_name) BETWEEN 1 AND 128),
  user_name text NOT NULL CHECK (length(user_name) BETWEEN 1 AND 128),
  password_enc text NOT NULL,
  tls boolean NOT NULL DEFAULT true,
  event_type text NOT NULL CHECK (event_type IN ('registration','deposit','withdrawal','bet','bonus')),
  field_map jsonb NOT NULL DEFAULT '{}',
  cursor_field text NOT NULL,
  cursor_value text,
  interval_seconds integer NOT NULL DEFAULT 60 CHECK (interval_seconds BETWEEN 60 AND 86400),
  active boolean NOT NULL DEFAULT false,
  next_run_at timestamptz,
  last_run_at timestamptz,
  last_status text,
  last_error text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX database_integrations_brand_idx ON database_integrations (tenant_id,brand_id,created_at DESC);
CREATE INDEX database_integrations_due_idx ON database_integrations (next_run_at) WHERE active;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['postback_configs','database_integrations'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
  END LOOP;
END $$;
-- A função de agendamento roda como crm_owner; o app recebe somente IDs e depois lê cada configuração sob RLS do tenant.
CREATE POLICY database_integration_worker ON database_integrations TO crm_owner USING (true) WITH CHECK (true);

CREATE FUNCTION claim_database_integrations()
RETURNS TABLE (id uuid,tenant_id uuid,brand_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE row_id uuid;
BEGIN
  FOR row_id IN SELECT d.id FROM public.database_integrations d WHERE d.active AND d.next_run_at<=now() ORDER BY d.next_run_at LIMIT 10 FOR UPDATE SKIP LOCKED
  LOOP
    RETURN QUERY UPDATE public.database_integrations d SET next_run_at=now()+make_interval(secs=>d.interval_seconds),last_run_at=now(),last_status='running',last_error=NULL,updated_at=now()
      WHERE d.id=row_id RETURNING d.id,d.tenant_id,d.brand_id;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION claim_database_integrations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_database_integrations() TO crm_app;
