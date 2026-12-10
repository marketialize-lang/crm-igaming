# Revisão geral do CAIYUAN — 2026-12-10

## Escopo e evidências

- Revisado o checkout `marketialize-lang/crm-igaming`, iniciado limpo em `main` no commit `567a18c`.
- A execução oficial do CI da `main` para esse commit (#429) concluiu com sucesso: dependências, build dos pacotes compartilhados, tipagem, testes com PostgreSQL, verificação de variáveis, i18n e build web.
- Nesta revisão local passaram `pnpm --filter './packages/*' build`, `pnpm -r typecheck`, `node apps/web/scripts/check-i18n.mjs`, `node scripts/check-env.mjs` e `git diff --check`.
- A tentativa de rodar a suíte API local exigia um PostgreSQL temporário. O contêiner de teste desapareceu após uma reinicialização do Docker local e a execução local ficou inconclusiva. Não foi usado nem alterado o PostgreSQL de desenvolvimento/produção. No CI isolado do PR #74, o commit `709ac2b` passou em testes com PostgreSQL, tipagem, i18n, variáveis de ambiente e build web.
- O endpoint público `https://owner.caiyuan.fun/owner/trials` respondeu HTTP 200 com cabeçalhos de segurança. Isso só confirma a rota e os cabeçalhos; não confirma login nem navegação autenticada.

## Corrigido nesta revisão

- Atualizadas versões transitivas sinalizadas pelo audit: PostCSS, Engine.IO, `ws`, `unzipper`, `uuid`, `glob`, `minimatch` e `cross-spawn`; PostCSS direto do painel também foi atualizado.
- O estado do T73 foi corrigido: a `main` no commit `567a18c` passou no CI #429. A falha antiga do cenário de segundo depósito não se repetiu nesse run; continuará sob observação no BACKLOG.
- Inventário e estados documentados sem tocar em arquivos reservados de tutoriais/VSL.

## Pendências que impedem declarar “100%”

### Alta — Zod 3 vulnerável a esgotamento de memória

`pnpm audit` agora encontra uma vulnerabilidade alta restante: Zod 3.25.76, usado em validações da API. O advisory descreve esgotamento de memória ao validar arrays grandes e inválidos sem limite; a correção publicada começa em Zod 4.6.6. Não existe versão corrigida na linha 3.x. O alerta e o plano de mitigação/migração foram registrados em `docs/codex/BACKLOG.md`.

Uma migração Zod 4 não foi incluída nesta revisão: exige compatibilizar defaults e contratos parciais usados em vários serviços e passar a suíte completa. A suíte local ficou inconclusiva depois que o banco temporário desapareceu; portanto, não há base para afirmar que uma migração major está segura.

### Alta — backup opcional para R2

O projeto já registra que o `pg_dump` executado como `crm_owner` falha em tabelas com `FORCE ROW LEVEL SECURITY`. Se R2 estiver habilitado, isso pode deixar o backup agendado sem uma cópia válida. O desenho correto precisa conceder leitura administrativa restrita ao contêiner Postgres, sem expor a senha de superusuário ao backup, e validar restauração/rollback em ambiente isolado. Não alterado nesta revisão.

### Produto e decisões

O BACKLOG ainda contém itens de produto incompletos e decisões pendentes: integração do agente de Gamificação, desafios/torneios, referências de coorte, saldo de tokens, classificação de afiliados, validação de fluxos financeiros com operadores, contraste do laranja, domínio para `hreflang` e geração de ativos de tutoriais reservados. São escopos distintos; não devem ser tratados como bugs corrigidos por esta auditoria.

## Estado de publicação

Esta revisão está numa branch/PR próprio. Não foi feito merge nem deploy na VPS. A instalação que o usuário já tinha na VPS permanece na versão publicada anterior até a aprovação, merge e execução do atualizador do repositório.
