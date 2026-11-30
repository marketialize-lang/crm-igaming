-- Link somente leitura. A chave de consulta é o hash SHA-256 do token.
ALTER TABLE influencers ADD UNIQUE (tenant_id, id);

CREATE TABLE influencer_statement_links (
  tenant_id uuid NOT NULL,
  influencer_id uuid PRIMARY KEY,
  token_hash bytea NOT NULL CHECK (octet_length(token_hash) = 32),
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (tenant_id, influencer_id) REFERENCES influencers(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, token_hash)
);

ALTER TABLE influencer_statement_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE influencer_statement_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON influencer_statement_links
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON influencer_statement_links TO crm_app;
