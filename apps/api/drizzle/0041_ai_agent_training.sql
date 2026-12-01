-- T36: regras personalizáveis por casa para todos os agentes.
CREATE TABLE ai_brand_agent_rules (
  tenant_id uuid NOT NULL,
  brand_id uuid NOT NULL,
  tone text NOT NULL DEFAULT '',
  brand_name text NOT NULL DEFAULT '',
  support_hours text NOT NULL DEFAULT '',
  withdrawal_policy text NOT NULL DEFAULT '',
  bonus_policy text NOT NULL DEFAULT '',
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, brand_id),
  FOREIGN KEY (tenant_id, brand_id) REFERENCES brands(tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE ai_brand_agent_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_brand_agent_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_brand_agent_rules
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON ai_brand_agent_rules TO crm_app;

CREATE TABLE ai_agent_health_checks (
  tenant_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  result jsonb NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, agent_id),
  FOREIGN KEY (tenant_id, agent_id) REFERENCES ai_agents(tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE ai_agent_health_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_agent_health_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_agent_health_checks
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON ai_agent_health_checks TO crm_app;
