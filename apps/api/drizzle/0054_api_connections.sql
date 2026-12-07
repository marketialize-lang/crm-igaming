-- T61: outbound API readers. Profiles and credentials stay encrypted on this installation.
CREATE TABLE api_connections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
 name text NOT NULL, config_enc text NOT NULL, credential_enc text,
 start_at timestamptz NOT NULL, end_at timestamptz, synced_until timestamptz,
 interval_seconds integer NOT NULL DEFAULT 60 CHECK (interval_seconds BETWEEN 60 AND 3600),
 active boolean NOT NULL DEFAULT false, next_run_at timestamptz NOT NULL DEFAULT now(),
 lease_token uuid, lease_until timestamptz, last_run_at timestamptz,
 last_status text, last_result jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (end_at IS NULL OR end_at > start_at)
);
ALTER TABLE api_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_connections FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON api_connections
 USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
CREATE POLICY api_connection_worker ON api_connections TO crm_owner USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE,DELETE ON api_connections TO crm_app;
CREATE INDEX api_connections_due ON api_connections(next_run_at) WHERE active;
CREATE FUNCTION due_api_connections() RETURNS TABLE(id uuid,tenant_id uuid,brand_id uuid)
 LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
 SELECT c.id,c.tenant_id,c.brand_id FROM api_connections c WHERE active AND next_run_at<=now()
 AND (lease_until IS NULL OR lease_until<now()) ORDER BY next_run_at LIMIT 10
$$;
REVOKE ALL ON FUNCTION due_api_connections() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION due_api_connections() TO crm_app;
ALTER TABLE api_connections ADD COLUMN continuation jsonb;
ALTER TABLE api_connections ADD COLUMN live_after timestamptz;
ALTER TABLE api_connections ADD COLUMN follow_live boolean NOT NULL DEFAULT true;
CREATE TABLE api_connection_events (
 tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
 connection_id uuid NOT NULL REFERENCES api_connections(id) ON DELETE CASCADE,
 event_id text NOT NULL,
 route_name text NOT NULL,
 PRIMARY KEY(connection_id,event_id)
);
ALTER TABLE api_connection_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_connection_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON api_connection_events
 USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid)
 WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT,INSERT,DELETE ON api_connection_events TO crm_app;
