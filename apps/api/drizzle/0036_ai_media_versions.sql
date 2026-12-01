-- Imagens de campanha com historico, origem e aprovacao humana por versao.
ALTER TABLE ai_media_assets
  ADD COLUMN creative_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN language text NOT NULL DEFAULT 'pt-BR' CHECK (language IN ('pt-BR','en','zh-CN','es')),
  ADD COLUMN format text NOT NULL DEFAULT 'image/png' CHECK (format = 'image/png'),
  ADD COLUMN channels text[] NOT NULL DEFAULT ARRAY['email','popup']::text[] CHECK (channels <@ ARRAY['email','popup']::text[]),
  ADD COLUMN generation_model text,
  ADD COLUMN generation_cost_usd numeric(14,6) NOT NULL DEFAULT 0 CHECK (generation_cost_usd >= 0),
  ADD COLUMN status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','superseded')),
  ADD COLUMN approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN rejected_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN rejected_at timestamptz,
  ADD COLUMN review_checklist jsonb,
  ADD COLUMN restored_from uuid REFERENCES ai_media_assets(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX ai_media_creative_version ON ai_media_assets (tenant_id, creative_id, version);
CREATE UNIQUE INDEX ai_media_one_approved_version ON ai_media_assets (tenant_id, creative_id) WHERE status = 'approved';
CREATE INDEX ai_media_by_creative ON ai_media_assets (tenant_id, creative_id, version DESC);
CREATE INDEX ai_media_approved_by_channel ON ai_media_assets (tenant_id, brand_id, created_at DESC) WHERE status = 'approved';

ALTER TABLE ai_media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_media_assets FORCE ROW LEVEL SECURITY;
DROP POLICY tenant_isolation ON ai_media_assets;
CREATE POLICY tenant_isolation ON ai_media_assets
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON ai_media_assets TO crm_app;
