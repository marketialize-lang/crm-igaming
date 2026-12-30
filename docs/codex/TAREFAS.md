Warning: truncated output (original token count: 20754)
Total output lines: 622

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

---

# Rodada 4 — Agentes de IA (issue #3) · 30/11/2026

Origem: issue #3 (pedido do Rafael). Decisões do Rafael em 30/11: **cada casa pode criar vários agentes**; **um agente cria imagens** para bônus, campanhas e pop-ups; **cada função tem tutorial**; **na compra o cliente ganha 100 milhões de tokens de bônus** (créditos do provedor de tokens do vendedor). Base existente: `docs/IA.md` (BYOK, autonomia sugerir/aprovar/piloto, pseudônimos, auditoria, tabela de consumo, teto por usuário).

Regras extras desta rodada:
- Tudo passa pela camada de IA atual (chave criptografada, rede de saída validada, pseudônimos, auditoria, consumo). **Não crie um segundo cliente HTTP de IA.**
- Começa em `sugerir`/`aprovar`. Envio a jogador ou ação de dinheiro **sempre** respeita permissão, consentimento do canal, jogo responsável e aprovação conforme a autonomia.
- Proibido: segmentar por perdas, prometer ganho, urgência falsa, imagem com menor de idade ou dinheiro "garantido".
- **Tutoriais:** você escreve o roteiro em `scripts/tutorials/scripts/<id>.json` (mesmo formato dos existentes, 4 idiomas, cenas `why`/`steps`/`code` quando fizer sentido), a entrada em `apps/web/public/tutorials/catalog.json` e o guia em `apps/web/src/lib/tutorials/guides.ts`. **Não grave vídeo**: Claude grava. Essas três coisas ficam liberadas para você nesta rodada.

## T13 — Auditoria + desenho (prioridade alta, faça primeiro)
`docs/codex/AGENTES-DESENHO.md`: para cada uma das 8 capacidades da issue #3 + criador de agentes + agente de imagens + saldo de tokens, diga **existente / parcial / ausente** (com arquivo e teste), e o desenho do que falta: modelo de dados (tabelas novas com RLS), rotas, telas, permissões, auditoria, testes. Divida em PRs pequenos (T14…T18 abaixo podem ser ajustados por você no documento). PR só com o documento.

## T14 — Saldo de tokens, alertas e bônus de compra
- Provedor "Tokens do vendedor" como predefinição configurável (`VENDOR_AI_BASE_URL`, padrão vazio; compatível com OpenAI). O Rafael avalia `https://api-mytokenscata.online/v1`: **não** deixe fixo no código, **não** teste com chave real, **não** compre nada.
- Saldo: real quando o provedor tiver API de saldo validada; senão **estimativa** pelo consumo registrado, sempre rotulada como estimativa. Saldo inicial informado pelo admin (ex.: os 100 milhões do bônus de compra).
- Avisos ao dono/admin em 20 %, 10 % e esgotado (configuráveis, sem repetição), qual agente/modelo mais consome, suspensão ao esgotar ou bater teto, CTA "Recarregar tokens" que abre o contato de suporte do vendedor (sem compra automática, sem preço).
- Painel "Consumo de IA" por agente, casa e dia.

## T15 — Criador de agentes + Copiloto do atendente + Agente de suporte
- **Criador de agentes:** a casa cria vários agentes. Cada um tem nome, modelo base (um dos modelos da issue ou "personalizado"), instruções, ferramentas permitidas (lista fechada e segura), canais, idiomas, autonomia, teto de tokens por dia e por mês, casa(s) onde atua. Histórico de versões e auditoria.
- **Copiloto do atendente** (resumo, assunto, resposta sugerida, humano aprova) e **Agente de suporte** (responde só com base em conteúdo aprovado da casa — FAQ/base de conhecimento editável — e encaminha exceções para humano).

