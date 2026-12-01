-- Gamificação com orçamento, holdout determinístico e isolamento por casa.
ALTER TABLE players
  ADD COLUMN IF NOT EXISTS responsible_pause_active boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS responsible_pause_until timestamptz,
  ADD COLUMN IF NOT EXISTS responsible_pause_at timestamptz,
  ADD COLUMN IF NOT EXISTS deposit_limit_active boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deposit_limit_at timestamptz;

CREATE TABLE gamification_mechanics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('challenge','levels','coins','shop','tournament','roulette')),
  title jsonb NOT NULL,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  total_budget numeric(20,8) NOT NULL DEFAULT 0 CHECK (total_budget >= 0),
  player_budget numeric(20,8) NOT NULL DEFAULT 0 CHECK (player_budget >= 0),
  control_pct numeric(5,2) NOT NULL DEFAULT 10 CHECK (control_pct BETWEEN 0 AND 50),
  active boolean NOT NULL DEFAULT false,
  deposit_reward_enabled boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at > starts_at),
  CHECK (player_budget <= total_budget),
  UNIQUE (tenant_id, id)
);
CREATE INDEX gamification_mechanics_brand_idx ON gamification_mechanics (tenant_id,brand_id,kind,active);

CREATE TABLE gamification_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  mechanic_id uuid NOT NULL REFERENCES gamification_mechanics(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  arm text NOT NULL CHECK (arm IN ('treated','control')),
  progress numeric(20,8) NOT NULL DEFAULT 0 CHECK (progress >= 0),
  score numeric(20,8) NOT NULL DEFAULT 0 CHECK (score >= 0),
  spent numeric(20,8) NOT NULL DEFAULT 0 CHECK (spent >= 0),
  real_cost numeric(20,8) NOT NULL DEFAULT 0 CHECK (real_cost >= 0),
  participation_seconds integer NOT NULL DEFAULT 0 CHECK (participation_seconds >= 0),
  daily_key date NOT NULL DEFAULT current_date,
  spins_today integer NOT NULL DEFAULT 0 CHECK (spins_today >= 0),
  blocked_reason text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mechanic_id, player_id)
);
CREATE INDEX gamification_ranking_idx ON gamification_participants (tenant_id, brand_id, mechanic_id, score DESC, created_at);

CREATE TABLE gamification_coin_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  mechanic_id uuid REFERENCES gamification_mechanics(id) ON DELETE SET NULL,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  unit text NOT NULL DEFAULT 'coin' CHECK (unit IN ('coin','point')),
  amount numeric(20,8) NOT NULL CHECK (amount <> 0),
  reason text NOT NULL CHECK (reason IN ('challenge','coins','level','tournament','roulette','purchase','gift','expiry','adjustment')),
  reference text,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, reference)
);
CREATE INDEX gamification_coin_balance_idx ON gamification_coin_ledger (tenant_id, brand_id, player_id, expires_at);

CREATE TABLE gamification_shop_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  mechanic_id uuid NOT NULL REFERENCES gamification_mechanics(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  item_id text NOT NULL,
  idempotency_key uuid NOT NULL,
  coins_spent numeric(20,8) NOT NULL CHECK (coins_spent > 0),
  reward jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','fulfilled')),
  fulfillment_ref text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gamification_shop_limits_idx ON gamification_shop_orders (tenant_id, mechanic_id, player_id, item_id);
CREATE UNIQUE INDEX gamification_shop_idempotency_idx ON gamification_shop_orders (tenant_id,idempotency_key);

CREATE TABLE gamification_event_receipts (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  mechanic_id uuid NOT NULL REFERENCES gamification_mechanics(id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  event_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, mechanic_id, event_id)
);

ALTER TABLE gamification_mechanics ENABLE ROW LEVEL SECURITY;
ALTER TABLE gamification_mechanics FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gamification_mechanics USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
ALTER TABLE gamification_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE gamification_participants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gamification_participants USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
ALTER TABLE gamification_coin_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE gamification_coin_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gamification_coin_ledger USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
ALTER TABLE gamification_shop_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE gamification_shop_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gamification_shop_orders USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
ALTER TABLE gamification_event_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE gamification_event_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON gamification_event_receipts USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON gamification_mechanics, gamification_participants, gamification_coin_ledger, gamification_shop_orders, gamification_event_receipts TO crm_app;
