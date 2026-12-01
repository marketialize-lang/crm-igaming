-- T42: recomendacoes e aprovacoes humanas auditadas.
CREATE TABLE next_best_action_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('message','offer','vip_call')),
  channel text NOT NULL CHECK (channel IN ('whatsapp','sms','email','webpush','popup')),
  expected_incremental_profit numeric(20,8) NOT NULL,
  cost numeric(20,8) NOT NULL CHECK (cost >= 0),
  currency text NOT NULL,
  reason_code text NOT NULL,
  reason_params jsonb NOT NULL DEFAULT '{}',
  reason text NOT NULL,
  evidence jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_by uuid NOT NULL REFERENCES users(id),
  decided_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
CREATE INDEX next_best_action_approvals_queue_idx ON next_best_action_approvals (tenant_id, status, created_at DESC);
ALTER TABLE next_best_action_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE next_best_action_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON next_best_action_approvals
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON next_best_action_approvals TO crm_app;
