-- 0003_seguranca — correcoes da avaliacao A1 da Fase 1 + campos novos do contrato.

-- Troca de senha obrigatoria no 1o acesso (usuarios criados com senha temporaria) — M-5
ALTER TABLE users ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;

-- Sub-ID do link do influenciador (campanha/rede) — contrato
ALTER TABLE players ADD COLUMN ref_sub text;

-- Tipo da nota na linha do tempo: nota comum, contato de cuidado (jogo responsavel), sistema
ALTER TABLE player_notes ADD COLUMN kind text NOT NULL DEFAULT 'note' CHECK (kind IN ('note','contact','care','system'));

-- Menor privilegio para o papel da aplicacao — M-4:
-- sem DELETE em nada (exceto sessoes e membros de equipe), sem apagar/alterar tenants (so as configuracoes).
REVOKE DELETE ON ALL TABLES IN SCHEMA public FROM crm_app;
GRANT DELETE ON sessions, team_members TO crm_app;
REVOKE UPDATE ON tenants FROM crm_app;
GRANT UPDATE (settings) ON tenants TO crm_app;
-- Registros de seguranca continuam somente INSERT/SELECT.
REVOKE UPDATE ON audit_log, exports, export_decoys, user_logins FROM crm_app;
