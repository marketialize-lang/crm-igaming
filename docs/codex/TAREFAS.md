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

---

# Rodada 2 — 30/11/2026 (tarde)

> Regras gerais: as mesmas do topo deste arquivo e do `AGENTS.md` na raiz. Uma tarefa = um PR. Ao terminar, atualize a tabela "Estado".

## T6 — Player da VSL: robustez e sem "capítulos" na tela (prioridade alta)

**Liberado nesta tarefa:** `vsl-src/player.html` e o bloco da VSL em `site/index.html` (entre `<!-- VSL:INICIO -->` e `<!-- VSL:FIM -->`). Continua proibido: `vsl-src/caps/**`, `vsl-src/strings/**`, `vsl-src/timing/**`, `site/vsl/**` (Claude está regravando o conteúdo).

**Fazer:**
1. **Nada de "Capítulo 1/2/3/4" nem "Vídeo · 4 capítulos curtos" na tela.** O espectador deve ver um vídeo único: uma barra de progresso contínua (o tempo total), sem divisões numeradas e sem rótulo de capítulo. A troca entre os 4 arquivos continua existindo por baixo, invisível. Ajuste o texto de cima do player (`vsl-eye`) para algo neutro (ex.: "Assista antes de decidir"), nos 4 idiomas via `site/i18n/extra.py`.
2. Corrigir os achados da `docs/codex/REVISAO-2026-11-30.md` na seção VSL: troca rápida que dessincroniza áudio e imagem (alta), esperas sem prazo, `play()` rejeitado no iOS sem aviso (mostrar botão "toque para continuar"), tela cheia sem suporte no iPhone (modo expandido por CSS). O ticker do `engine.js` fica para Claude (pasta `assets` pode ser lida, não editada).
3. A barra continua clicável para pular para qualquer ponto do vídeo (converter o ponto clicado em arquivo + tempo).
4. Rodar `python3 site/i18n/build.py` e conferir que en/zh/es saíram iguais ao pt nessa parte.

**Pronto quando:** PR com teste simulado (como o que você fez na T3) cobrindo troca rápida e clique na barra, sem erro de console nas 4 páginas.

---

## T7 — Página de vendas: "Diagnóstico da sua casa" (prioridade alta)

**Objetivo:** o dono da casa digita os números dele e a página mostra, na hora, **onde está o dinheiro que ele está deixando na mesa**, quanto isso dá por mês e por ano, e chama para o diagnóstico real no WhatsApp.

**Onde:** nova seção logo depois de `#simulador` (antes de `#trafego`), `id="diagnostico"`. Use o mesmo sistema visual da página (fontes, cores, espaçamentos, cartões, botões das seções vizinhas). **Não crie estilo novo.** Renumere os índices "NN / ..." das seções seguintes.

**Campos (todos com exemplo no placeholder, aceitando vazio):**
| Campo | Unidade |
|---|---|
| Cadastros por mês | número |
| Quantos fazem o 1º depósito | % dos cadastros |
| Depósito médio | moeda (seletor BRL, USD, PHP, INR, MXN, com o símbolo certo) |
| Quantos voltam para o 2º depósito | % de quem fez o 1º |
| Gasto com bônus por mês | moeda |
| Jogadores que pararam de depositar há mais de 30 dias | número |

**Cálculo (mostre a conta, sem esconder nada):**
- **Cadastros que nunca depositaram** = cadastros × (1 − %1º). Cenário: "se você recuperar R% deles" → valor = cadastros parados × R% × depósito médio.
- **Quem não voltou para o 2º depósito** = cadastros × %1º × (1 − %2º). Cenário: "se S% a mais voltarem" → valor = esses jogadores × S% × depósito médio.
- **Bônus que vai para quem depositaria de qualquer jeito** = gasto com bônus × B%. É dinheiro que dá para economizar medindo com grupo de controle.
- **Jogadores parados** = parados × P% × depósito médio.
- R, S, B e P são **controles deslizantes à vista**, com valor inicial conservador (R=5%, S=5%, B=20%, P=3%) e a frase: "Premissas ajustáveis. Mexa para ver outros cenários. O número real a gente mede com os dados da sua casa."
- Mostrar os 4 vazamentos **ordenados do maior para o menor**, cada um com uma frase curta de diagnóstico ("Seu maior vazamento está em…") e qual função do CAIYUAN resolve (recuperação de PIX, régua do 2º depósito, detector de bônus desperdiçado, reativação por temperatura).
- Total por mês e por ano, com o rótulo **"estimativa"** sempre visível.
- **Proibido:** comparar com "média do mercado", dizer "você está abaixo do normal" ou qualquer número que não venha da conta acima.

**Fim da seção:** botão "Quero o diagnóstico com os dados reais da minha casa" → mesmo link de WhatsApp que a página já usa, com os números digitados no texto da mensagem (`?text=`), para o Rafael receber o lead já qualificado.

**Idiomas:** textos novos em `site/i18n/extra.py` (en, zh-CN, es), seguindo `docs/GLOSSARIO.md`. Rodar `python3 site/i18n/build.py`.

