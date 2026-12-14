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
Mapeie o que CRMs e plataformas de retenção de iGaming oferecem em 2026 (ex.: Optimove, Fast Track, Smartico, Xtremepush, Gamanza, Fieldstream, Customer.io/Braze usados por cassinos, plataformas chinesas 包网 com CRM embutido), principalmente **agentes de IA**, gamificação, missões/torneios, VIP, pagamentos e prevenção de fraude. Para cada um: o que faz, preço/modelo de cobrança quando público, fonte (link). Feche com **10 diferenciais propostos para o CAIYUAN** em ordem de valor/esforço, sem copiar marca nem texto. Entregue em `docs/pesquisa/CONCORRENTES-2026-11.md` (PR só com o documento). Fatos sem fonte ficam marcados como "não confirmado".

## T20 — Página de vendas: seção "Agentes de IA" + bônus de 100 milhões de tokens (prioridade alta, depois da T14)
**Onde:** nova seção logo depois de `#diagnostico`, `id="agentes"`, no sistema visual da página (sem estilo novo; renumere os índices).
**Conteúdo:**
- Os agentes (copiloto do atendente, suporte, analista do dono, campanhas, imagens, operação, influenciadores, configuração, supervisor): para cada um, **o que faz por você em uma frase concreta** e um ícone simples. Destaque: "crie quantos agentes quiser", "cada um com limite de gasto" e "nada vai para o jogador sem a sua aprovação".
- **Bônus de compra:** "100 milhões de tokens de bônus na compra" em destaque, com nota curta explicando que os tokens são usados pelos agentes de IA e que o painel avisa antes de acabar.
- **Quanto economiza (calculadora, como na T7):** campos "pessoas no atendimento/suporte", "custo mensal por pessoa" (moeda), "horas por semana gastas escrevendo campanhas e relatórios"; controle deslizante "parte do trabalho repetitivo que os agentes assumem" (padrão 30 %, visível, rotulado como premissa ajustável). Mostre a conta e o resultado mensal e anual como **estimativa**. Proibido dizer que substitui pessoas por completo ou citar números de mercado.
- Se algum agente ainda não estiver no `main` quando você fizer esta tarefa, mostre o selo "chega na próxima atualização, incluída na licença" só nele.
**Idiomas:** `site/i18n/extra.py` + `python3 site/i18n/build.py`. **Pronto quando:** capturas celular e desktop nos 4 idiomas no PR, sem erro de console.

## T21 — Diagnóstico com "efeito uau" (prioridade alta, antes da T13)
Pedido do Rafael: o dono bota os números e vê algo que **nunca viu**, e já converte ali. Em cima da seção `#diagnostico` (T7):
1. **Contador ao vivo:** "Enquanto você está nesta página, sua casa deixou **R$ X** na mesa", subindo em tempo real a partir da estimativa mensal **dele** (mensal ÷ 30 ÷ 24 ÷ 3600 por segundo, desde que abriu a página). Mostrar a conta em letra pequena.
2. **Revelação animada:** ao preencher, os vazamentos entram um a um, com o valor contando de 0 até o resultado e uma barra proporcional ao tamanho de cada vazamento; o maior ganha destaque.
3. **Parâmetros de mercado só com fonte:** pesquise referências públicas (taxa de 1º depósito sobre cadastro, taxa de 2º depósito, custo de bônus sobre GGR) em fontes verificáveis (relatórios de setor, artigos de fornecedores conhecidos). Se achar, mostre ao lado do campo "referência: X a Y% (fonte, ano)" com link; se não achar fonte boa para um campo, **não mostre nada** nesse campo. Registre as fontes em `docs/pesquisa/REFERENCIAS-DIAGNOSTICO.md`.
4. **"Baixar meu diagnóstico":** gera no navegador uma imagem (PNG, 1080×1350) com o resultado, os vazamentos e a marca CAIYUAN, para o dono salvar ou mandar para o sócio. Nada sai do navegador.
5. Mantém o botão de WhatsApp com os números na mensagem e acrescenta o total estimado.
Mesmas regras da T7: tudo rotulado como estimativa, sem prometer resultado, 4 idiomas via `extra.py` + `build.py`, capturas no PR.

---

# Rodada 5 — tudo com tokens, agentes prontos de fábrica, pendências e diferenciais (30/11/2026)

Decisão do Rafael: **tudo funciona com tokens**. O cliente só cola a chave de tokens que comprou do vendedor e os agentes já estão prontos para trabalhar. Nada pago, nada de chave real no repositório.

## T18 — Supervisor de agentes (pendente da rodada 4)
Como descrito na rodada 4. Ao terminar, remova o selo "Chega na próxima atualização" do card Supervisor em `site/index.html` (seção `#agentes`) e rode `python3 site/i18n/build.py`. Escreva o roteiro do tutorial (`ai-supervisor`).

## T22 — Agentes prontos de fábrica + uma chave só (prioridade alta)
1. **Uma chave para tudo:** na configuração de IA, o modo "Tokens do vendedor" pede só a chave (a URL base vem de `VENDOR_AI_BASE_URL`). A mesma chave serve para texto **e imagem** (endpoint de imagens compatível com OpenAI na mesma base). O botão "Testar" valida texto e imagem separadamente e diz qual falhou. Sem a variável configurada, continua o modo atual (BYOK).
2. **Agentes de fábrica:** ao ativar a IA numa casa, o CRM cria os 9 agentes já configurados (nome, instruções de sistema caprichadas nos 4 idiomas, ferramentas permitidas, autonomia `aprovar`, tetos diários/mensais conservadores). O dono pode editar, duplicar, pausar ou restaurar o padrão. Versões e auditoria como no criador.
3. **Base de conhecimento inicial do Suporte:** respostas-modelo em pt/en/zh/es para depósito, saque, bônus e rollover, verificação de conta (KYC), limites e jogo responsável, autoexclusão e contato humano. Marcadas como "modelo — revise antes de ativar"; o agente de Suporte só usa as que o dono marcar como aprovadas.
4. **Identidade visual inicial do agente de Imagens:** pega as cores e o logo já cadastrados na casa; formatos 1:1, 4:5, 9:16, 16:9 prontos; prompts-base para bônus de boas-vindas, recarga, rodadas grátis e reativação (sem promessa de ganho, sem dinheiro "garantido", sem pessoas menores de idade).
5. **Assistente de primeira configuração:** no onboarding, um passo "Ativar agentes" (colar chave → testar → agentes criados → ver custo estimado por agente/dia).
6. Testes: criação idempotente por casa, isolamento entre tenants, falha de imagem sem quebrar texto, nenhum envio sem aprovação. Roteiro do tutorial `ai-ready-agents`.

