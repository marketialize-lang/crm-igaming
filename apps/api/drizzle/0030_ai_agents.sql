ALTER TABLE brands ADD UNIQUE (tenant_id, id);

CREATE TABLE ai_agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  current_version int NOT NULL DEFAULT 1,
  enabled boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id)
);

CREATE TABLE ai_agent_versions (
  tenant_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  version int NOT NULL CHECK (version > 0),
  name text NOT NULL,
  kind text NOT NULL,
  model text,
  instructions text NOT NULL,
  tools text[] NOT NULL,
  channels text[] NOT NULL,
  languages text[] NOT NULL,
  autonomy text NOT NULL CHECK (autonomy IN ('sugerir', 'aprovar')),
  daily_tokens bigint NOT NULL CHECK (daily_tokens > 0),
  monthly_tokens bigint NOT NULL CHECK (monthly_tokens >= daily_tokens),
  created_by uuid NOT NULL,
  settings_enabled boolean NOT NULL,
  settings_brands uuid[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, agent_id, version),
  FOREIGN KEY (tenant_id, agent_id) REFERENCES ai_agents(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE ai_agent_brands (
  tenant_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  brand_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, agent_id, brand_id),
  FOREIGN KEY (tenant_id, agent_id) REFERENCES ai_agents(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, brand_id) REFERENCES brands(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE ai_knowledge_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  brand_id uuid NOT NULL,
  language text NOT NULL,
  title text NOT NULL,
  answer text NOT NULL,
  approved boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, brand_id) REFERENCES brands(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ai_knowledge_by_scope ON ai_knowledge_entries (tenant_id, brand_id, language, approved);

CREATE TABLE ai_support_handoffs (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES wa_conversations(id) ON DELETE CASCADE,
  message_id bigint NOT NULL REFERENCES inbound_messages(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, conversation_id, message_id)
);

ALTER TABLE ai_token_reservations ADD COLUMN agent_id uuid;
ALTER TABLE ai_usage ADD COLUMN agent_version int;
CREATE INDEX ai_usage_agent_date ON ai_usage (tenant_id, agent_id, created_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_agents','ai_agent_versions','ai_agent_brands','ai_knowledge_entries','ai_support_handoffs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON ai_agents, ai_knowledge_entries TO crm_app;
GRANT SELECT, INSERT ON ai_agent_versions, ai_support_handoffs TO crm_app;
GRANT SELECT, INSERT, DELETE ON ai_agent_brands TO crm_app;
