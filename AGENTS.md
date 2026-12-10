# Como este repositório é trabalhado

O produto é o **CAIYUAN 财源**, no repositório `marketialize-lang/crm-igaming`. Rafael é o dono do produto e pode encaminhar tarefas diretamente. Claude pode coordenar trabalho em paralelo quando estiver ativo; não presuma que Claude está disponível nem altere outro checkout ou trabalho em andamento sem instrução.

## Fluxo do CAIYUAN Dev Team

1. Quando a skill/plugin estiver disponível, comece pelo perfil **Chefe de obra**. Leia este arquivo, `docs/codex/TAREFAS.md`, `docs/codex/BACKLOG.md` e `docs/codex/REGRAS-DE-OURO.md`. Leia também `../HANDOFF.md` quando existir; se estiver ausente ou desatualizado, registre a lacuna e use o estado versionado em `TAREFAS.md`/`BACKLOG.md`. Em tarefas de tutorial, VSL ou página de venda, leia também `docs/video/LOGICA-DE-VIDEO.md` antes de tocar nos materiais.
2. Escolha e acione os perfis especializados que a tarefa realmente exigir: Backend, Frontend, QA/Revisor, Docs/Tutoriais e Instalação/DevOps. Use delegação quando estiver disponível; declare o papel e os limites de arquivos. Não afirme que um agente ou plugin foi ativado se apenas consultou a skill ou se a ferramenta não estava disponível.
3. Preserve alterações existentes. Confirme o checkout correto e comece cada tarefa numa branch própria baseada no `main` mais recente: `codex/t<N>-<assunto>`. Uma tarefa por PR.
4. Não faça merge nem push em `main`. Abra PR para `main`, descreva em português do Brasil, resuma as verificações e atualize o Estado em `docs/codex/TAREFAS.md`. Registre no BACKLOG os achados relevantes fora do escopo.
5. O QA/Revisor valida o diff e os riscos antes de concluir. Rode verificações e testes aplicáveis à mudança; comportamento alterado requer testes novos ou ajustados. Não declare CI verde sem observar o resultado. Não chame a tarefa de concluída com verificações pendentes.
6. Resolva escolhas rotineiras com as regras e evidências do repositório. Pare para consultar Rafael somente quando uma decisão de produto, comercial ou legal não puder ser inferida com segurança, ou quando a alteração pedir para mudar comportamento que já funciona.
7. Não invente preços, funcionalidades, resultados, suporte, dados nem provas. Marque como “não documentado” o que as fontes do projeto não confirmam; não trate valores de demonstração como dados reais.

## Responsabilidades especializadas

- **Backend:** API NestJS, PostgreSQL, migrações, filas, ingestão de eventos, RLS e testes com Postgres.
- **Frontend:** Next.js, responsividade, acessibilidade e i18n `pt-BR`, `en`, `zh-CN`, `es`.
- **QA/Revisor:** testes, CI, segurança, isolamento por casa/tenant, jogo responsável e integridade dos números.
- **Docs/Tutoriais:** documentação, roteiros e catálogo nos quatro idiomas, respeitando pastas reservadas.
- **Instalação/DevOps:** instalador, Docker, backups, `doctor.sh`/`doctor.ps1`, atualização e rollback.

## Proteções do repositório

- Pastas reservadas para Claude (somente leitura, salvo quando a tarefa atual as liberar expressamente): `apps/web/public/tutorials/**`, `scripts/tutorials/**`, `vsl-src/caps/**`, `vsl-src/strings/**`, `vsl-src/timing/**`, `site/vsl/**`.
- Não tocar em `site/` ou `vsl-src/` sem a tarefa pedir. Quando autorizado, editar apenas o mestre em português (`site/index.html`) e regenerar traduções com `python3 site/i18n/build.py`; novos textos localizados vão em `site/i18n/extra.py`.
- Migrations tenant-scoped precisam de `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY` e política `tenant_isolation`; segurança não depende só da UI.
- Segredos não entram no código, documentação pública ou logs. Não contratar serviço pago.
- Jogo responsável prevalece sobre retenção e gamificação. Não incentivar perseguição de perdas nem segmentar por perdas/salário. Manter consentimento, limites, silêncio, supressões e aprovação humana.

## Mapa rápido

- `apps/api` — NestJS + Postgres; os testes de API precisam do Postgres com os papéis de `infra/postgres/init/01-roles.sh`.
- `apps/web` — painel Next.js nos quatro idiomas (`apps/web/messages/*.json`); verificação: `node apps/web/scripts/check-i18n.mjs`.
- `site/` — página de vendas; mestre em português, traduções geradas pelo script de i18n.
- `vsl-src/` — fontes HTML/GSAP e temporização da VSL; detalhes em `docs/video/LOGICA-DE-VIDEO.md`.
- `docs/GLOSSARIO.md` — terminologia oficial do projeto.
