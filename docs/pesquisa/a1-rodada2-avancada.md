# A1 — Rodada 2: pesquisa avançada

**Temas:** preditivo, IA, pagamentos multi-país, segurança do dono e jogo responsável.

> 18/11/2026 · Foco: o que ajuda o dono chinês com várias casas e o que ainda não estava nos relatórios anteriores.
>
> **Limitação:** a busca de páginas atingiu o limite de uso no meio da rodada. Por isso, algumas fontes aparecem só pelo título/resumo do resultado de busca e estão marcadas **(não lido na íntegra)**. Vários números vêm de fornecedores do setor: servem de referência, não de prova.
>
> Legenda das tabelas: **Fase** sugerida (2–6) · **Esforço** P/M/G · **Valor** para o dono chinês (alto/médio/baixo).

---

## 1. Análise preditiva sem time de dados (roda no servidor do cliente)

### 1.1 O que o mercado entrega hoje (referências)

**Xtremepush** — 4 modelos padrão ([docs](https://docs.xtremepush.com/docs/ml-models)):
- **RFM**: nota 0–4 por dimensão e segmentos como Champion, At-risk, Hibernating e Lost.
- **Cohort de retenção**.
- **Análise de sobrevivência**: probabilidade de seguir ativo em 30/60/90/180/365 dias e "hazard ratios" por atributo, como frequência de depósito, vertical e origem.
- **Classificação de churn**:
  - Saída: `churn_score` de 0 a 1 e faixas low/medium/high/critical.
  - Exige **90+ dias de histórico**; sem isso, o modelo fica em "Revisit".
  - Pontuação diária ou semanal, avaliada principalmente por **recall** (quantos dos que saíram foram avisados antes).

**Gamanza Engage AI** ([fonte](https://resources.gamanzaengage.com/crm/segments/introducing-engage-ai-prediction-models-in-crm-segments)):
- **Churn**: em 7–30 dias.
- **LTV**: em 30–365 dias, em faixas Low/Core/High/VIP.
- **VIP precoce**: identifica nos **primeiros 15 dias**, já na 2ª semana.
- **Adicionais**: risco de abuso de bônus, risco de jogo responsável (1–3, usando horário de jogo, tendência de sessões e "chasing losses") e frequência nos próximos 7 dias.

**Pesquisa acadêmica** — churn em apostas online com redes recorrentes, usando a série temporal do jogador ([arXiv 2201.02463](https://arxiv.org/abs/2201.02463v1)):
- GRU dá a melhor acurácia, LSTM o melhor recall.
- Treinar só com a história recente piora o resultado.
- O modelo continua útil por bastante tempo, então **não precisa retreinar com frequência**.
- Conclusão para nós: redes neurais são exagero para a v1, mas confirmam que **usar a série completa do jogador** importa.

**Concentração de receita** ([Yaspa, fornecedor](https://www.yaspa.com/us/blog/payments-data-igaming-profitability-2/)):
- Regra de bolso citada: "até 80% da receita vem dos 5% maiores jogadores".
- A abordagem deles usa open banking (renda e saldo), o que **não se aplica** ao nosso cenário multi-país.

### 1.2 Proposta para o CRM: "previsão explicável", em 3 camadas

**Camada 1 — Regras (já na Fase 1)**
- Ritmo pessoal, atraso e receita em risco simples.
- Funciona desde o 1º dia, sem histórico.

**Camada 2 — Churn por regressão logística treinada com os dados da própria casa**
- **Label**: "não depositou nos próximos 14 dias", configurável para 7, 14 ou 30.
- **Features**, todas vindas do contrato v1:
  - recência (dias desde o último depósito) e atraso relativo ao ritmo pessoal (`dias_sem_depositar / intervalo_médio`);
  - frequência em 7/30/90 dias e **tendência** (depósitos 7d ÷ média semanal dos últimos 28d);
  - ticket médio e desvio;
  - % de depósitos com bônus;
  - saques ÷ depósitos em 30d;
  - depósitos falhados em 7d;
  - dias desde o último saque pago;
  - logins em 7d contra a média;
  - troca de categoria favorita (`resumo_apostas.by_category`);
  - dias desde o cadastro e origem (influenciador, anúncio ou orgânico).
- **Treino**:
  - semanal, num job dentro do próprio servidor, em TypeScript puro (regressão logística é poucas dezenas de linhas) ou num sidecar Python opcional;
  - sem serviço externo;
  - só liga com **≥90 dias de histórico e ≥200 jogadores que saíram**; antes disso, usa a Camada 1 (mesmo princípio do "Revisit" da Xtremepush).
- **Explicabilidade**:
  - o card mostra o **número** e os **3 motivos** que mais pesaram ("atrasado 2× o ritmo", "saque grande ontem", "3 depósitos recusados");
  - para o dono chinês, isso vale mais que um número sem explicação.
- **Painel "o modelo acertou?"**:
  - recall e precisão do mês anterior, medidos em quem realmente saiu;
  - dá transparência e serve de argumento de venda.

**Camada 3 — LTV previsto em 30/90 dias (BG/NBD + Gamma-Gamma)**
- Modelo clássico para relação "não contratual", em que o jogador some sem avisar ([Fader/Hardie; ver arXiv 1811.12799](https://arxiv.org/pdf/1811.12799.pdf) e [tutorial](https://metricgate.com/blogs/pt/clv-bgnbd-gamma-gamma-r/)).
- Entradas: frequência (depósitos repetidos), recência, idade do jogador (T) e valor médio do depósito — tudo já calculado em `player_stats`.
- Saídas:
  - **depósitos esperados nos próximos 30/90 dias** × valor esperado por depósito;
  - **probabilidade de estar "vivo"**, que também serve de churn.
- Implementação: otimização Nelder–Mead em TS, ajuste semanal por casa.
- Limitações:
  - assume que valor e frequência são independentes;
  - **baleias distorcem o modelo**, então limitar outliers;
  - mede **depósito**, não lucro. Para lucro, multiplicar pelo hold/GGR da casa (`resumo_apostas`).

### 1.3 VIP precoce ("baleia nos primeiros dias")

Sinais com dados do contrato v1:
- percentil do 1º depósito **dentro da casa e do país** (moedas e rendas diferentes, então nada de valor absoluto);
- tempo até o 2º depósito;
- nº de depósitos e soma nas primeiras 72h;
- stake médio por aposta (`resumo_apostas`);
- método (cripto e carteira tendem a ticket maior; verificar por casa).

Como funciona:
- **Pontuação por percentis**, recalculada a cada evento nos primeiros 15 dias.
- Acima do limiar, avisa o gerente VIP (fila do dia).
- Passa pela **trava de jogo responsável** antes de qualquer oferta (ver 5).

### 1.4 "Próxima melhor oferta" com medição de ganho real

- **Regra de ouro**: um bônus de retenção precisa devolver **2 a 3× o seu custo em LTV incremental**, medido contra um grupo de controle — não em retenção bruta ([Track360](https://track360.io/blog/casino-reload-cashback-retention-bonus-operator-2026)).
- **Tratamento por faixa de valor**:
  - cashback para alto valor;
  - reload ajustado para médio;
  - free spins para casual;
  - **supressão ou teto** para quem depende de bônus.
  - O custo real do free spin é valor × quantidade × RTP, não o valor de face.
- **Proposta**:
  - Cada régua com oferta tem um **grupo de controle automático** (padrão 10%).
  - Para cada segmento e temperatura, o CRM compara as ofertas do catálogo do próprio cliente com **amostragem de Thompson** (bandit simples).
  - Vence quem passa da barreira de 2–3× com o menor custo.
  - O dono vê "oferta X: +R$ 3,10 de depósito por R$ 1 de bônus".
- **Ajuste do A1 (jogo responsável)**:
  - Cashback "sobre perdas líquidas" é prática do setor, mas **nunca pode ser disparado pelo evento de perda** nem enviado a quem tem trava de risco.
  - O gatilho continua sendo temperatura e ritmo, não prejuízo.

| Ideia | Fase | Esforço | Valor |
|---|---|---|---|
| Churn explicável (regressão logística + 3 motivos no card) | 4 | M | alto |
| Painel "o modelo acertou?" | 4 | P | médio |
| LTV previsto 30/90d (BG/NBD + Gamma-Gamma) e probabilidade de estar "vivo" | 4 | M | alto |
| VIP precoce por percentis nos primeiros 15 dias | 4 | P | alto |
| Grupo de controle automático por régua (antecipar do v2) | 2 | P | alto |
| Bandit de ofertas com barreira de 2–3× | 5 | M | alto |

---

## 2. IA com a chave de IA do próprio cliente

### 2.1 Arquitetura recomendada

- **Provedor plugável**:
  - Interface compatível com a API da OpenAI cobre OpenAI, Anthropic (via adaptador), DeepSeek, Qwen e modelos locais (Ollama/vLLM).
  - Para o dono chinês: **Qwen/DeepSeek** costumam ser os preferidos e baratos. Modelo **local** é a opção "nenhum dado sai do servidor".
- **Pseudonimização obrigatória antes de enviar**:
  - Nome vira `{JOGADOR_1}`; celular, e-mail e documento **nunca** saem.
  - Valores e datas podem sair; a casa decide.
- **Teto de custo por dia** e contador de tokens por casa.
- Liga e desliga **por recurso**.
- **Injeção de prompt**: a mensagem do jogador é tratada como **dado**, entre delimitadores. O modelo nunca executa ação; só sugere texto, que um humano envia.

### 2.2 Recursos (do mais seguro ao mais arriscado)

| Recurso | Como fazer com segurança | Fase | Esforço | Valor |
|---|---|---|---|---|
| **Tradução de conversas e notas** (já pedido pelo A3) | Mostra original e tradução lado a lado; a resposta traduzida é marcada "traduzido por IA" antes de enviar | 4 | P | alto |
| **Resumo do jogador em 1 parágrafo** | Gerado a partir de um JSON de números e eventos; não inventa fatos fora do JSON | 4 | P | médio |
| **Relatório diário escrito (日报)** | Os números vêm calculados (JSON); a IA **só redige**. Um validador confere que cada número do texto existe no JSON; senão, usa um modelo fixo. Sai no idioma do dono | 4 | P | alto |
| **Sugestão de resposta para o atendente** | Sempre rascunho, nunca envio automático. Regras fixas no código: **linguagem de dano** ("não consigo parar", dívida, luto) → passa para humano e **suprime ofertas**; nunca oferta em conversa de saída, limite ou autoexclusão; nada de promessa de ganho | 4 | M | alto |
| **Pergunta em linguagem natural** ("quantos 首充 vieram do influenciador X ontem?") | **Sem SQL livre.** A IA escolhe uma **métrica do catálogo** + filtros (saída estruturada); o CRM executa com o usuário de leitura sob RLS e mostra **a definição usada** | 5 | M | alto |

**Por que não SQL livre**:
- Um benchmark de 2026 com três modelos de ponta mediu **45–50% de acerto** só com o esquema do banco.
- Com um documento de "camada semântica" (definições de métricas, regras de junção e convenções) subiu para **68–69%**.
- Ou seja: mesmo com ajuda, ~1 em 3 respostas sai errada, e o erro é "silencioso" — o SQL roda e devolve números plausíveis ([arXiv 2604.25149](https://arxiv.org/pdf/2604.25149)).
- Por isso o CRM **define as métricas** (首充, 复充, GGR, receita em risco…) e a IA só as **seleciona**.

**O que manter humano no atendimento** ([eesel, fornecedor](https://www.eesel.ai/blog/ai-customer-support-for-igaming)):
- autoexclusão e encerramento de conta;
- sinais de dano;
- bloqueios de AML (nunca revelar ao jogador);
- rejeição de KYC e disputa de bônus;
- VIP.

**Custos (estimativa de tokens; o preço depende do provedor)**:
- Tradução: ~150–300 tokens por mensagem.
- Resumo: ~2–3 mil tokens.
- Relatório diário: ~4–6 mil tokens por casa.
- Pergunta em linguagem natural: ~2–4 mil tokens, mais o catálogo de métricas.
- Mostrar no painel o **custo estimado por mês** com base no uso real.

---

## 3. Pagamentos e operação multi-país: sinais para avisar antes do prejuízo

### 3.1 Benchmarks publicados (fornecedores; usar como referência)

**Conversão do depósito, do caixa aberto ao sucesso** ([Fluid](https://fluidpayments.io/articles/deposit-conversion-benchmark-igaming-2026/)):
- Brasil 62–68% (mobile 60–66%).
- **1º depósito: 28–40%** contra **depósito repetido: 65–78%**.
- Por método:
  - carteiras e cripto: 70–86%;
  - cartão: 65–75%;
  - transferência manual: **35–45%**.

**Taxa de sucesso do pagamento** ([Fluid KPIs](https://fluidpayments.io/articles/8-kpis-to-track-payment-performance-in-igaming/)):
- Cartão em mercado emergente: **60–75%**.
- Pay-by-bank e cripto: 95%+.
- Depósito concluído: 75–85% em operadores maduros.

**Cadastro → 1º depósito**:
- Forte: 35%+ no cassino e 25%+ em esportes.
- **Fraco: abaixo de 20%**.

**Chargeback**:
- Saudável abaixo de 0,5%; amarelo de 0,5% a 1%; vermelho acima de 1%.
- A Visa (VAMP) baixou o limite "excessivo" do comerciante de 2,2% para **1,5% em 01/04/2026**. A conta soma fraude + disputas ÷ transações liquidadas sem cartão presente, com multa de US$ 8 por transação após o enquadramento ([MRC](https://merchantriskcouncil.org/learning/resource-center/member-news/blog/2026/stricter-vamp-ratio-thresholds-are-now-in-effect-heres-how-to-stay-compliant)).

**Saque**:
- KPIs recomendados: **mediana do tempo até o pagamento**, % aprovado automaticamente, % pago na 1ª tentativa, **tamanho e idade da fila manual** e **intervalo saque → próximo depósito** ([Fluid](https://fluidpayments.io/articles/igaming-withdrawal-experience-payout-speed-retention/)).
- Fornecedor afirma que saque rápido está ligado a **+8–15% de redepósito**.
- Saque lento faz o jogador sacar tudo quando está ganhando, gera chargeback e reclamação.

### 3.2 Monitores propostos (todos com eventos do contrato v1)

**1. Taxa de sucesso por gateway, método, país e hora**
- Compara com a **mesma hora nos últimos 7 dias**.
- Alerta ao dono quando cai mais de X pontos (ex.: 15).
- Lista os jogadores afetados.
- Mensagem só de **suporte** ("tivemos instabilidade, seu depósito não foi cobrado"), **sem sugerir outro meio para contornar recusa** (corte do A1 mantido).

**2. Conversão do 1º depósito separada da do depósito repetido**
- Por casa, país e origem.
- Alerta abaixo de 20% em cadastro → 1º depósito.

**3. Saques**
- Mediana do tempo, fila por idade e alerta de saque de VIP acima de 1h.
- Intervalo saque → redepósito por casa.

**4. Chargeback em 30 dias por gateway**
- Faixas de cor: 0,5%, 1% e o limite da bandeira configurável (padrão 1,5%).
- Projeção: "neste ritmo, passa de 1% em 9 dias".

**5. Depósitos ÷ saques por dia, por casa**
- Alerta quando os saques passam os depósitos por 2 dias seguidos.

**6. Contexto por país**
- Painel mostra queda de volume por país (ex.: quando uma regra local muda a forma de pagar).
- **Só informa**; não sugere desvio.

| Ideia | Fase | Esforço | Valor |
|---|---|---|---|
| Monitor de sucesso por gateway e hora com alerta | 4 | M | alto |
| Conversão do 1º depósito × depósito repetido | 2 | P | alto |
| Painel de saques (mediana, fila, VIP > 1h, saque → redepósito) | 4 | M | alto |
| Chargeback 30d por gateway com projeção | 5 | P | alto |
| Depósitos ÷ saques diário | 2 | P | médio |

---

## 4. Segurança do próprio dono

### 4.1 O que acontece de fato no setor

- **Funcionário vendendo a base**:
  - casos públicos de funcionário que vendeu dados de **65 mil** jogadores de bingo no Reino Unido ([databreaches.net, 2011](https://databreaches.net/2011/11/10/uk-gambling-worker-guilty-of-selling-65000-bingo-players-details/), não lido na íntegra);
  - lista de clientes da Ladbrokes à venda ([2010](https://databreaches.net/2010/01/23/uk-for-sale-personal-details-of-millions-of-ladbrokes-gamblers/), não lido na íntegra);
  - suposta venda de dados de 500 mil clientes da Betway em fórum ([securityreport](https://securityreport.com/?p=3446), não lido na íntegra).
- **Senhas e sessões roubadas por "infostealer"**:
  - 90% das empresas invadidas já tinham credenciais corporativas em logs de infostealer (Check Point 2025);
  - DraftKings 2022: ~68 mil contas acessadas e ~US$ 300 mil sacados com credenciais vindas de **aparelhos pessoais infectados** ([CM Alliance](https://www.cm-alliance.com/cybersecurity-blog/locked-doors-stolen-keys-how-infostealers-rob-igaming-operators));
  - MFA sozinho não basta se o aparelho está infectado, porque o cookie de sessão é roubado.
- **Fornecedor ou integração mal configurada**:
  - Merkur (Alemanha): falha no provedor de plataforma expôs até **800 mil** pessoas;
  - causas típicas: chaves de API com poder demais e validação fraca de webhook;
  - Continent 8 reporta **+400%** de incidentes cibernéticos em operadores desde fev/2025 ([iGB](https://igamingbusiness.com/tech-innovation/player-data-leaks-inside-igamings-cyber-crisis)).

### 4.2 Controles propostos para o CRM

**1. Sessão presa ao aparelho**
- Cada login cria uma sessão ligada à "impressão" do navegador.
- Se o cookie é usado de outro aparelho, IP ou país, a sessão cai e pede 2FA de novo.
- Sessão curta para admin (8h) e reautenticação para ações sensíveis.

**2. Alerta de login novo para o dono** (WhatsApp ou e-mail)
- Aparelho novo, país novo e "viagem impossível" (dois países em poucas horas).
- **Lista de sessões ativas** com botão "derrubar todas".

**3. Limite de visualização de celular**
- Ex.: 30 números completos por hora e 150 por dia por usuário, configurável.
- Acima do limite, bloqueia e alerta o dono.
- Mesmo para quem não exporta, alerta de **leitura em massa** (fichas abertas por hora fora do padrão do usuário).

**4. Exportação rastreável com "contatos-isca"** (honeytokens)
- Cada arquivo exportado recebe 2–3 **jogadores fictícios únicos** daquela exportação, com números que a casa controla.
- Se alguém de fora mandar mensagem para esses números, o dono sabe **qual exportação vazou e quem a fez**.
- Mais marca d'água no arquivo, só Admin e alerta ao dono (já no plano).
- **Valor altíssimo para o dono chinês**: transforma o medo "o atendente vai levar minha base" em prova.

**5. Carteira por atendente**
- O atendente vê só os jogadores dele; o "modo foco" esconde o resto.

**6. Desligar funcionário em 1 clique**
- Derruba as sessões, transfere a carteira, revoga as chaves que ele criou e registra tudo.

**7. Chaves de API**
- Escopos mínimos e IPs permitidos.
- **Alerta de uso a partir de IP novo**.
- Lembrete de rotação a cada 90 dias.
- Guia "nunca cole a chave em grupo de chat".

**8. Painel e resumo semanal de segurança para o dono**
- Logins, exportações, números vistos e chaves usadas.

**9. Opcional: Cloudflare Access na frente do painel**
- Login extra com a conta Google ou e-mail da empresa antes de chegar ao CRM.
- Como já usamos o Tunnel, é só configuração. O plano gratuito atende equipes pequenas; **verificar o limite de usuários vigente**.

| Ideia | Fase | Esforço | Valor |
|---|---|---|---|
| Contatos-isca em cada exportação | 2 | P | **alto** |
| Limite de visualização de celular + alerta de leitura em massa | 2 | P | alto |
| Sessão presa ao aparelho + alerta de login novo + lista de sessões | 5 | M | alto |
| Desligar funcionário em 1 clique | 5 | P | alto |
| Alerta de chave usada a partir de IP novo + rotação | 5 | P | médio |
| Resumo semanal de segurança | 5 | P | médio |
| Cloudflare Access (guia de instalação) | 6 | P | médio |

---

## 5. Jogo responsável como vantagem (não como custo)

**Evidências**:
- **Limite voluntário e lealdade**: estudo com dados reais de operador (Auer, Hopfgartner & Griffiths, 2019) encontrou que **jogadores que definiram limites voluntários continuaram mais leais** no período seguinte ([NTU](https://irep.ntu.ac.uk/id/eprint/36375/), [PDF](https://www.fdjunited.com/wp-content/uploads/2025/02/auer2019articleanempiricalstudyoftheeffectofv.pdf); não lido na íntegra — confirmar números antes de usar na venda). Outro estudo achou que intervenções **aumentam a adoção de limites sem efeito no gasto** ([iGB](https://igamingbusiness.com/social-responsibility/responsible-gambling/study-finds-interventions-encourage-setting-limits-but-no-effects-on-spend), não lido na íntegra).
- **Contato com o suporte é sinal de dano**: para a UKGC, o contato iniciado pelo jogador é um dos 7 indicadores de dano. Malta e Ontário exigem **24h de espera** antes de aumentar um limite.
- **Saque demorado é a reclamação nº 1** na UKGC (~2 mil por ano) ([eesel](https://www.eesel.ai/blog/ai-customer-support-for-igaming)).
- **Chargeback**: fontes do setor ligam parte do chargeback "amigável" a arrependimento ou perda de controle ([Fluid](https://fluidpayments.io/articles/reducing-chargebacks-in-online-casinos-strategies-that-work), não lido na íntegra). Como as bandeiras endureceram o limite (VAMP 1,5%), **reduzir chargeback protege o gateway da casa**, o que vale dinheiro direto.

**Recursos propostos**:

1. **Pontuação de risco de jogo responsável (1–3)**, com eventos do contrato v1:
   - depósitos acima de 3× a média diária;
   - depósitos de madrugada no fuso do jogador;
   - depósitos repetidos logo após depósito recusado;
   - **saque cancelado para voltar a jogar**, se a casa enviar o evento (sugerir `saque_cancelado` no contrato v2);
   - aumento rápido do ticket;
   - linguagem de dano no chat.
2. **O que acontece no risco 3**:
   - suprime todas as ofertas;
   - coloca o jogador na fila humana de "contato de cuidado", sem bônus;
   - registra tudo no histórico.
3. **Espera de 24h para aumentar limite**, se a casa usar limites via CRM no futuro.
4. **Painel de jogo responsável para o dono**: quantos estão em risco 2–3, ofertas suprimidas e chargebacks evitados (estimativa).
   - Vira **argumento com gateways e parceiros de pagamento**: "nossa casa monitora e protege".
5. **Mantido o corte do A1**: nada de oferta disparada por perda grande ou saldo zerado.

| Ideia | Fase | Esforço | Valor |
|---|---|---|---|
| Pontuação de risco de jogo responsável 1–3 + supressão + fila de cuidado | 2 (supressão) / 5 (pontuação) | M | alto |
| Painel de jogo responsável e chargeback evitado | 5 | P | médio |
| Evento `saque_cancelado` no contrato v2 | 2 | P | médio |

---

## 6. Resumo das prioridades desta rodada

**Antecipar para a Fase 2** (pequeno esforço, valor alto):
- contatos-isca na exportação;
- limite de visualização de celular;
- grupo de controle automático por régua;
- conversão do 1º depósito × depósito repetido;
- depósitos ÷ saques diário;
- supressão por risco de jogo responsável;
- evento `saque_cancelado`.

**Fase 4 (camada de dinheiro)**:
- churn explicável com 3 motivos e painel "o modelo acertou?";
- LTV previsto 30/90d e VIP precoce;
- monitor de gateway;
- painel de saques;
- IA: tradução, resumo, 日报 e sugestão de resposta.

**Fase 5**:
- bandit de ofertas;
- pergunta em linguagem natural sobre o catálogo de métricas;
- sessão presa ao aparelho;
- alertas de login;
- desligar funcionário;
- chargeback por gateway;
- pontuação de jogo responsável completa.
