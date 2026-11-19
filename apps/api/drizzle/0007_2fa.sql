-- 0007_2fa — verificacao em duas etapas (TOTP, RFC 6238) para dono/admin (A1 / M-5).
ALTER TABLE users
  ADD COLUMN totp_secret_enc   text,          -- segredo base32 criptografado (AES-256-GCM)
  ADD COLUMN totp_pending_enc  text,          -- segredo gerado no /2fa/setup, ainda nao confirmado
  ADD COLUMN totp_enabled_at   timestamptz,
  ADD COLUMN totp_last_step    bigint,        -- anti-reuso: o mesmo codigo nao vale duas vezes
  ADD COLUMN totp_recovery     text[] NOT NULL DEFAULT '{}';  -- sha256 dos codigos de recuperacao ainda nao usados
