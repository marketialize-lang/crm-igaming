-- Idioma espanhol (es): amplia a restricao de idioma das ligacoes do Chefe no bolso.
ALTER TABLE pocket_links DROP CONSTRAINT IF EXISTS pocket_links_locale_check;
ALTER TABLE pocket_links ADD CONSTRAINT pocket_links_locale_check CHECK (locale IN ('pt-BR','en','zh-CN','es'));
