-- T44: referência rastreável da biblioteca T31 nos dois tipos de modelo WhatsApp.
ALTER TABLE ai_media_assets DROP CONSTRAINT ai_media_assets_channels_check;
ALTER TABLE ai_media_assets ADD CONSTRAINT ai_media_assets_channels_check
  CHECK (channels <@ ARRAY['email','popup','whatsapp','bm']::text[]);

ALTER TABLE message_templates
  ADD COLUMN ai_media_id uuid REFERENCES ai_media_assets(id) ON DELETE SET NULL;
CREATE INDEX message_templates_ai_media_idx ON message_templates (ai_media_id) WHERE ai_media_id IS NOT NULL;

ALTER TABLE wa_bm_templates
  ADD COLUMN ai_media_id uuid REFERENCES ai_media_assets(id) ON DELETE SET NULL;
CREATE INDEX wa_bm_templates_ai_media_idx ON wa_bm_templates (ai_media_id) WHERE ai_media_id IS NOT NULL;