## T16 — Analista do dono + Analista de influenciadores + Assistente de configuração
- Analista do dono: explica indicadores e variações citando período e fonte (consultas seguras já existentes, nunca SQL gerado).
- Analista de influenciadores: desempenho, comissões, divergências, relatório por parceiro (PDF/link da T12 quando existir).
- Assistente de configuração: guia instalação, conexão, canais e erros usando a documentação real do repositório como base.

## T17 — Agente de campanhas + Agente de imagens + Agente de operação
- Campanhas: rascunha, traduz e adapta para e-mail, push, pop-up e WhatsApp; passa por aprovação, consentimento e regras de canal.
- **Imagens:** gera imagens para bônus, campanhas, pop-ups e posts com a identidade da casa (cores, logo enviado pelo dono, proporções 1:1, 4:5, 9:16, 16:9), biblioteca de mídia por casa, uso direto no editor de mensagens. Provedor de imagem configurável (compatível com OpenAI `images`), consumo contado no saldo. Filtro de conteúdo (regras acima) antes de salvar.
- Operação: acompanha filas, depósitos/saques e eventos atrasados; cria alertas e tarefas; nada de dinheiro sem aprovação.

## T18 — Supervisor de agentes
Coordena tarefas, limites, fila única de aprovação, histórico, custo por agente/casa, pausa geral ("parar todos os agentes") e relatório diário dos agentes no Chefe no bolso.

