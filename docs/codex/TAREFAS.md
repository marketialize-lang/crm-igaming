# Tarefas — CAIYUAN 财源

Registro versionado das tarefas do repositório `marketialize-lang/crm-igaming`. A lista começou como ordens de serviço coordenadas pelo Claude em 30/11/2026; a atribuição histórica e os estados antigos não indicam quem está trabalhando atualmente. Rafael pode encaminhar tarefas diretamente. Consulte `AGENTS.md`, `BACKLOG.md` e `REGRAS-DE-OURO.md` para o fluxo vigente.

## Regras gerais

1. Trabalhe sempre num branch novo saído do `main` mais recente: `codex/t<N>-<assunto>`. Abra um Pull Request para `main`. **Nunca** faça push direto no `main`.
2. Preserve as pastas reservadas descritas em `AGENTS.md`. Leia materiais reservados quando necessário; altere-os somente se a tarefa atual autorizar expressamente.
3. Antes de abrir o PR, rode as verificações aplicáveis e resuma seus resultados na descrição do PR. Descrição do PR em português do Brasil.
4. Não invente número, preço, cliente nem resultado em texto de produto. Na dúvida sobre tradução ou regra de negócio, **marque a dúvida no relatório** em vez de adivinhar.
5. Sem segredos no código ou nos logs. Sem contratar serviço pago.
6. Idiomas do produto: `pt-BR`, `en`, `zh-CN`, `es`. Glossário de termos: `docs/GLOSSARIO.md`.

---

## T1 — Integração contínua no GitHub Actions (prioridade alta)

**Objetivo:** todo push e todo PR para `main` rodam tipagem, testes e build sozinhos.

**Fazer:** `.github/workflows/ci.yml` com:
- Postgres 16 como serviço; criar os papéis `crm_owner` (dono do banco) e `crm_app` (sujeito a RLS, sem BYPASSRLS) e o banco `crm_test`, seguindo `infra/postgres/init/01-roles.sh`. Os testes usam `postgres://crm_app:crm_app_dev@localhost:5432/crm_test` e `postgres://crm_owner:crm_owner_dev@localhost:5432/crm_test` (ver `apps/api/test/helpers.ts`). Os testes não precisam de Redis (`QUEUE_INLINE=1`).
- Node 22 + pnpm (versão do `packageManager` do `package.json` raiz, se existir), cache do pnpm.
- Passos: `pnpm install --frozen-lockfile` → `pnpm -r typecheck` → `pnpm --filter @crm/api test` → `pnpm --filter @crm/web build` → `node apps/web/scripts/check-i18n.mjs`.

**Pronto quando:** o PR mostra o workflow verde. Se algum teste falhar no CI e passar localmente, descubra o motivo (fuso, ordem, tempo) e corrija no teste ou no CI, explicando no PR.

**Observação:** repositório privado usa os minutos gratuitos do GitHub Actions; mantenha um único job sequencial e sem matriz.

---

## T2 — Contrato de eventos em espanhol (prioridade alta)

**Objetivo:** o programador hispânico recebe o contrato no idioma dele.

**Fazer:**
- Traduzir `docs/en/EVENT-CONTRACT-V1.md` para `docs/es/CONTRATO-DE-EVENTOS-V1.md` (tratamento "usted", igual aos outros docs em `docs/es/`). Blocos de código, nomes de campos, nomes de eventos (`cadastro`, `deposito`, `saque_solicitado`...), cabeçalhos HTTP e exemplos JSON ficam **idênticos**.
- Em `apps/web/scripts/sync-docs.mjs`, incluir `es` no mapa: `event-contract` → `es/CONTRATO-DE-EVENTOS-V1.md` e `update` → `es/ACTUALIZACION.md`. Atualizar o comentário do topo ("3 idiomas" → "4 idiomas"). Rodar `node apps/web/scripts/sync-docs.mjs`, que gera `apps/web/public/docs/event-contract.es.md`.
- Em `apps/web/src/components/onboarding-wizard.tsx`, desfazer o desvio provisório `locale === "es" ? "en" : locale` no link do contrato (voltar a usar `locale`).
- Se `docs/es/README.md` lista documentos, incluir o novo.

**Pronto quando:** `pnpm --filter @crm/web typecheck` passa e o link do assistente em espanhol abre o arquivo novo.

---

## T3 — Revisão independente das mudanças de 29 e 30/11 (prioridade alta)

**Objetivo:** um segundo par de olhos no que Claude mudou, antes de ir para cliente.

**Revisar (leitura):**
- `apps/api/src/money/common.ts` (função `whaleRanks`, cache por casa), `apps/api/src/money/money.service.ts` (`whaleCooling`), `apps/api/src/money/daily-queue.service.ts`. Pontos: isolamento entre tenants/casas no cache (chave = `brand_id`), validade do TTL, memória com muitas casas, comportamento em teste.
- `vsl-src/player.html` e `vsl-src/assets/engine.js` (player da VSL na página, seção `#video` de `site/index.html`): troca de capítulo, áudio no iOS/Safari, tela cheia, vazamento de `requestAnimationFrame`.
- `scripts/tutorials/render.py` (vozes e tratamento de áudio): só apontar problemas, não editar (pasta reservada).

**Entregar:** `docs/codex/REVISAO-2026-11-30.md` com cada achado em: arquivo e linha · o que está errado · cenário que quebra · gravidade (alta/média/baixa) · correção sugerida. Corrija **somente** bugs claros fora das pastas reservadas, cada um com teste, num PR separado do relatório.

---

## T4 — Varredura de tradução do painel em 中文 e Español (prioridade média)

**Objetivo:** nenhuma tela em chinês ou espanhol com texto esquecido em português/inglês ou variável quebrada.

**Fazer:**
- Rodar `node apps/web/scripts/check-i18n.mjs`.
- Comparar `apps/web/messages/zh-CN