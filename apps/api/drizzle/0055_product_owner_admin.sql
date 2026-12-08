-- 0055_product_owner_admin: registro comercial privado, separado dos dados operacionais dos clientes.
CREATE TABLE product_owner_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  trial_signup_id uuid REFERENCES signups(id) ON DELETE SET NULL,
  company_name text NOT NULL CHECK (length(trim(company_name)) BETWEEN 2 AND 120),
  customer_name text NOT NULL CHECK (length(trim(customer_name)) BETWEEN 2 AND 120),
  country varchar(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  currency varchar(3),
  amount numeric(18,2) CHECK (amount IS NULL OR amount > 0),
  payment_status text NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending','confirmed','refunded')),
  payment_reference text CHECK (payment_reference IS NULL OR length(payment_reference) <= 120),
  payment_confirmed_at timestamptz,
  license_status text NOT NULL DEFAULT 'pending' CHECK (license_status IN ('pending','issued','delivered','installed')),
  license_issued_at timestamptz,
  license_delivered_at timestamptz,
  installation_confirmed_at timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  CHECK (payment_status <> 'confirmed' OR (amount IS NOT NULL AND currency IS NOT NULL AND payment_reference IS NOT NULL AND payment_confirmed_at IS NOT NULL)),
  CHECK (license_status = 'pending' OR payment_status = 'confirmed'),
  CHECK (license_status NOT IN ('issued','delivered','installed') OR license_issued_at IS NOT NULL),
  CHECK (license_status NOT IN ('delivered','installed') OR license_delivered_at IS NOT NULL),
  CHECK (license_status <> 'installed' OR installation_confirmed_at IS NOT NULL)
);
CREATE INDEX product_owner_sales_tenant_created_idx ON product_owner_sales (tenant_id, created_at DESC);
CREATE INDEX product_owner_sales_tenant_payment_idx ON product_owner_sales (tenant_id, payment_confirmed_at DESC) WHERE payment_status = 'confirmed';
CREATE INDEX product_owner_sales_tenant_country_idx ON product_owner_sales (tenant_id, country, created_at DESC);

ALTER TABLE product_owner_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_owner_sales FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_owner_sales
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON product_owner_sales TO crm_app;

CREATE TABLE product_owner_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id uuid REFERENCES product_owner_sales(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('sale_registered','payment_confirmed','license_issued','license_delivered','installation_confirmed','payment_refunded')),
  country varchar(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid NOT NULL
);
CREATE INDEX product_owner_events_tenant_time_idx ON product_owner_events (tenant_id, occurred_at DESC);
CREATE INDEX product_owner_events_tenant_country_idx ON product_owner_events (tenant_id, country, occurred_at DESC);

ALTER TABLE product_owner_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_owner_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_owner_events
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT ON product_owner_events TO crm_app;