## T23 — Pendências técnicas (prioridade alta)
- Achar a causa do teste intermitente `fase2 › campanha: grupo de controle, link rastreado…` (falhou com `Cannot read properties of null (reading '1')` em `body.match(/\/r\/…/)`). Corrigir a causa, não o teste.
- Alerta "baleia esfriando" quando só o ranking muda (BACKLOG).
- Uma consulta só por casa quando o cache do ranking vence (single-flight por processo) (BACKLOG).
- Página: marco `<main>` e o que o Lighthouse de acessibilidade ainda apontar (sem mexer em cores da marca).

## T24 — Fila de exceções de pagamento (diferencial 1 da T19)
PIX/depósitos pendentes, saques atrasados (SLA configurável) e chargebacks numa fila só por casa, filtrável por gateway e origem, com responsável, prazo e status. Nunca segura nem atrasa saque: só organiza e avisa. Agente de Operação pode criar itens; humano resolve.

## T25 — Fechamento de parceiro com trilha de divergências (diferencial 2)
Fechamento mensal por influenciador/afiliado: comissão, atribuição, chargebacks e estornos por período; divergências com motivo; contestação documentada (pelo extrato por link, sem dados de jogador); estados pendente → aprovado → pago.

## T26 — Validação do conector antes de operar (diferencial 4)
Relatório nos 4 idiomas do que a integração está enviando: eventos faltantes, duplicados, atrasados, moeda e fuso errados, campos obrigatórios. Botão "Validar minha integração" em Integrações, com nota de prontidão e lista do que corrigir.

## T27 — Prévia de alcance e bloqueios da campanha (diferencial 5)
Antes de aprovar uma campanha/régua: quantos recebem e quantos ficam de fora, com o motivo (sem consentimento, autoexclusão, trava de risco, canal sem contato, limite de frequência). Revalidar no momento do envio.

Cada tarefa: PR próprio, CI verde, 4 idiomas, roteiro de tutorial quando for função nova, Estado e BACKLOG atualizados.

# Rodada 6 — diferenciais restantes e pendências do BACKLOG (01/12/2026)

Rodada 5 concluída e no `main`. Agora os diferenciais 3, 6, 7 e 9 da T19 (`docs/pesquisa/CONCORRENTES-2026-11.md`) e itens técnicos do BACKLOG. Mesmas regras: nada pago, nada de chave real, jogo responsável sempre por cima, nunca usar perda/salário do jogador como critério de contato.

## T28 — Relatório do dono com números verificáveis (diferencial 3)
Toda resposta do Analista do dono (e do Chefe no bolso quando vier da IA) traz: casa, período, nome da consulta aprovada usada, link "ver no painel" que abre a tela com os mesmos filtros, e custo em tokens da execução. O agente só responde números vindos das ferramentas (nunca inventa); quando faltar dado, diz o que falta. Sugestões que virarem ação vão para a fila de aprovação auditada. Teste: número da resposta = número do painel para o mesmo filtro. Roteiro de tutorial `ai-verified-report`.

## T29 — Margem incremental por jornada (diferencial 6)
Para cada régua/campanha com grupo de controle: receita incremental menos custos (bônus, canal/BM, comissão de parceiro, taxa de gateway, chargeback, royalty) = margem incremental, com janela de medição, intervalo de incerteza e lista de custos que faltam cadastrar. Reaproveite a prova de lucro e o financeiro existentes; não duplique cálculo. Tela em Automação › Resultado e coluna nova na lista de réguas. Roteiro `journey-margin`.

## T30 — VIP com fila de atendimento e prazo (diferencial 7)
Fila do gerente VIP por casa: pendências de atendimento e de pagamento dos jogadores VIP/baleia ordenadas por prazo (SLA configurável por nível), com responsável, status e alerta de prazo vencendo (Chefe no bolso). Ofertas a partir da fila passam por consentimento, jogo responsável, limites e aprovação. Prioridade por situação da conta e tempo de espera, **nunca** por perda do jogador. Roteiro `vip-service-queue`.

## T31 — Criativos rastreáveis por casa e canal (diferencial 9)
Na biblioteca de imagens: versão, idioma, formato, modelo/custo de geração, quem aprovou e quando. Checagem antes do uso (logo/cores da casa, texto proibido: ganho garantido, menores, promessa de dinheiro). Só a versão aprovada aparece para escolher em campanha; histórico de versões com restaurar. Feche também o item do BACKLOG de mídia aprovada no cabeçalho dos modelos WhatsApp/BM se couber. Roteiro `creative-versions`.

## T32 — Pendências do BACKLOG (média/baixa) · **feita por Claude em 01/12, Codex não precisa fazer**
- Detecção de dados pessoais em texto livre antes da análise de conversas (`rg-guard.ts`): endereços, telefones em formatos asiáticos, nomes de terceiros quando possível; testes nos 4 idiomas.
- Traduzir `docs/CANAIS-GRATIS.md` para espanhol (`docs/es/`) e apontar o assistente para ele.
- Extrato do influenciador: oferecer PDF além do CSV (ou registrar por que não).
- Medir/limitar o custo da prévia pública de comissão em casas grandes (cache curto por link).

