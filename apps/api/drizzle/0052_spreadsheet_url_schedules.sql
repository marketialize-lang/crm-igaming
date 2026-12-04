-- T52/T51: importação periódica de relatórios públicos via URL HTTPS.
CREATE TABLE spreadsheet_url_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  report_type text NOT NULL CHECK (report_type IN ('players','deposits','withdrawals','bets_ggr','bonuses','payment_transactions')),
  filename text NOT NULL CHECK (filename ~* '\.(csv|xlsx)$'),
  url_enc text NOT NULL,
  rules jsonb NOT NULL,
  interval_seconds integer NOT NULL DEFAULT 60 CHECK (interval_seconds BETWEEN 60 AND 86400),
  active boolean NOT NULL DEFAULT true,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  last_run_at timestamptz,
  last_status text CHECK (last_status IS NULL OR last_status IN ('ok','failed')),
  last_error text,
  last_result jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX spreadsheet_url_schedules_due_idx ON spreadsheet_url_schedules (next_run_at) WHERE active;
ALTER TABLE spreadsheet_url_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE spreadsheet_url_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON spreadsheet_url_schedules
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY spreadsheet_schedule_worker ON spreadsheet_url_schedules TO crm_owner USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON spreadsheet_url_schedules TO crm_app;

CREATE FUNCTION claim_due_spreadsheet_schedules()
RETURNS TABLE (id uuid, tenant_id uuid, brand_id uuid, report_type text, filename text, url_enc text, rules jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s record;
BEGIN
  FOR s IN SELECT x.id FROM public.spreadsheet_url_schedules x
    WHERE x.active AND x.next_run_at <= now()
    ORDER BY x.next_run_at LIMIT 10 FOR UPDATE SKIP LOCKED
  LOOP
    RETURN QUERY UPDATE public.spreadsheet_url_schedules x
      SET next_run_at = now() + make_interval(secs => x.interval_seconds), last_run_at = now(), updated_at = now()
      WHERE x.id = s.id
      RETURNING x.id, x.tenant_id, x.brand_id, x.report_type, x.filename, x.url_enc, x.rules;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION claim_due_spreadsheet_schedules() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_due_spreadsheet_schedules() TO crm_app;
