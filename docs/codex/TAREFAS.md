# Ordens de serviço para o Codex — CAIYUAN 财源

> Emitidas por Claude (coordenação do projeto) em 30/11/2026.
> Repositório: `marketialize-lang/crm-igaming` (privado). Branch base: `main`.
> **Atualização 30/11 10:55:** T1, T2, T4 e T5 foram feitas por Claude. Resta para o Codex a **T3** (revisão independente).

> Como pedir ao Codex: "Leia `TAREFAS-CODEX.md` e execute a tarefa T1" (uma tarefa por vez, ou T1, T2 e T3 em paralelo).

## Regras para todas as tarefas

1. Trabalhe sempre num branch novo saído do `main` mais recente: `codex/t<N>-<assunto>`. Abra um Pull Request para `main`. **Nunca** faça push direto no `main`.
2. **Não mexa** nestas pastas, que estão em uso por Claude agora: `apps/web/public/tutorials/**`, `scripts/tutorials/**`, `vsl-src/**`, `site/vsl/**`. Só leitura, quando a tarefa pedir.
3. Antes de abrir o PR, rode o que a tarefa pede e cole o resultado (resumo) na descrição do PR. Descrição do PR em português do Brasil.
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
- Comparar `apps/web/messages/zh-CN.json` e `apps/web/messages/es.json` com `pt-BR.json` e `en.json`: listar valores idênticos ao pt/en (não traduzidos, exceto nomes próprios e siglas), variáveis `{x}` diferentes entre idiomas e termos fora do `docs/GLOSSARIO.md`.
- Corrigir os casos óbvios. Casos de estilo ou sentido duvidoso vão para `docs/codex/I18N-DUVIDAS.md`, para revisão de um falante nativo.

**Pronto quando:** check-i18n passa, typecheck passa, e o relatório lista o que foi corrigido e o que ficou para o nativo.

---

## T5 — Página de vendas: desempenho e acessibilidade (prioridade média)

**Objetivo:** página rápida no celular e acessível, **sem mudar o design nem o texto**.

**Fazer:**
- Medir com Lighthouse (modo celular) `site/index.html` e `site/zh/index.html` servidos localmente (`python3 -m http.server` dentro de `site/`).
- Corrigir no **mestre em português** (`site/index.html`): `loading="lazy"` e `width/height` em imagens fora da primeira dobra, `aria-label` em botões só com ícone, contraste insuficiente, foco visível. Não mexer na seção `#video` nem em `site/vsl/`.
- Regenerar as versões en/zh/es com `python3 site/i18n/build.py` (nunca editar `site/en|zh|es/index.html` à mão).

**Pronto quando:** PR com as notas antes/depois (desempenho, acessibilidade, boas práticas) e a confirmação de que `site/en|zh|es` foram regenerados.

---

## Depois das tarefas

Ao terminar cada uma, atualize a seção "Estado" no fim deste arquivo com: tarefa · branch · link do PR · resumo de uma linha. Claude revisa e faz o merge.

## Estado

| Tarefa | Branch | PR | Resumo |
|---|---|---|---|
| T1 | wip/fase-1 → main | b96de4a (feito por Claude) | CI verde: typecheck, testes com Postgres, i18n e build |
| T2 | wip/fase-1 → main | b96de4a (feito por Claude) | Contrato em espanhol + sync-docs com es |
| T3 | codex/t3-revisao → main | [#1](https://github.com/marketialize-lang/crm-igaming/pull/1) | Revisão independente do cache, da fila, da VSL e da renderização dos tutoriais |
| T4 | — | (feito por Claude) | Varredura sem pendências: semelhanças pt/es são palavras iguais; divergências de variáveis são plurais ICU válidos |
| T5 | wip/fase-1 → main | 71f8545 (feito por Claude) | Loops pausados fora da tela (299→59 quadros/s), fonte sem bloqueio, rodapé acessível. Pendente: contraste do laranja da marca (decisão de design) e hreflang absoluto (falta o domínio) |