## T19 — Pesquisa de concorrentes e diferenciais (pode rodar em paralelo, outra conversa)
Mapeie o que CRMs e plataformas de retenção de iGaming oferecem em 2026 (ex.: Optimove, Fast Track, Smartico, Xtremepush, Gamanza, Fieldstream, Customer.io/Braze usados por cassinos, plataformas chinesas 包网 com CRM embutido), principalmente **agentes de IA**, gamificação, missões/torneios, VIP, pagamentos e prevenção de fraude. Para cada um: o que faz, preço/modelo de cobrança quando público, fonte (link). Feche com **10 diferenciais propostos para o CAIYUAN** em ordem de valor/esforço, sem copiar marca nem texto. Entregue em `docs/pesquisa/CONCORRENTES-2026-11.…10754 tokens truncated…; não usar banco de produção nem dados de cliente. PR próprio para `main`, CI verde e estado registrado abaixo.

## T75 — Integrar e validar o pacote de trabalho CAIYUAN

Incorporar as orientações do pacote `caiyuan-codex-pack.zip` sem alterar código, site publicado, vídeos ou serviços da VPS. Conferir cada regra contra o repositório, remover afirmações não comprovadas, documentar o fluxo real de tutorial/VSL, corrigir divergências internas comerciais evidentes, registrar pendências que exigem decisão do dono ou revisão jurídica, e submeter o diff a QA. Abrir PR próprio para `main`; não fazer merge nesta tarefa.

## T76 — Auditoria geral de erros do CAIYUAN

Revisar código, dependências, segurança, RLS/escopo por casa, ingestão/PII, finanças, build, instalação/backup, documentação operacional e testes. Corrigir defeitos reproduzíveis com regressões; validar typecheck, suíte API com Postgres, demais pacotes, build web, i18n, env/compose e auditoria de dependências. Registrar pendências reais em BACKLOG, abrir PR próprio e não fazer merge nem deploy na VPS sem aprovação.

## T78 — Corrigir consulta das métricas da Central do Proprietário

O painel chama `GET /product-owner/overview` usando `qs()`, que já inclui `?`. Remover o separador duplicado que impede a API de receber `from`, `to` e `timezone`; manter o formato comum de query string para as demais telas.
- Incluir regressão que parseie a URL resultante e confirme os três parâmetros, inclusive um período de um único dia e fuso com `/`.
- Não inventar atividade quando a consulta funciona e não há registros; o globo só mostra os países e eventos que a API retorna.
- Sem mudança visual ou alteração no contrato da API. Rodar testes web, typecheck, i18n e build web quando houver espaço suficiente. Abrir PR próprio; não mesclar nem publicar na VPS sem a integração aprovada.

**Pronto quando:** a chamada não contém `??`, os parâmetros são lidos pela API, a regressão passa e o Estado registra branch/PR/verificações.

## T80 — Corrigir convite de teste com país “Outro”

O formulário da Central envia `country: "OTHER"` quando a opção é “Outro”, mas a API só aceitava códigos ISO de duas letras e rejeitava o convite antes de criá-lo. Normalizar `OTHER` para `null`, preservar USD/UTC e não atribuir país fictício aos dados sintéticos iniciais ou ao vivo. Cobrir criação, ativação e alimentação do teste com regressões. Abrir PR próprio; não mesclar nem publicar na VPS sem integração aprovada.

**Pronto quando:** convite “Outro” de 7 dias é criado e ativado, sem país atribuído; testes direcionados e CI passam.

## Estado

| Tarefa | Branch | PR | Resumo |
|---|---|---|---|
| T80 | codex/t80-outro-pais-convite | [#80](https://github.com/marketialize-lang/crm-igaming/pull/80) | `OTHER` normalizado para país desconhecido; regressões de convite e simulador. API build/typecheck, convite 5/5 e simulador 19/19 passaram; CI ainda precisa confirmar a suíte completa. Sem merge ou deploy. |
| T78 | codex/t78-owner-metrics | [#78](https://github.com/marketialize-lang/crm-igaming/pull/78) | Corrigida a composição da URL e adicionada regressão de período; testes web, typecheck, i18n e lint passaram. Build local pendente por espaço insuficiente; CI #78 em execução. Sem merge ou deploy. |
| T76 | codex/t76-auditoria-geral | [#76](https://github.com/marketialize-lang/crm-igaming/pull/76) | Auditoria ampla com achados corrigidos e regressões. Removeu o argumento inseguro `--tunnel TOKEN`, atualizou exemplos e oito vídeos existentes de instalação/instalação em nuvem nos quatro idiomas; regressão do instalador 3/3 e suíte API 557/557. Build Compose limpo reproduziu e corrigiu o erro por ausência de `patches/`; todos os serviços base/demo passaram em `docker compose --parallel 1 ... build`, e a CI #464 agora repete esse build. CI #464 passou completa: typecheck, testes, variáveis, i18n, Next (66 páginas) e Docker. Vídeos mantêm duração/áudio, H.264/AAC, 1920×1080, abaixo de 25 MiB e quadros revisados. Não houve deploy na VPS; pendências restantes no BACKLOG são decisões comerciais/jurídicas, dependências de operadores/provedores ou lacunas de cobertura. Auditoria não prova inexistência de todo defeito futuro. |
| T75 | codex/t75-caiyuan-workflow-pack | [#75](https://github.com/marketialize-lang/crm-igaming/pull/75) | Regras reconciliadas; guia real de vídeos/VSL; divergências e pendências registradas; CI #434 verde no commit b352069a |
| T70 | codex/t70-remover-comprar-licenca | [#70](https://github.com/marketialize-lang/crm-igaming/pull/70) | Botão de compra removido da faixa superior; contato com vendas preservado |
| T71 | codex/t71-editar-videos-tutoriais | [#71](https://github.com/marketialize-lang/crm-igaming/pull/71) | Vídeos existentes de instalação e Chefe no bolso atualizados em quatro idiomas; tutorial de licença conferido e mantido |
| T72 | codex/t72-vsl-trial-diagnosis | [#72](https://github.com/marketialize-lang/crm-igaming/pull/72) | VSL editada em quatro idiomas: convite individual, diagnóstico próprio por período, WhatsApp oficial e áudio/legendas sincronizados |
| T73 | codex/t73-convite-manual-sem-smtp | [#73](https://github.com/marketialize-lang/crm-igaming/pull/73) | Link de ativação copiável como fallback ao SMTP; typecheck/API/web e i18n aprovados; CI #427 falhou em `fase2.test.ts`, mas o #428 do PR e o #429 de `main` passaram sem reproduzir a falha |
| T69 | codex/t69-logo-whatsapp | [#69](https://github.com/marketialize-lang/crm-igaming/pull/69) | Ícone de marca do WhatsApp nos contatos de vendas e identificadores do canal |
| T68 | codex/t68-painel-proprietario | [#68](https://github.com/marketialize-lang/crm-igaming/pull/68) | Central privada com globo e métricas; gestão de avaliação por convite, ativação segura, sem cadastro público nem exportação de leads |
| T61 | codex/t61-conexao-api-guiada | [#62](https://github.com/marketialize-lang/crm-igaming/pull/62) | API de leitura guiada, amostras e monitoramento; tutoriais atualizados em quatro idiomas |
| T1 | wip/fase-1 → main | b96de4a (feito por Claude) | CI verde: typecheck, testes com Postgres, i18n e build |
| T2 | wip/fase-1 → main | b96de4a (feito por Claude) | Contrato em espanhol + sync-docs com es |
| T3 | codex/t3-revisao → main | [#1](https://github.com/marketialize-lang/crm-igaming/pull/1) | Revisão independente do cache, da fila, da VSL e da renderização dos tutoriais |
| T4 | — | (feito por Claude) | Varredura sem pendências: semelhanças pt/es são palavras iguais; divergências de variáveis são plurais ICU válidos |
| T5 | wip/fase-1 → main | 71f8545 (feito por Claude) | Loops pausados fora da tela (299→59 quadros/s), fonte sem bloqueio, rodapé acessível. Pendente: contraste do laranja da marca (decisão de design) e hreflang absoluto (falta o domínio) |
| T6 | codex/t6-player-vsl → main | [#6](https://github.com/marketialize-lang/crm-igaming/pull/6) | Barra contínua, busca sincronizada e retomada ou expansão por toque |
| T7 | codex/t7-diagnostico → main | [#5](https://github.com/marketialize-lang/crm-igaming/pull/5) | Diagnóstico interativo com quatro cenários, estimativas mensais e anuais e mensagem no WhatsApp |
| T8 | codex/t8-teste-2-dias → main | [#4](https://github.com/marketialize-lang/crm-igaming/pull/4) | Teste grátis padrão de 2 dias e lembretes a 24 h e 3 h da expiração |
| T10 | codex/t10-config → main | [#7](https://github.com/marketialize-lang/crm-igaming/pull/7) | Configuração alinhada e verificada automaticamente no CI |
| T11 | codex/t11-chargeback → main | [#10](https://github.com/marketialize-lang/crm-igaming/pull/10) | Painel com totais por casa, taxas por pagamento e origem e histórico de chargebacks |
| T12 | | | |
| T13 | codex/t13-desenho-agentes → main | [#9](https://github.com/marketialize-lang/crm-igaming/pull/9) | Auditoria das onze capacidades e desenho de permissões, dados, telas e testes para T14–T18 |

| T11 | | | |
| T12 | codex/t12-extrato-link → main | [#12](https://github.com/marketialize-lang/crm-igaming/pull/12) | Extrato público por link expirável e revogável, com comissão e códigos de jogadores |
| T13 | | | |

| T14 | | | |

| T13 | | | |
| T14 | codex/t14-saldo-tokens → main | [#11](https://github.com/marketialize-lang/crm-igaming/pull/11) | Saldo estimado, avisos, reservas, recarga via suporte e painel de consumo |
| T15 | codex/t15-criador-copiloto-suporte → main | [#13](https://github.com/marketialize-lang/crm-igaming/pull/13) | Agentes versionados por casa, copiloto, FAQ aprovada e encaminhamento humano |
| T16 | codex/t16-analistas-configuracao → main | [#14](https://github.com/marketialize-lang/crm-igaming/pull/14) | Análises por período para dono e parceiro e assistência baseada nos documentos da instalação |
| T17 | codex/t17-campanhas-imagens-operacao → main | [#16](https://github.com/marketialize-lang/crm-igaming/pull/16) | Rascunhos aprovados, biblioteca de imagens e tarefas de revisão da operação |

| T17 | codex/t17-campanhas-imagens-operacao → main | [PR](https://github.com/marketialize-lang/crm-igaming/compare/main...codex/t17-campanhas-imagens-operacao) | Rascunhos aprovados, biblioteca de imagens e tarefas de revisão da operação |

| T16 | codex/t16-analistas-configuracao → main | [PR](https://github.com/marketialize-lang/crm-igaming/compare/main...codex/t16-analistas-configuracao) | Análises por período para dono e parceiro e assistência baseada nos documentos da instalação |

| T15 | codex/t15-criador-copiloto-suporte → main | [PR](https://github.com/marketialize-lang/crm-igaming/compare/main...codex/t15-criador-copiloto-suporte) | Agentes versionados por casa, copiloto, FAQ aprovada e encaminhamento humano |

| T15 | | | |

| T16 | | | |

| T17 | | | |

| T18 | wip/fase-1 → main | (parcial, Claude) | Feito: `GET /ai/supervisor` (consumo hoje/mês, custo, falhas 7 d, última atividade por agente, com escopo de casas; aprovações pendentes), `PUT /ai/supervisor/pause` (pausa geral auditada; `complete()` recusa chamadas de agentes com 423), migração 0033, tela Configurações › IA › Supervisor, testes `ai-supervisor.test.ts`, selo removido da página. **Falta para o Codex:** linha dos agentes no relatório do Chefe no bolso e o roteiro do tutorial `ai-supervisor` |
| T19 | codex/t19-concorrentes → main | [#15](https://github.com/marketialize-lang/crm-igaming/pull/15) | Pesquisa de dez fornecedores e dez propostas priorizadas por valor e esforço |
| T20 | wip/fase-1 → main | (feito por Claude) | Seção 10 · Agentes de IA: 9 cards (supervisor com selo de próxima atualização), bônus de 100 milhões de tokens, calculadora de economia com a conta à vista, 4 idiomas |
| T21 | codex/t21-diagnostico-ao-vivo → main | [#8](https://github.com/marketialize-lang/crm-igaming/pull/8) | Contador ao vivo, revelação dos vazamentos, PNG e estimativas no WhatsApp |
| T22 | codex/t22-* → main | #17 #18 #19 #20 + Claude | Uma chave para texto e imagem com Testar separado, identidade e prompts de imagem, passo “Ativar agentes” no onboarding, 8 agentes de fábrica e 24 respostas-modelo; tutorial `ai-ready-agents` |
| T23 | codex/t23-* → main | #23 #24 + Claude | Teste intermitente corrigido na causa, `<main>`, alerta quando só a posição da baleia muda, ranking com consulta compartilhada por casa |
| T24 | codex/t24 → main | [#21](https://github.com/marketialize-lang/crm-igaming/pull/21) | Fila de exceções de pagamento por casa; tutorial `payment-exceptions` |
| T25 | codex/t25 → main | [#26](https://github.com/marketialize-lang/crm-igaming/pull/26) | Fechamento do parceiro com divergências e contestação pelo link; tutorial `partner-close` |
| T26 | codex/t26 → main | [#27](https://github.com/marketialize-lang/crm-igaming/pull/27) | Validar minha integração com nota de prontidão; tutorial `integration-validation` |
| T27 | codex/t27 → main | [#28](https://github.com/marketialize-lang/crm-igaming/pull/28) | Prévia de alcance e bloqueios com revalidação no envio; tutorial `campaign-reach-preview` |
| T28 | wip/fase-1 → main | (feito por Claude) | Análises do dono e de parceiros: conferência de cada número contra as evidências (aviso na tela quando não bate), consulta nomeada, casa, link "ver no painel" no mesmo período e custo em tokens da execução. **Falta:** mesma conferência no Chefe no bolso e roteiro `ai-verified-report` |
| T29 | wip/fase-1 → main | (feito por Claude) | Coluna “Margem incremental” na Prova de lucro: lucro incremental (já sem bônus, royalty, taxas, imposto e comissões) − chargebacks incrementais (tratados × controle na janela) − custo do WhatsApp pago da automação, com intervalo e aviso dos custos não cadastrados. **Falta:** roteiro `journey-margin` |
| T30 | codex/t30-fila-vip → main | [#30](https://github.com/marketialize-lang/crm-igaming/pull/30) | Fila VIP por casa com SLA por nível, prioridade pela situação da conta e espera, atribuição, resolução e alertas no Chefe no bolso; oferta direta indisponível e pendências registradas no BACKLOG |
| T31 | codex/t31-criativos → main | [#29](https://github.com/marketialize-lang/crm-igaming/pull/29) | Criativos versionados e rastreáveis por casa/canal, revisão humana, uso restrito a versões aprovadas e restauração com nova aprovação; tutorial `creative-versions` |
| T32 | wip/fase-1 → main | (feito por Claude) | Guia de canais grátis em espanhol (assistente e painel apontam para ele), filtro de dados pessoais em texto livre nos 4 idiomas, extrato do influenciador em PDF, prévia pública com cache de 60 s por casa |
| T33 | codex/t33-conciliacao → main | [#32](https://github.com/marketialize-lang/crm-igaming/pull/32) | Conciliação CSV por provedor e casa, pareamento e sete divergências com resolução auditada; migração 0038 e tutorial em quatro idiomas |
| T34 | codex/t34-missoes → main | [#31](https://github.com/marketialize-lang/crm-igaming/pull/31) | Missões com orçamento, controle, concessão idempotente e bloqueios de jogo responsável; SDK e tutorial em 4 idiomas; torneios no BACKLOG |

| T35 | codex/t35-gamificacao → main | [#38](https://github.com/marketialize-lang/crm-igaming/pull/38) | Gamificação estendendo T34: desafios, níveis/pontos, moedas/loja, roleta, torneio, SDK e Prova de lucro; migração 0040, eventos responsáveis assinados e tutorial em 4 idiomas; CI #252 verde |

| T36 | codex/t36-agentes-treinados → main | [#33](https://github.com/marketialize-lang/crm-igaming/pull/33) | Nove agentes com manuais e exemplos em quatro idiomas, regras por casa com RLS, base revisável, avaliação simulada e Saúde dos agentes |
| T38 | codex/t38-cascata-lucro → main | [#34](https://github.com/marketialize-lang/crm-igaming/pull/34) | Cascata de lucro com cálculo único, drill-down, alertas, exportação e relatórios multicanal em quatro idiomas; tutorial `ngr-waterfall` |
| T41 | codex/t41-fila-vip-ofertas-auditadas → main | [#39](https://github.com/marketialize-lang/crm-igaming/pull/39) | Ofertas da fila VIP com aprovação auditada, rechecagem no despacho, revisão e decisão na fila; tutorial nos quatro idiomas |
| T42 | codex/t42-proxima-melhor-acao → main | [#40](https://github.com/marketialize-lang/crm-igaming/pull/40) | Próxima melhor ação por jogador com prova segmentada, custo e consentimento por canal, bloqueios RG e aprovação auditada; tutorial `next-best-action` |
| T43 | codex/t43-caixa-mensagens-site → main | [#41](https://github.com/marketialize-lang/crm-igaming/pull/41) | Caixa de entrada autenticada no SDK e API, canal gratuito em jornadas, custo zero, gates RG/consentimento e tutorial `player-inbox`; CI verde e PR integrado em main |

| T44 | codex/t44-imagens-modelos-bm → main | [#43](https://github.com/marketialize-lang/crm-igaming/pull/43) | Imagens versionadas aprovadas em modelos WhatsApp/BM, validação por casa/canal, upload Meta e URL assinada |
| T46 | codex/t46-traducoes → main | [#45](https://github.com/marketialize-lang/crm-igaming/pull/45) | Revisão das traduções do painel e do site, com chinês de iGaming natural e resíduos em português corrigidos |
| T47 | codex/t47-contrato → main | [#46](https://github.com/marketialize-lang/crm-igaming/pull/46) | Minutas de licença vitalícia em quatro idiomas com escopo de suporte, dados e conformidade local |

| T39 | codex/t39-licenca-suporte → main | [#37](https://github.com/marketialize-lang/crm-igaming/pull/37) | Licença padrão vitalícia e ilimitada com todos os módulos, suporte por chamados e atualizações futuras grátis |

| T35 | | | |
| T36 | | | |
| T37 | codex/t37-instalacao → main | [#35](https://github.com/marketialize-lang/crm-igaming/pull/35) | Instalação guiada multiplataforma, doctor.sh/doctor.ps1, documentação em 4 idiomas e 6 roteiros de tutorial |

| T40 | codex/t40-conciliacao-api-webhook → main | [#36](https://github.com/marketialize-lang/crm-igaming/pull/36) | Webhook HMAC e polling API com adaptadores, proteção contra replay e divergências na tela da T33 |

| T48 | codex/t48-demo-sem-brasil → main | [#44](https://github.com/marketialize-lang/crm-igaming/pull/44) | Dados de demonstração atualizados para Colômbia (COP, Bogotá, nomes e pagamentos locais); CI #310 verde |
| T49 | codex/t49-teste-instalador | [#48](https://github.com/marketialize-lang/crm-igaming/pull/48) | Parcial/bloqueada: opções do instalador corrigidas; ensaio interrompido por disco (3/40 GB); asserção temporal instável de V11-5 removida |
| T45 | codex/t45-revisao-codigo → main | [#47](https://github.com/marketialize-lang/crm-igaming/pull/47) | Achados de RG em gamificação, VIP, próxima ação e inbox corrigidos com testes; CI #320 verde |
| T52 | codex/t52-conexao-leigo → main | [#49](https://github.com/marketialize-lang/crm-igaming/pull/49) | Implementada: seis relatórios, URL agendada, pixel em tabela própria, depósitos não confirmados, chaves externas e docs em 4 idiomas; CI #47241113934 verde. Roteiros `connect-brand` e `connect-platform` precisam renderizar as cenas listadas no PR |
| T53 | codex/t53-casa-nova → main | [#50](https://github.com/marketialize-lang/crm-igaming/pull/50) | Clonagem segura (segredos removidos, ofertas inativas), convite técnico por sete dias e conta compartilhável no radar; CI #47249746685 verde |
| T55 | codex/t55-menu-lateral-expansivel → main | [#55](https://github.com/marketialize-lang/crm-igaming/pull/55) | Menu desktop com ícones e nomes, preferência persistida, quatro idiomas e CI verde |
| T56 | codex/t56-atualizador-backup-rls → main | [#56](https://github.com/marketialize-lang/crm-igaming/pull/56) | Backup e rollback completos de tabelas com FORCE RLS, sem alterar permissões da API |
| T64 | codex/t64-diagnostico-operacao → main | [#64](https://github.com/marketialize-lang/crm-igaming/pull/64) | Consultoria importável no navegador, métricas por período/fuso, comparações e cobertura explícita; validações web e i18n aprovadas |
| T65 | codex/t65-periodos-operacao → main | [#65](https://github.com/marketialize-lang/crm-igaming/pull/65) | Painel e telas operacionais com período, fuso, datas de marcos e escopo explícito de cada métrica |
| T66 | codex/t66-globo-operacoes-vivas → main | [#66](https://github.com/marketialize-lang/crm-igaming/pull/66) | Globo por país principal da casa, totais no período e feed ao vivo somente de depósitos confirmados sem dados pessoais |
| T67 | codex/t67-globo-imersivo → main | [#67](https://github.com/marketialize-lang/crm-igaming/pull/67) | Globo cartográfico rotativo e arrastável; status real do canal do CRM; feed agregado e sem dados pessoais; guia do Painel atualizado nos quatro idiomas |
