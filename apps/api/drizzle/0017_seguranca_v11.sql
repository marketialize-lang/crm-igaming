-- 0017_seguranca_v11 — revogacao de tokens do site por versao (V11-8).
ALTER TABLE players ADD COLUMN site_token_version int NOT NULL DEFAULT 0;
