-- Radar de liquidez de saque: canais de pagamento por casa, saldo (informado / evento saldo_canal / estimado), recargas e configuracao do dono.
-- O radar so avisa e sugere: nunca segura, atrasa ou reordena saques.

CREATE TABLE payout_channels (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id             uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  name                 text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  match_methods        text[] NOT NULL DEFAULT '{}',              -- metodos/gateways (minusculas) que casam com method/gateway dos eventos de saque
  country              text,
  currency             text NOT NULL,
  balance              numeric(20,2) CHECK (balance IS NULL OR balance >= 0),   -- ultimo saldo informado (ancora da estimativa)
  balance_at           timestamptz,
  balance_source       text CHECK (balance_source IS NULL OR balance_source IN ('manual','evento')),
  floor_amount         numeric(20,2) NOT NULL DEFAULT 0 CHECK (floor_amount >= 0),
  per_withdrawal_limit numeric(20,2) CHECK (per_withdrawal_limit IS NULL OR per_withdrawal_limit > 0),
  daily_limit          numeric(20,2) CHECK (daily_limit IS NULL OR daily_limit > 0),
  active               boolean NOT NULL DEFAULT true,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, name)
);
CREATE INDEX payout_channels_brand_idx ON payout_channels (tenant_id, brand_id);

CREATE TABLE payout_topups (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES payout_channels(id) ON DELETE CASCADE,
  amount     numeric(20,2) NOT NULL CHECK (amount > 0),
  at         timestamptz NOT NULL,
  note       text CHECK (note IS NULL OR length(note) <= 500),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payout_topups_channel_idx ON payout_topups (channel_id, at DESC);

-- configuracao do dono (1 linha por tenant; tudo ajustavel)
CREATE TABLE payout_settings (
  tenant_id         uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  alert_hours       int NOT NULL DEFAULT 12  CHECK (alert_hours BETWEEN 1 AND 168),   -- avisa se o saldo projetado cruzar o piso dentro de N horas
  window_hours      int NOT NULL DEFAULT 12  CHECK (window_hours BETWEEN 1 AND 168),  -- proxima janela de recarga (para o valor sugerido)
  weeks             int NOT NULL DEFAULT 6   CHECK (weeks BETWEEN 4 AND 8),           -- semanas da media movel
  min_history_days  int NOT NULL DEFAULT 14  CHECK (min_history_days BETWEEN 14 AND 90),
  bigwin_threshold  numeric(20,2) NOT NULL DEFAULT 500 CHECK (bigwin_threshold >= 0), -- ganho liquido do jogador (2 dias) que conta como "grande"
  bigwin_factor     numeric(4,2) NOT NULL DEFAULT 0.30 CHECK (bigwin_factor BETWEEN 0 AND 1), -- parte do ganho grande esperada em saque
  stress_promo_pct  numeric(6,2) NOT NULL DEFAULT 30 CHECK (stress_promo_pct BETWEEN 0 AND 1000), -- cenario padrao "promocao/jackpot"
  notify            boolean NOT NULL DEFAULT true,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE money_alerts DROP CONSTRAINT IF EXISTS money_alerts_kind_check;
ALTER TABLE money_alerts ADD CONSTRAINT money_alerts_kind_check
  CHECK (kind IN ('baleia_esfriando','baleia_precoce','risco_dano','gateway_caiu','queda_aprovacao',
                  'saque_vip','saque_sla','bonus_prejuizo','cacador_bonus','auto_pausa','liquidez_saque'));

-- ocorrencias de saque por casa/metodo para o historico horario (acelera a media movel)
CREATE INDEX IF NOT EXISTS transactions_withdrawal_seen_idx ON transactions (brand_id, first_seen_at) WHERE kind = 'withdrawal';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payout_channels','payout_topups','payout_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
  END LOOP;
END $$;
