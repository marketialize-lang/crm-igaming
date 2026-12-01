-- T38: preferências e deduplicação de relatórios de lucro líquido por usuário.
CREATE TABLE profit_report_preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  frequencies text[] NOT NULL DEFAULT ARRAY['daily']::text[] CHECK (frequencies <@ ARRAY['daily','weekly','monthly']::text[] AND cardinality(frequencies) > 0),
  channels text[] NOT NULL DEFAULT ARRAY['telegram']::text[] CHECK (channels <@ ARRAY['telegram','whatsapp','email']::text[] AND cardinality(channels) > 0),
  locale text CHECK (locale IS NULL OR locale IN ('pt-BR','en','zh-CN','es')),
  hour smallint NOT NULL DEFAULT 9 CHECK (hour BETWEEN 0 AND 23),
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id)
);
CREATE TABLE profit_report_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  preference_id uuid NOT NULL REFERENCES profit_report_preferences(id) ON DELETE CASCADE,
  frequency text NOT NULL CHECK (frequency IN ('daily','weekly','monthly')),
  channel text NOT NULL CHECK (channel IN ('telegram','whatsapp','email')),
  period_from date NOT NULL,
  period_to date NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (preference_id, frequency, channel, period_from, period_to)
);
CREATE INDEX profit_report_preferences_due_idx ON profit_report_preferences (tenant_id, enabled, hour);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['profit_report_preferences','profit_report_deliveries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON profit_report_preferences TO crm_app;
GRANT SELECT, INSERT, DELETE ON profit_report_deliveries TO crm_app;
