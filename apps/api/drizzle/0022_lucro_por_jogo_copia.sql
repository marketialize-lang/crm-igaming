-- 0022_lucro_por_jogo_copia — recomendacao de jogos (margem so como desempate) e copia de automacao provada para outras casas.

-- categoria do jogo (afinidade) e valor numerico do bonus (conversao de moeda e teto da casa)
ALTER TABLE cost_games ADD COLUMN category text CHECK (category IS NULL OR length(category) <= 64);
ALTER TABLE bonus_catalog
  ADD COLUMN amount          numeric(20,2) CHECK (amount IS NULL OR amount >= 0),
  ADD COLUMN amount_currency text;

-- politica por casa: priorizar jogos sem royalty (liga/desliga), tolerancia de RTP equivalente e teto de bonus por oferta
CREATE TABLE brand_policy (
  brand_id             uuid PRIMARY KEY REFERENCES brands(id) ON DELETE CASCADE,
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  prioritize_no_royalty boolean NOT NULL DEFAULT false,
  rtp_tolerance_pp     numeric(4,2) NOT NULL DEFAULT 0.5 CHECK (rtp_tolerance_pp BETWEEN 0 AND 5),
  bonus_cap            numeric(20,2) CHECK (bonus_cap IS NULL OR bonus_cap >= 0),   -- teto por oferta, na moeda da casa
  updated_at           timestamptz NOT NULL DEFAULT now()
);

-- vinculo origem -> copias (a copia e rascunho e mede de novo; nunca herda o resultado)
CREATE TABLE automation_copies (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  origin_kind      text NOT NULL CHECK (origin_kind IN ('journey','campaign')),
  origin_id        uuid NOT NULL,
  origin_brand_id  uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  copy_kind        text NOT NULL CHECK (copy_kind IN ('journey','campaign')),
  copy_id          uuid NOT NULL,
  copy_brand_id    uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  adaptations      jsonb NOT NULL DEFAULT '{}',
  review_flags     jsonb NOT NULL DEFAULT '[]',
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (copy_id)
);
CREATE INDEX automation_copies_origin_idx ON automation_copies (tenant_id, origin_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['brand_policy','automation_copies'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
                      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO crm_app', t);
  END LOOP;
END $$;