**Pronto quando:** PR com captura da seção no celular (390 px) e no desktop, nos 4 idiomas, com um exemplo preenchido; sem erro de console; Lighthouse de acessibilidade sem regressão.

---

## T8 — Teste grátis passa de 7 para 2 dias (prioridade média)

**Fazer:**
- `apps/api/src/config.ts`: `TRIAL_DAYS` padrão 2 (continua configurável por variável de ambiente).
- `apps/api/src/scripts/trial-janitor.ts`: os lembretes hoje são D5/D6 (pensados para 7 dias). Torne-os **relativos ao fim**: um aviso quando faltar 1 dia e outro quando faltarem 3 horas, funcionando para qualquer `TRIAL_DAYS`. Ajuste os testes.
- Textos que falam do teste de 7 dias: painel (`apps/web/messages/*.json`), página (`site/index.html` + `site/i18n/*.py`), docs (`docs/OPERACAO-TRIAL.md`, `docs/INSTALACAO.md` e equivalentes en/zh/es). **Atenção:** "7 dias" aparece também em outras coisas (janelas de 7 dias, previsão de 7 dias, retenção de logs). Troque **só** o que for do teste grátis. Liste no PR cada ocorrência trocada e cada uma mantida.
- Não mexer em `vsl-src/**` (Claude atualiza a VSL).

**Pronto quando:** CI verde e a lista de ocorrências no PR.

---

## T9 — Manter o BACKLOG vivo (contínuo)

Sempre que encontrar algo fora da tarefa atual, registre em `docs/codex/BACKLOG.md` (no mesmo PR da tarefa). Não implemente sem uma tarefa.

---

# Rodada 3 — terminar o CRM (30/11/2026)

## T10 — Configuração sem divergências (prioridade alta)

`node scripts/check-env.mjs` aponta divergências entre o código, `infra/docker-compose.yml` e `.env.example` (ex.: `WHALES_CACHE_MS` lida e não repassada; `SUPPORT_*` repassadas e não lidas; `WALLET_VENDOR_TENANT_ID` sem exemplo).
**Fazer:** zerar a lista. Para cada item decida: repassar no compose, documentar em `.env.example` (com comentário em português), remover do compose ou marcar como opcional no verificador. Não mude o valor padrão de nada. Depois **adicione `node scripts/check-env.mjs` como passo do CI**.
**Pronto quando:** verificador sem nenhum item, CI verde com o passo novo, e o PR lista a decisão tomada para cada variável.

## T11 — Painel de chargeback (prioridade média)

Os eventos `chargeback` já entram (contrato v1) e já entram nas contas de dinheiro. Falta uma tela.
**Fazer:** página `chargebacks` no painel (menu Dinheiro), nos 4 idiomas, com: total e quantidade no período por casa; taxa de chargeback sobre depósitos (por método/gateway e por origem: anúncio, influenciador, afiliado, orgânico); lista dos últimos com jogador, valor, motivo e link para a ficha; destaque para jogador com mais de um chargeback. Respeite RLS, escopo de casas do usuário e o papel (Atendente não vê valores se hoje já não vê).
**Pronto quando:** testes de API (isolamento entre tenants e entre casas incluídos), i18n ok, CI verde, captura da tela no PR.

## T12 — Extrato do influenciador por link (prioridade média)

Hoje o extrato sai em PDF. Muitos influenciadores querem acompanhar sozinhos.
**Fazer:** link somente leitura por influenciador, gerado e revogado pelo Admin na tela do influenciador. Token aleatório longo, guardado só com hash, com validade configurável (padrão 90 dias) e registro na auditoria a cada criação/revogação. A página pública mostra: período, jogadores trazidos (sem nome, sem telefone, sem e-mail; só código), depositantes, valor de comissão com status pendente → aprovado → pago, no idioma escolhido entre os 4. Sem dados de outros influenciadores, sem nada da casa além do nome.
**Segurança:** rate limit na rota pública, `noindex`, cabeçalhos de cache privados, testes de token inválido/expirado/revogado e de vazamento entre tenants.
**Pronto quando:** testes, i18n, CI verde, captura no PR.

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
| T6 | codex/t6-player-vsl → main | [#6](https://github.com/marketialize-lang/crm-igaming/pull/6) | Barra contínua, busca sincronizada e retomada ou expansão por toque |
| T7 | codex/t7-diagnostico → main | [#5](https://github.com/marketialize-lang/crm-igaming/pull/5) | Diagnóstico interativo com quatro cenários, estimativas mensais e anuais e mensagem no WhatsApp |
| T8 | codex/t8-teste-2-dias → main | [#4](https://github.com/marketialize-lang/crm-igaming/pull/4) | Teste grátis padrão de 2 dias e lembretes a 24 h e 3 h da expiração |
| T10 | codex/t10-config → main | [#7](https://github.com/marketialize-lang/crm-igaming/pull/7) | Configuração alinhada e verificada automaticamente no CI |
| T11 | | | |
| T12 | | | |