Cada tarefa: PR próprio, CI verde, 4 idiomas, roteiro de tutorial quando for função nova, Estado e BACKLOG atualizados.

# Rodada 7 — últimos diferenciais (01/12/2026)

Rodada 6 concluída e no `main`. Faltam os diferenciais 8 e 10 da T19 (`docs/pesquisa/CONCORRENTES-2026-11.md`). Mesmas regras: nada pago, nada de chave real, jogo responsável sempre por cima, nunca usar perda/salário do jogador como critério.

## T33 — Conciliação de pagamentos com os arquivos dos provedores (diferencial 8)
Em Financeiro › Conciliação: importar CSV/extrato do provedor de pagamento por casa (mapeamento de colunas salvo por provedor: id da transação, data, valor, moeda, taxa, status). Parear com `transactions` do CRM (id externo, depois valor+data±tolerância) e sinalizar: sem par no CRM, sem par no extrato, duplicata, diferença de valor, taxa diferente da cadastrada em custos, diferença cambial, repasse pendente. O financeiro marca cada divergência como resolvida (com nota) — auditado. Reaproveite a conciliação e os custos que já existem; não duplique. Arquivo só processado em memória/servidor do cliente, sem envio externo. Testes com CSV de exemplo (pt/en, vírgula e ponto decimal). Roteiro `payment-reconciliation`. Migração com o próximo número livre (hoje 0038).

## T34 — Missões grátis com orçamento e elegibilidade (diferencial 10)
Missões simples e gratuitas por casa (completar segurança da conta, confirmar e-mail/telefone, ler uma orientação de jogo responsável, primeiro depósito confirmado quando permitido pela regra da casa). Cada missão: público elegível, período, recompensa (bônus existente), orçamento total e por jogador, limite de concessões, grupo de controle. Progresso visível para o jogador pelo SDK do site; concessão idempotente com detecção de concessão repetida; autoexcluído/risco nunca recebe. Painel com conclusão × controle, orçamento gasto e concessões bloqueadas. Torneios ficam fora (registrar no BACKLOG). Roteiro `free-missions`.

Cada tarefa: PR próprio, CI verde, 4 idiomas, Estado e BACKLOG atualizados.

# Rodada 8 — gamificação completa e agentes treinados (01/12/2026)

