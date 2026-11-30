CREATE TABLE ai_campaign_drafts (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'webpush', 'popup', 'whatsapp')),
  variants jsonb NOT NULL,
  autonomy text NOT NULL CHECK (autonomy IN ('sugerir', 'aprovar')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_by uuid NOT NULL,
  decided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  FOREIGN KEY (tenant_id, brand_id) REFERENCES brands(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, agent_id) REFERENCES ai_agents(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ai_campaign_drafts_pending ON ai_campaign_drafts (tenant_id, brand_id, created_at DESC) WHERE status = 'pending';

CREATE TABLE ai_brand_visuals (
  tenant_id uuid NOT NULL,
  brand_id uuid PRIMARY KEY,
  colors text[] NOT NULL,
  logo_png bytea CHECK (octet_length(logo_png) <= 200000),
  FOREIGN KEY (tenant_id, brand_id) REFERENCES brands(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE ai_media_assets (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  ratio text NOT NULL CHECK (ratio IN ('1:1', '4:5', '9:16', '16:9')),
  purpose text NOT NULL CHECK (purpose IN ('bonus', 'campaign', 'popup', 'post')),
  png bytea NOT NULL CHECK (octet_length(png) BETWEEN 1 AND 550000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, brand_id) REFERENCES brands(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, agent_id) REFERENCES ai_agents(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ai_media_by_brand ON ai_media_assets (tenant_id, brand_id, created_at DESC);

CREATE TABLE ai_operation_tasks (
  tenant_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('queue', 'deposits', 'withdrawals', 'events')),
  day date NOT NULL,
  evidence int NOT NULL CHECK (evidence > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  UNIQUE (tenant_id, brand_id, day, kind),
  FOREIGN KEY (tenant_id, brand_id) REFERENCES brands(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, agent_id) REFERENCES ai_agents(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE channel_messages ADD COLUMN ai_media_id uuid REFERENCES ai_media_assets(id) ON DELETE SET NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_campaign_drafts','ai_brand_visuals','ai_media_assets','ai_operation_tasks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON ai_campaign_drafts, ai_brand_visuals, ai_operation_tasks TO crm_app;
GRANT SELECT, INSERT ON ai_media_assets TO crm_app;
