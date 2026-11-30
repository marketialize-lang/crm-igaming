-- T18 · Supervisor de agentes: pausa geral de todos os agentes da IA (o histórico e as configurações ficam intactos).
ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS agents_paused_at timestamptz;
ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS agents_paused_by uuid;
CREATE INDEX IF NOT EXISTS ai_usage_agent_idx ON ai_usage (tenant_id, agent_id, created_at);
