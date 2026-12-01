-- Missões gratuitas por casa. Controle, limites e concessões são isolados por tenant.
CREATE TABLE free_missions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  title jsonb NOT NULL,
  description jsonb NOT NULL DEFAULT '{}'::jsonb,
  task text NOT NULL CHECK (task IN ('secure_account','verify_contact','read_rg','first_deposit')),
  first_deposit_allowed boolean NOT NULL DEFAULT false,
  bonus_id uuid NOT NULL REFERENCES bonus_catalog(id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  total_budget numeric(20,8) NOT NULL CHECK (total_budget >= 0),
  player_budget numeric(20,8) NOT NULL CHECK (player_budget >= 0),
  max_grants integer NOT NULL CHECK (max_grants > 0),
  control_pct numeric(5,2) NOT NULL DEFAULT 10 CHECK (control_pct BETWEEN 0 AND 50),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (player_budget <= total_budget),
  UNIQUE (tenant_id, id)
);
CREATE INDEX free_missions_brand_period_idx ON free_missions (tenant_id, brand_id, starts_at, ends_at) WHERE active;

CREATE TABLE free_mission_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  mission_id uuid NOT NULL REFERENCES free_missions(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  arm text NOT NULL CHECK (arm IN ('treated','control')),
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started','completed','granted','blocked')),
  blocked_reason text,
  bonus_grant_id text,
  granted_amount numeric(20,8),
  completed_at timestamptz,
  granted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mission_id, player_id),
  UNIQUE (tenant_id, bonus_grant_id)
);
CREATE INDEX free_mission_entries_report_idx ON free_mission_entries (tenant_id, brand_id, mission_id, status, arm);

ALTER TABLE free_missions ENABLE ROW LEVEL SECURITY;
ALTER TABLE free_missions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON free_missions
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE free_mission_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE free_mission_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON free_mission_entries
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON free_missions, free_mission_entries TO crm_app;