Rodada 7 concluída (T33 e T34 no `main`). Referência de mercado: Fast Track Rewards (https://www.fasttrack.ai/pt-br/rewards) descreve desafios (logins consecutivos, aposte e ganhe, deposite e ganhe, vitórias consecutivas, multiplicadores, total de giros), torneios com ranking ao vivo e multimarca, roletas com elegibilidade, progressão em níveis com pontos e missões, moedas virtuais com loja e bônus gamificados. A página deles **não** mostra controles de jogo responsável: aqui isso é obrigatório e é diferencial. Mesmas regras de sempre: nada pago, nada de chave real, jogo responsável por cima de tudo, nunca usar perda/salário do jogador como critério, nunca premiar perda ("perca X e ganhe").

## T35 — Gamificação completa (estende as missões da T34, não duplica)
- **Desafios**: tipos logins consecutivos, aposte e ganhe, deposite e ganhe (desligado por padrão, com aviso), vitórias consecutivas, total de giros, completar segurança da conta. Meta, prazo, prêmio (bônus/rodadas existentes ou moedas), progresso em tempo real a cada evento.
- **Níveis e pontos**: progressão por pontos com níveis configuráveis por casa (nome, ícone, benefícios), pontos que expiram (configurável), histórico auditável.
- **Moeda da casa e loja**: ganhar, gastar e, se a casa ligar, presentear; loja com itens (bônus existentes, rodadas, brindes não monetários), estoque e teto por jogador.
- **Torneios e ranking**: ranking ao vivo por pontuação de giros/apostas/multiplicador, faixas de prêmio, vagas, multimarca opcional; anti-fraude (contas ligadas pelo mesmo aparelho/documento não pontuam juntas).
- **Roleta**: prêmios com pesos e probabilidade exibida ao jogador, elegibilidade e limite por dia.
- **Widgets do SDK do site**: barra de progresso, desafios do dia, ranking, roleta e loja, nos 4 idiomas, com token assinado (mesmo padrão da T34).
- **Controles**: orçamento total e por jogador em cada mecânica; grupo de controle; resultado em lucro real na Prova de lucro; autoexcluído, risco de dano, pausa de jogo responsável e limite de depósito ativo **nunca entram** e somem do ranking; limite diário de tempo/participação configurável; nada que estimule correr atrás de perda.
- Painel "Gamificação" com tudo isso, 4 idiomas, migração com o próximo número livre (hoje 0040), RLS (ENABLE + FORCE + tenant_isolation). Roteiro `gamification.json` + entrada no `catalog.json`.

## T36 — Agentes de IA treinados de verdade (a casa só coloca os tokens)
- Para cada um dos 8 agentes de fábrica (e um 9º novo, **Gamificação**, que sugere desafios/torneios e calcula o custo com o orçamento): manual de trabalho completo (objetivo, o que pode e o que não pode, quando passar para humano, formato de saída), **exemplos de entrada e saída nos 4 idiomas** (no mínimo 6 por agente) e regras da casa preenchíveis (tom, nome da marca, horários, política de saque/bônus).
- **Base de conhecimento pronta**: gerar artigos aprovados a partir dos docs e tutoriais do produto (para o agente de Configuração) e ampliar as respostas-modelo do Suporte (depósito, saque, verificação, bônus, rodadas, missões/níveis, jogo responsável, limites, autoexclusão), 4 idiomas, entrando como "para revisar".
- **Avaliação automática**: conjunto de casos de teste por agente (respostas esperadas, proibições: prometer ganho, pedir senha/cartão, incentivar jogo de risco, inventar número) rodando no CI com provedor simulado, e uma tela "Saúde dos agentes" mostrando aprovação nos testes e última verificação.
- Tutorial `ai-agents-trained.json` + entrada no `catalog.json`. Atualizar `docs/IA.md`.

Cada tarefa: PR próprio, CI verde, 4 idiomas, Estado e BACKLOG atualizados. As duas rodam em paralelo: T35 não mexe em `apps/api/src/ai/**`; T36 não mexe em missões/gamificação (só lê, para o agente de Gamificação, via API pública do serviço).

## Rodada 9 — nova oferta (01/12, 14h): licença única de US$ 2.997, Pix ou USDT, o técnico do cliente instala, suporte vitalício e atualizações grátis

Decisão do dono: **sem garantia de devolução, sem instalação feita pelo vendedor, sem renovação e sem 15%**. O comprador paga uma vez, recebe o código, o técnico de TI dele instala seguindo os vídeos, e tem suporte vitalício e atualizações futuras grátis. As três tarefas abaixo rodam em paralelo e não mexem nos mesmos arquivos.

## T37 — Instalação por qualquer técnico, em qualquer sistema, com vídeo para cada um
- `infra/install.sh` vira instalador guiado de um comando (perguntas: domínio, modo Tunnel/HTTPS/local, idioma, e-mail do admin), idempotente, com checagem prévia (CPU, RAM, disco, portas, Docker) e mensagem clara em 4 idiomas para cada falha. Ao final mostra a URL, o usuário admin e o próximo passo.
- Suporte testado a: **Ubuntu 22/24, Debian 12, Rocky/Alma 9, Amazon Linux 2023, 宝塔面板 (aaPanel/BT Panel, muito usado por operadores chineses), Windows Server 2022 e Windows 11 com WSL2 + Docker Desktop, macOS (só para teste)**. Para cada um: seção em `docs/INSTALACAO.md` (e en/zh/es) com comandos exatos, prints em texto do que aparece e "se der erro X, faça Y".
- `scripts/doctor.sh` (e `doctor.ps1` para Windows): diagnóstico pós-instalação que testa banco, Redis, filas, recebimento de evento de teste, HTTPS e licença, e imprime um relatório para mandar ao suporte (sem segredos).
- Tutoriais em vídeo (roteiros JSON + entradas no `catalog.json`, mesmo padrão dos atuais): `install-ubuntu`, `install-baota`, `install-windows`, `install-cloud` (AWS/Aliyun/Tencent/Hetzner, criando a VPS), `connect-platform` (ligar a plataforma da casa e ver o primeiro evento) e `update-and-backup`. Precisam mostrar os comandos na tela do terminal e funcionar para quem nunca viu o sistema.
- Remover de docs e textos do produto qualquer promessa de "instalação feita pelo vendedor" ou "instalação com você".

## T38 — Do GGR ao lucro líquido, com relatórios enviados pelos agentes (nível Fast Track ou acima)
- Tela **"Do GGR ao lucro"** (cascata/waterfall) por casa, país, canal de aquisição, provedor de jogo, afiliado e período: GGR → bônus → **NGR** → imposto do país → taxa de pagamento por método → royalty do provedor → comissão de afiliado/influenciador → chargebacks → custo de envio por canal (WhatsApp, SMS, e-mail, push) → custo de IA → custo de equipe (folha) → **lucro líquido**. Cada barra clicável mostra a consulta e os lançamentos de origem. Reusar `money/`, `finance/`, `profit/`, `uplift/`; não duplicar cálculo, criar uma função única `netProfitWaterfall()` e fazer as telas existentes usarem ela.
- Comparação com período anterior e com meta; alerta quando um custo sobe acima do normal (ex.: taxa de pagamento ou bônus/GGR).
- **Relatórios enviados pelos agentes**: diário, semanal e mensal, por Telegram, WhatsApp (onde autorizado) e e-mail, em 4 idiomas, com a cascata, os 3 maiores ganhos e perdas, o que cada agente e automação fez no período e o resultado medido (lucro incremental da Prova de lucro), e os números verificados pelo `verify-numbers`. Configurável por usuário (quem recebe o quê). Botão "baixar PDF/CSV".
- Testes com dados conhecidos verificando cada degrau da cascata. Tutorial `ngr-waterfall.json` + catálogo. Atualizar `docs/FINANCEIRO.md`.

## T39 — Licença vitalícia de verdade e suporte vitalício dentro do produto
- Licença: emissão padrão **sem data de validade e sem limite de casas** (`expiresAt=null`, `maxBrands=null`), todos os módulos; a licença de teste de 2 dias continua igual. Remover do produto, dos docs (pt/en/zh/es) e do site qualquer menção a renovação, 15%, cobrança por casa, por jogador ou por mês.
- Tela **Suporte** no painel: abrir chamado para o vendedor (assunto, descrição, anexar o relatório do `doctor`), histórico, status, canais configuráveis pelo vendedor (Telegram, WhatsApp, e-mail). Sem enviar dados de jogador.
- Tela **Atualizações**: canal de atualização gratuito, novidades da versão nos 4 idiomas, botão que roda o `update.sh` com volta automática (já existe; só deixar visível e explicado). Texto: "Atualizações futuras grátis, para sempre."
- `docs/venda/SUPORTE-VITALICIO.md` (4 idiomas): o que o suporte cobre (dúvidas de uso, erros do sistema, ajuda ao técnico na instalação por mensagem, atualizações) e o que não cobre (desenvolvimento sob medida, operar a casa pelo cliente, servidor e contas de terceiros). Prazo de primeira resposta em dias úteis, configurável.
- Testes da licença sem validade e sem limite de casas.

Cada tarefa: PR próprio, CI verde, 4 idiomas, Estado e BACKLOG atualizados. Migrações: próximo número livre depois das que existirem em main.

## Rodada 10 — fila do Chefe de obra (plugin CAIYUAN Dev Team)

Fila para o Chefe de obra puxar quando T35 a T39 estiverem em PR. Uma tarefa por vez por sessão, PR próprio, CI verde, 4 idiomas, Estado e BACKLOG atualizados. Não começar uma tarefa que já tenha branch `codex/tNN-*` aberta.

## T40 — Conciliação de pagamentos por API e webhook
- Item do BACKLOG (média): além dos arquivos da T33, receber as liquidações por webhook assinado e por consulta periódica à API dos provedores (adaptadores com contrato comum; implementar um genérico configurável por JSON e deixar os específicos como exemplo). Mesma tela e mesmas divergências da T33. Testes com assinatura inválida, repetição e fora de ordem.

## T41 — Fila VIP com ofertas auditadas e tutorial
- Itens do BACKLOG: qualquer oferta iniciada pela fila VIP passa pelo fluxo de aprovação auditado, com nova conferência de consentimento, jogo responsável e limite; registrar `vip-service-queue` no `catalog.json` e gerar o roteiro do tutorial.

## T42 — Próxima melhor ação por jogador
- No perfil do jogador e na fila do dia: uma recomendação de ação (mensagem, oferta, ligação VIP, nada) com o lucro incremental esperado vindo da Prova de lucro e dos grupos de controle, o motivo em linguagem simples e o custo. Nunca recomenda nada para autoexcluído ou em risco; "não fazer nada" é opção válida quando o incremental é negativo. Botão que manda para aprovação. Testes e tutorial `next-best-action.json`.

## T43 — Caixa de mensagens do jogador no site
- Widget do SDK: caixa de entrada no site da casa com as mensagens e ofertas do jogador (lidas/não lidas, expiração), nos 4 idiomas, token assinado, respeitando consentimento e jogo responsável. Canal novo "inbox" nas réguas, com custo zero e medição na Prova de lucro. Tutorial `player-inbox.json`.

## T44 — Imagens da biblioteca nos modelos de WhatsApp/BM
- Item do BACKLOG (baixa): usar as imagens versionadas da T31 no cabeçalho de mídia dos modelos WhatsApp/BM, com rastreio por casa e canal.

## Rodada 11 — revisão final antes de vender (01/12, 22h45)

Pedido do dono: deixar tudo corrigido. Uma tarefa por PR, CI verde, sem mexer em `site/index.html` (a página é do Claude; traduções da página ficam em `site/i18n/extra.py`).

## T45 — Revisão de código das tarefas T35 a T44 (qa-revisor + backend + frontend)
- Ler o diff de cada uma (PRs #31 a #43 no histórico do main) procurando: RLS faltando ou errada, consulta sem `brand_id`/tenant, rota sem permissão, segredo ou dado pessoal em log, falta de teste para caminho de erro, condição de corrida, jogo responsável (autoexcluído ou em risco recebendo oferta, missão, torneio, roleta ou mensagem; algo que premie perda), número inventado em tela ou relatório, texto sem tradução nos 4 idiomas, tela quebrada no celular.
- Corrigir tudo o que achar, com teste para cada correção. Registrar em `docs/codex/REVISAO-T35-T44.md` o que foi encontrado e corrigido.

## T46 — Revisão das traduções (docs-tutoriais)
- Revisar `site/i18n/extra.py` (en, zh, es da página de vendas) e `apps/web/messages/*.json`: chinês simplificado natural para dono de casa de apostas chinês (termos do setor: 平台, 会员, 充值, 提现, 代理, 返水, 流水), espanhol neutro da América Latina, inglês de negócios. Corrigir frases literais, termos inconsistentes, chaves faltando e textos em português dentro de outro idioma. Em `extra.py`, não usar apóstrofo em textos que vão dentro de JavaScript. Rodar `python3 site/i18n/build.py` e conferir que nada ficou sem tradução.

## T47 — Contrato de licença e termos (docs-tutoriais)
- `docs/venda/CONTRATO-LICENCA.md` em pt/en/zh/es: licença vitalícia do código-fonte, uso em casas ilimitadas, permissão para modificar, proibição de revender o CAIYUAN como produto próprio, suporte vitalício com o escopo de `SUPORTE-VITALICIO.md`, atualizações grátis, sem garantia de resultado financeiro, responsabilidade do comprador pela licença de jogo e pelas leis do país onde opera (incluindo a proibição no Brasil pela MP 1.394/2026), proteção de dados, pagamento único por Pix ou USDT, sem reembolso após a entrega do código. Marcar no topo: "Modelo para revisão de advogado".

## T48 — Dados de demonstração sem Brasil (instalacao-devops)
- Em `apps/api/src/scripts/seed*.ts`, `scripts/tutorials/demo-*.py`, `demo-up.sh`, `capture.py` e `scripts/qa/v1-ui.py`: trocar a casa "Casa Brasil" por "Casa Colômbia" (moeda COP, fuso America/Bogota, bancos e métodos de pagamento colombianos, nomes de jogadores latino-americanos), mantendo as outras casas de exemplo. Nenhum BRL, PIX, Itaú, CPF ou CEP nos dados de exemplo. Ajustar os testes que dependem desses nomes. Não regravar vídeos (o Claude regrava).

## Rodada 12 — instalação testada antes da VPS real (02/12)

## T49 — Teste de ponta a ponta do instalador
- Num container Ubuntu 24.04 limpo (Docker dentro do ambiente, ou o próprio ambiente se não houver Docker), rodar `infra/install.sh` no modo local, sem domínio, como faria um técnico seguindo `docs/INSTALACAO.md`.
- Depois rodar `scripts/doctor.sh` e mandar um evento de teste (cadastro e depósito) pelo contrato de eventos. Conferir que o jogador aparece no painel (por API).
- Corrigir tudo o que falhar no instalador, no doctor e na documentação, com o passo exato que travou. Registrar em `docs/codex/TESTE-INSTALADOR.md` o que foi rodado, o tempo total e o que foi corrigido.
- Rodar `infra/update.sh` em seguida e confirmar que a volta automática funciona se a atualização falhar de propósito.
- PR próprio `codex/t49-teste-instalador`, CI verde. Seja econômico: sem refatorações fora do necessário.

## Rodada 13 — ligar uma casa nova sem programador (03/12) — ordem: T52, T53, T50, T51

Problema real (programador parceiro do dono): ligar cada casa pelo contrato de eventos assinado exige programador, e operadores chineses lançam casa nova toda semana. Objetivo: **a 2ª casa da mesma plataforma liga em minutos, sem código**, sem tirar nenhuma função. Todos os caminhos abaixo alimentam o MESMO fluxo de eventos de hoje (mesma deduplicação, mesmos testes, mesmo lucro real). O webhook assinado continua sendo o caminho mais completo.

## T50 — Postback S2S e conector de banco somente leitura
- **Postback (URL com parâmetros):** o painel gera, por casa, URLs prontas para cadastro, depósito, saque, aposta e bônus, no formato que as plataformas e sistemas de afiliados já aceitam (`https://crm/.../pb/<token>?event=deposit&uid={user_id}&amount={amount}&currency={currency}&ts={time}`). Token por casa, assinatura opcional, lista de IPs opcional, deduplicação por id da transação, mapeamento dos nomes de parâmetro na tela. O dono só cola as URLs no admin da plataforma.
- **Conector de banco somente leitura (MySQL, PostgreSQL, SQL Server):** a casa informa host, usuário só-leitura e tabelas; tela de mapeamento (tabela/coluna → campo do CRM) com prévia de 20 linhas; sincronização incremental a cada 1 minuto por coluna de id/data; senha guardada cifrada; consulta sempre com limite e tempo máximo. Teste de conexão e de mapeamento antes de ativar.
- Testes de cada caminho (duplicado, fora de ordem, moeda, fuso), docs em 4 idiomas e tutoriais `connect-postback.json` e `connect-database.json`.

## T51 — Modelos de integração e importação por planilha
- **Modelo por plataforma:** ao ligar a 1ª casa de uma plataforma, salvar o modelo (método, mapeamento de campos, nomes de parâmetro, moedas). Casa nova: "Usar o modelo da plataforma X" → só falta a chave/URL dela. Exportar/importar modelo em arquivo para repassar entre instalações.
- **Assistente "Ligar casa nova"** em 3 passos: escolher método (modelo pronto, postback, banco, webhook, planilha), colar credenciais, ver o primeiro evento chegar (reusar "Validar minha integração").
- **Importação por planilha (CSV/Excel)** de jogadores, depósitos e saques, manual ou buscando de uma URL agendada, com mapeamento de colunas e relatório de linhas recusadas.
- **Kit do programador:** exemplos prontos de envio do contrato de eventos em PHP, Java, Node, Python e Go, com assinatura, na pasta `docs/integracao/exemplos/`.
- Testes, docs em 4 idiomas, tutoriais `new-house-wizard.json` e `import-spreadsheet.json`.

## T52 — Conexão à prova de leigo: pixel, planilha com IA e assistente que vê a tela (prioridade máxima da Rodada 13)
Regra do dono: tem que funcionar para quem NÃO tem programador e não sabe qual plataforma usa. Fazer na ordem:
- **Planilha com IA (o piso universal, funciona com qualquer plataforma do mundo):** o dono exporta o relatório que o admin da plataforma já tem (jogadores, depósitos, saques), em CSV/Excel, cabeçalhos em qualquer idioma (chinês, português, inglês, espanhol), e arrasta no painel. O agente de Configuração usa os tokens da casa para reconhecer sozinho as colunas (id, telefone, valor, moeda, data, status) e mostra a prévia para confirmar com 1 clique. O mapeamento fica salvo: nas próximas vezes é só arrastar. Também aceita buscar o arquivo de uma URL ou pasta agendada. Sem tokens de IA, cai para mapeamento manual com sugestões por nome de coluna.
- **Pixel CAIYUAN:** um código de uma linha para colar "no mesmo lugar onde você cola o Pixel do Facebook". Captura visita, cadastro, login e depósito no navegador, com regras por endereço da página e um "modo gravar": o dono abre o próprio site, faz um cadastro e um depósito de teste, e o sistema aprende sozinho onde estão os dados. Deixar claro na tela o que o pixel não garante (depósito confirmado no servidor) e sugerir postback ou planilha para fechar o valor.
- **Assistente de conexão que vê a tela:** no assistente "Ligar casa nova", o dono pode mandar print do admin da plataforma, e o agente de Configuração diz, no idioma dele, onde clicar para exportar o relatório ou onde fica o campo de postback. Nunca pede senha da plataforma.
- **Termômetro da conexão:** por casa, mostrar o que já chega (cadastros, depósitos, saques, apostas) e o que falta, com o próximo passo sugerido.
- Testes com planilhas de exemplo em chinês e português, docs em 4 idiomas e atualização dos roteiros existentes de conexão. Não criar roteiros novos para T52.

## T53 — Casa nova em 5 minutos: clonar casa, convite para o fornecedor e pagamentos conectados uma vez só
Contexto do dono: os operadores lançam casa nova toda semana (ou a cada 15/30 dias), quase sempre na MESMA plataforma (包网) e com os MESMOS canais de pagamento. Então o trabalho pesado deve ser feito uma vez e reaproveitado. Tudo aditivo, mesmo pipeline de eventos v1, mesmas REGRAS DE OURO da Rodada 13.
- **Clonar casa:** botão "Nova casa a partir de…" que copia de uma casa existente tudo que é reaproveitável: modelo de integração da plataforma (T51), conexões de pagamento, ofertas, automações, segmentos, mensagens, configurações de Meta/WhatsApp (sem copiar tokens/segredos nem jogadores). Só pede o que é único: nome, domínio, chave/URL da plataforma, moeda e país. No fim mostra o termômetro da casa nova.
- **Convite para o técnico da plataforma:** o dono gera um link seguro (expira em 7 dias, só para aquela casa) e manda para o suporte do fornecedor da plataforma. A página abre no idioma escolhido (zh-CN por padrão) com tudo pronto para copiar: URLs de postback/webhook com token, formato dos campos, exemplo de requisição e botão "Enviar evento de teste" que mostra na hora se chegou. O técnico não tem acesso ao CRM nem a dados de jogadores. O dono vê no painel quando o técnico concluiu.
- **Pagamentos conectados uma vez só:** cadastro de "Conta de pagamento" (PSP/canal 代收代付, PIX, GCash, cripto etc.) separado da casa, reaproveitado por várias casas, com taxa por método e prazo. Dados de pagamento entram por planilha do extrato do PSP (com mapeamento por IA da T52), por URL de notificação própria do CAIYUAN quando o PSP permite mais de uma, ou por consulta à API do PSP quando houver. NUNCA ficar no meio do fluxo de pagamento da casa (não fazer proxy/repasse de callback). Esses dados confirmam depósitos/saques do pixel e alimentam taxa real no lucro e o radar de saque.
- **Sugerir o caminho mais fácil:** ao digitar o endereço da casa, o assistente "Ligar casa nova" verifica se já existe modelo daquela plataforma na instalação e sugere "Clonar" ou "Usar modelo"; senão sugere, em ordem: convite ao técnico, postback, planilha.
- **Tutoriais:** EDITAR os roteiros existentes de conexão (não criar vídeo do zero); criar no máximo `clone-house.json` e `invite-platform-tech.json`. No PR, listar quais roteiros mudaram e quais cenas precisam ser renderizadas de novo.
- Testes: clonagem não copia segredos; convite expira e só aceita a casa dele; mesma conta de pagamento em 2 casas sem duplicar eventos.

## T55 — Menu lateral expansível (pedido direto de Rafael)

No desktop, alternar a navegação entre ícones e nomes completos, mantendo permissões, traduções e a navegação móvel. Preferência salva no navegador.

## T56 — Backup do atualizador com tabelas que forçam RLS (incidente na VPS)

O `pg_dump` com `crm_owner` falha em `action_endpoints` antes de aplicar a atualização. Fazer dump e restauração com acesso administrativo restrito ao contêiner Postgres, preservar a propriedade dos objetos e verificar o caminho de rollback em ambiente isolado. Não desativar RLS nem atualizar sem backup.

## T68 — Painel privado do proprietário do CAIYUAN

Central administrativa em hostname, login e navegação separados do CRM de cada cliente, acessível somente à conta `owner` cujo e-mail normalizado corresponde a `PRODUCT_OWNER_ADMIN_EMAIL`. `OWNER_CONSOLE_HOST` configura o domínio; no Tunnel, o Public Hostname aponta para `http://proxy:80`. Variáveis vazias desligam o recurso em instalações distribuídas. Visão por período (dia, semana, mês e intervalo personalizado), fuso explícito, testes por convite, compras, receita separada por moeda, países do cadastro comercial, globo e trilha de entrega/instalação. O proprietário cria convites de avaliação de 1–60 dias e escolhe os dados de exemplo ou a conexão de uma operação.
- Sem dados de jogadores na Central. Guardar somente o e-mail informado para enviar o convite, empresa e país; não importar telefone, eventos operacionais nem credenciais do lead. A ativação usa link de uso único e o próprio convidado define a senha. A Central mostra apenas status e contagens agregadas da operação. Remover o cadastro público de teste e a exportação CSV de leads.
- Não alegar integração de pagamento nem emissão automática de licença: o proprietário registra manualmente pagamento confirmado, emissão, entrega e instalação. Cada mudança fica auditada.
- RLS forçada nas novas tabelas comerciais; endpoints repetem a allowlist e o papel, falhando fechados. Confirmar isolamento, período, fontes, coorte de conversão madura de 30 dias e moeda sem somar FX. Convites expiram em sete dias, são de uso único e o acesso de avaliação expira conforme o prazo individual; janitor padrão bloqueia e apaga apenas tenants criados por convite.
- Atualizar a documentação operacional. Validar typecheck, build e i18n. PR próprio; seguir o fluxo vigente de revisão e atualização da VPS.

## T73 — Criar avaliação mesmo sem SMTP

Permitir que o proprietário autorizado gere um convite de teste quando o SMTP estiver ausente ou indisponível. Nesse caso, retornar o link individual de ativação uma única vez, mostrar uma tela de cópia na Central e permitir envio manual ao e-mail informado. Não registrar o token em banco, logs ou listagens; manter expiração de sete dias, uso único e proteção de proprietário. Quando o envio SMTP funcionar, manter o fluxo atual. Aplicar o mesmo fallback ao reenvio. Traduzir estados e instruções nos quatro idiomas. Validar ativação e reuso do link nos dois caminhos.

## T64 — Diagnóstico autônomo da operação com métricas por período

Entregar a primeira etapa da consultoria de operação: o responsável importa os próprios exports sem enviar dados pessoais ao CAIYUAN e recebe uma leitura prática de depósitos, retorno, saques, bônus e jogos. A navegação deve detalhar dia, semana, mês e intervalo personalizado, com fuso explícito, comparação com período equivalente e definição/fonte de cada métrica.
- Importação local no navegador de ZIP/CSV/JSON; validação de privacidade e moeda; sem armazenar ou enviar os arquivos.
- Métricas observadas separadas de estimativas; não assumir status confirmado, cobertura completa ou ausência de custo. Dados ausentes ficam indisponíveis e limitações ficam visíveis.
- Mostrar primeiro depósito observado, retenção, dias desde último depósito, saques, GGR/RTP, bônus e cortes úteis conforme a cobertura dos exports.
- Atualizar documentação do diagnóstico em pt-BR/en/zh-CN/es, sem criar roteiro de tutorial nesta etapa.
- Validar tipo, build e i18n; registrar branch e PR na tabela Estado. Não fazer merge nem deploy na VPS sem merge aprovado.

## T65 — Períodos e marcos de data nas telas operacionais

Aplicar o padrão aprovado de períodos/datas às telas que a equipe usa no dia a dia, preservando o significado próprio de cada tela. Painel: filtros de hoje, ontem, 7 dias, semana, mês atual, mês passado e intervalo personalizado, com fuso, agrupamento e totais do período. Kanban: filtro opcional de cadastros e datas de cadastro/primeiro/último depósito. Conversas: filtro opcional pela data da última mensagem e horário local. Fila do dia: selecionar a data do retrato diário e mostrar os marcos do jogador e dias sem depósito calculados no fuso e no corte daquela data.
- Marcar claramente métricas do período, retratos atuais e totais acumulados; uma não deve parecer outra. Definir coorte/janela da taxa do segundo depósito. Dados indisponíveis não são zero.
- Atualizar ajuda/tutorial em pt-BR/en/zh-CN/es. Preservar guias gráficos nas pastas reservadas de Claude.
- Validar typecheck, build e i18n. Não fazer merge nem deploy na VPS sem merge aprovado.

## T69 — Identidade visual do WhatsApp nos contatos

Usar o ícone oficial do WhatsApp em “Falar com vendas” quando o destino configurado for WhatsApp e nos pontos da interface que representam especificamente esse canal: suporte, histórico de chamados, navegação, canais e configuração do Chefe no bolso. Manter os ícones dos outros canais e os contatos de vendas que apontem para e-mail ou outra URL.

## T70 — Remover compra direta da faixa de avaliação

Remover somente o botão “Comprar licença” da faixa superior da avaliação. Manter “Falar com vendas”, os avisos da faixa e os caminhos de compra existentes nas telas de licença e avaliação encerrada.

## T71 — Revisar vídeos existentes após mudanças recentes

Editar somente os vídeos afetados pelas mudanças já publicadas, sem criar vídeos do zero. Retirar do tutorial de instalação a informação antiga de teste padrão de dois dias, mantendo áudio e legendas sincronizados nos quatro idiomas. No tutorial Chefe no bolso, substituir nas capturas o ícone antigo de celular pelo símbolo atual do WhatsApp. Não alterar vídeos sem divergência comprovada.

## Depois das tarefas

Ao terminar cada uma, atualize a seção "Estado" no fim deste arquivo com: tarefa · branch · link do PR · resumo de uma linha. O PR fica aberto para revisão e não deve ser mesclado automaticamente.

## T72 — Atualizar VSL após avaliação personalizada e diagnóstico por período

Editar somente trechos existentes da VSL nos quatro idiomas. Remover a promessa de teste fixo de dois dias; explicar que o acesso de avaliação é individual e liberado por convite. Mostrar que o cliente gera no CAIYUAN o diagnóstico da própria operação por dia, semana, mês ou período personalizado, sem enviar seus dados ao vendedor. Atualizar a cena visual do diagnóstico e usar o símbolo oficial do WhatsApp nos pontos visuais correspondentes. Preservar capítulos, preço, licença e restante da narração se não houver divergência comprovada; sincronizar áudio, legendas, animações e durações do player.

**Nota T75:** a divergência sobre a alegação de nove agentes foi comprovada depois desta tarefa; não reutilizar essa afirmação da VSL como entrega validada até resolver o item de oferta em `BACKLOG.md`.

## T61 — Conexão guiada por API de leitura

Dar ao dono uma forma de consultar dados reais da API da própria casa na instalação CAIYUAN dele: importar perfil CAIYUAN/OpenAPI JSON ou configurar rotas GET, autenticação de leitura, mapeamento de eventos e período com fuso; testar amostras; acompanhar paginação, duplicidades e rejeições; e opcionalmente continuar a sincronização depois do intervalo. Segredos e dados permanecem na instalação. A trial hospedada pelo fornecedor não consulta APIs de clientes. Manter o webhook assinado como alternativa para APIs incompatíveis.

Atualizar somente os roteiros/guias de conexão afetados nos quatro idiomas após validar o fluxo. Testar segurança SSRF, isolamento por tenant, contrato de eventos, licença e deduplicação; não usar banco de produção nem dados de cliente. PR próprio para `main`, CI verde e estado registrado abaixo.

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

## T79 — Corrigir o teste de amostra da conexão de eventos

Alinhar o resultado exibido pelo botão **Testar conexão** ao contrato atual da API (`ok`, `rulesApplied`, `results[]`), preservando o suporte a evento único e lote. Mostrar por evento se seria aceito, o tipo, o motivo/detalhes de rejeição e o payload mapeado; uma lista vazia nunca pode ser indicada como sucesso. Atualizar o mock para reproduzir o contrato da API e corrigir o exemplo pré-carregado para um depósito válido sem regras de mapeamento.
- Manter a verificação sem persistência e não alterar o webhook/evento v1.
- Incluir regressões de API para evento válido, lote misto e amostra vazia; validar que o teste não grava jogador/evento. Cobrir o formato de resultado consumido pela tela e a validade do exemplo.
- Localizar os novos estados/rótulos em `pt-BR`, `en`, `zh-CN` e `es`.
- Rodar testes focados de API/web, `pnpm -r typecheck`, `check-i18n` e build web quando houver espaço.

**Pronto quando:** o botão não derruba a tela, resultado singleton/lote é renderizado sem erro, o exemplo válido passa sem mapping, lista vazia é recusada e nenhuma execução de teste grava dados.

## Estado

| Tarefa | Branch | PR | Resumo |
|---|---|---|---|
| T79 | codex/t79-teste-conexao | [#79](https://github.com/marketialize-lang/crm-igaming/pull/79) | Implementação concluída: contrato tipado alinhado entre API/UI/mock, exemplo v1 válido e estável na hydration, resultados singleton/lote/erro visíveis em 4 idiomas, empty batch recusado. Validação visual no mock local; API 9/9 em PostgreSQL descartável, sem gravação de jogadores/eventos; web 15/15, `pnpm -r typecheck`, i18n e `git diff --check` passaram. Revisão QA final sem achados P0–P2. Build Next não executado por apenas 1,2 GB livres; CI #475 passou no commit de implementação. Sem merge ou deploy. |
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
