# B2 — Pesquisa de produto, concorrentes e UX

> Agente B2 (Frontend e Design) · 18/11/2026 · Escopo: concorrentes, lacunas, funcionalidades "uau" e UX do Kanban, ficha e dashboard.

---

## 1. Concorrentes

| Concorrente | Pontos fortes | Falhas / limitações | Preço e modelo | Implantação |
|---|---|---|---|---|
| **Optimove** | Segmentação e modelos preditivos para bases grandes; muitos clientes de primeira linha; suporte 24/7 com gerente de conta | Usuários pedem dashboards mais flexíveis e **ligação mais clara entre campanha e resultado**; dados pouco "tempo real" para campanhas urgentes; controles difíceis para pausar, editar, voltar atrás e priorizar jornadas; IA de valor irregular; integração exige muito planejamento; **precisa de time de CRM e analytics** para dar retorno | Sob cotação, não divulgado | 1–3 meses segundo usuários do G2; 8–16 semanas pela estimativa de mercado |
| **Smartico** (comprada pela Optimove em abr/2026) | Gamificação dentro do CRM (missões, níveis, torneios, jackpots); escreve bônus de volta na plataforma | Rumo do produto incerto após a aquisição | "Custom pricing", só sob cotação | 8–16 semanas (estimativa de mercado) |
| **Fast Track** | Motor de gatilhos em tempo real, mensagens durante a sessão; feito só para apostas | Escopo mais estreito fora do ciclo de vida em tempo real | Negociado; G2 cita plano "Basic" de US$100/mês, mas contratos reais não são públicos | 8–16 semanas (estimativa de mercado) |
| **Solitics** | Junta várias fontes num perfil único em tempo real | Exige manter acessos às bases de origem | Negociado | 8–16 semanas |
| **Xtremepush** | CDP + campanhas + fidelidade numa camada só | Faz de tudo, mas não é o melhor em nada | Negociado | 8–16 semanas |
| **Symplify / Gamanza** | Omnicanal (Symplify); gamificação regulada (Gamanza) | Menos nativo de apostas (Symplify); escopo depende dos módulos (Gamanza) | Negociado | 8–16 semanas |
| **Braze, Insider, Salesforce** | Orquestração madura e muitos canais | **Sem modelo de dados de apostas**: o operador precisa construir e manter tudo | Por faixas | Longa |
| **Kommo e CRMs de WhatsApp** (usados por bets no Brasil/LATAM) | Funil em Kanban, WhatsApp, barato | CRM de vendas genérico: não entende depósito, FTD, temperatura, influenciador nem receita por jogador | Por usuário/mês | Rápida, mas tudo é manual |
| **Back-offices chineses (代理后台)** | Árvore de agentes, relatórios de ganho/perda, 有效投注 (aposta válida), 杀率 (kill rate), 返水 (rebate), comissão por nível, troca de idioma, lista de IPs permitidos, log de operações | São telas de **controle** (relatórios e tabelas), não de **retenção**: não têm temperatura, régua automática, WhatsApp nem Pixel | Vem junto com a plataforma | — |

**Resumo**: os CRMs especializados são caros, com preço negociado, levam de 2 a 4 meses para entrar no ar, são pensados para a Europa e exigem um time de analistas. Os CRMs de WhatsApp são baratos, mas não entendem apostas. Os back-offices chineses têm os números certos, mas não fazem nada com eles.

## 2. Lacunas que o nosso CRM ocupa

1. **No ar em 1 dia, não em 3 meses**: chaves de API, mapeamento visual e simulador. Frase de venda: *"conecta hoje, vende amanhã"*.
2. **Usa o vocabulário e as métricas do dono chinês**: 首充 (FTD), 复充 (redepósito), 有效投注, 杀率, 返水, 输赢, em mandarim nativo, com a convenção de cores chinesa (vermelho = alta).
3. **Campanha ligada ao resultado em dinheiro**: a maior reclamação contra a Optimove.
4. **Não precisa de analista**: o sistema diz o que fazer hoje (fila do dia) em vez de entregar só gráficos.
5. **Botão de pausa e controle de campanhas**: segunda maior reclamação.
6. **Influenciador transparente**: um dos medos dos agentes é **não serem pagos**, e o operador precisa de dados claros por agente. Ter um extrato que os dois lados enxergam reduz briga e rotatividade.
7. **Dono, não inquilino**: licença vitalícia contra contratos negociados todo ano.

## 3. Funcionalidades NOVAS com efeito "uau" (não estão no plano v4)

| # | Funcionalidade | O que faz | Por que impressiona na demo |
|---|---|---|---|
| 1 | **Receita em risco (R$/US$ no topo)** | Soma, em dinheiro, quanto os jogadores esfriando devem deixar de depositar no mês, separado por faixa de risco e comparado com quanto foi recuperado no mês anterior | O dono vê **dinheiro**, não "segmentos" |
| 2 | **Fila do dia (Briefing da manhã)** | Antes dos disparos automáticos, cada gerente recebe uma lista: novos sinais das últimas 48h, VIPs que ignoram mensagens automáticas (→ contato humano) e jogadores em risco **sem nenhuma campanha** | Responde "o que eu faço hoje?" sem analista |
| 3 | **Raio-X de sinais de esfriamento** | Compara cada jogador **com ele mesmo**: depósito caindo contra a média de 12 semanas, sessões menores, mudança do jogo favorito. Destaca quem tem 2+ sinais | Antecipa o Morno antes de acontecer |
| 4 | **Detector de conflito de campanha** | Avisa quando o mesmo jogador está em duas campanhas, recebeu oferta que não combina com a temperatura dele ou passou do limite de mensagens por semana | Evita queimar números de WhatsApp e bônus |
| 5 | **Botão "Pausar tudo" e histórico de versões** | Pausa todas as automações de uma casa com 1 clique; cada régua tem versões e permite voltar para a anterior | Ataca a dor nº 2 da Optimove |
| 6 | **Campanha → dinheiro** | Cada campanha mostra: enviados → clicaram → depositaram → valor → custo do bônus → **lucro**, com grupo de controle opcional | Prova o retorno na hora |
| 7 | **Modo "Métricas chinesas"** | Métricas com nomes e cálculos do mercado asiático (首充, 复充率, 有效投注, 杀率, 返水) e **convenção de cor configurável** (vermelho = alta no padrão chinês, verde = alta no ocidental) | O dono chinês reconhece o painel como "dele" |
| 8 | **Extrato do influenciador** | Extrato mensal com jogadores, depósitos e comissão calculada, que os dois lados veem igual; status pendente → aprovado → pago; exporta em PDF | Acaba a briga de "você não me pagou" |
| 9 | **Índice de dependência de bônus** | Mostra quanto dos depósitos da casa (e de cada influenciador) só acontece com bônus | Revela onde o dinheiro de bônus está sendo queimado |
| 10 | **Cohort por casa/influenciador** | Grade D1/D7/D30/D90 e taxa de redepósito em 30 dias por casa, campanha e influenciador | Mostra qual fonte traz jogador que **fica** |
| 11 | **Busca global (Ctrl+K)** | Acha jogador por nome, celular, ID ou ID do influenciador em qualquer tela | Sensação de software caro |
| 12 | **Ações em massa no Kanban** | Seleciona vários cards → disparar mensagem, atribuir atendente, aplicar tag, exportar | Agilidade para o time |
| 13 | **Tempo na coluna** | Cada card mostra há quanto tempo está naquela temperatura, com destaque quando passa do limite | Deixa visível quem está "envelhecendo" |
| 14 | **Linha do tempo animada do jogador** | "Replay" da jornada: cadastro → depósitos → esfriou → mensagem → voltou | Conta a história do jogador em 10 segundos |
| 15 | **Alertas de comportamento de risco** | Mais de 3 depósitos no mesmo dia, ou apostas 200% acima da média de 30 dias → alerta ao gerente e pausa de ofertas | Protege a casa e vende como "CRM responsável" |

Também vale incorporar dos back-offices chineses: **lista de IPs permitidos para login** e **log de todas as operações**, que eles já esperam ver.

## 4. Recomendações de UX

### 4.1 Kanban por temperatura
- **Cabeçalho da coluna**: nome em fonte condensada caixa alta, contador grande, variação vs. ontem e **soma em dinheiro** (ex.: "MORNO · 1.284 · US$ 48.300 em risco").
- **Card enxuto**: nome, celular mascarado, total depositado, dias sem depositar, selo de valor, avatar do atendente e 1–2 etiquetas (origem/influenciador). O resto fica na ficha.
- **Sinais no card**: bolinha de mensagem não lida, ícone de atrasado, "atribuído a mim", contador de tempo na coluna. Discretos e sempre no mesmo lugar.
- **Agrupar por** (faixas horizontais): casa, influenciador, atendente ou país, com faixas recolhíveis e opção de esconder faixas vazias.
- **Arrastar**: card "levantado" ao pegar, colunas válidas destacadas, espaço onde vai cair, atualização imediata e retorno com explicação se falhar. Aviso claro: "mover para Frio vai disparar a régua Frio" (nada muda em silêncio).
- **Alternativa ao arraste**: menu "Mover para…" e atalhos de teclado.
- **Kanban e Lista** com os mesmos filtros, busca e contadores (duas formas de ver os mesmos dados).
- **Tempo real**: card entrando com animação suave e destaque laranja por 2s quando muda de coluna; para bases grandes, virtualização (renderiza só o visível) e coluna com "carregar mais".
- **Visões salvas** por usuário ("Meus VIPs mornos", "Influenciador X").
- **Cor com moderação**: a cor da temperatura vai só na faixa superior do card e no cabeçalho, não no card inteiro.

### 4.2 Ficha do jogador
- **Topo**: nome grande condensado, temperatura em pílula colorida, selo de valor, botões "WhatsApp", "Atribuir", "Tag".
- **4 números grandes** no estilo dos cards da referência: total depositado, nº de depósitos, tempo até o 1º depósito, dias sem depositar.
- **Ritmo pessoal**: "deposita a cada ~3 dias · atrasado 2 dias".
- **Linha do tempo** vertical com ícones (cadastro, depósito, saque, mensagem, clique, mudança de temperatura) e filtro por tipo.
- **Gráfico de temperatura** ao longo do tempo (faixa colorida).
- **Coluna lateral**: origem (anúncio/influenciador), casa, país/moeda, perfil de jogo, atendente, tags, notas e tarefas.
- **Conversa de WhatsApp** embutida em aba.

### 4.3 Dashboard (referência 1 + tipografia da referência 2)
- **Linha 1**: card claro de destaque (**Depósitos hoje**) + cards escuros: FTDs, cadastros, receita em risco, depósitos não concluídos recuperados; cada um com variação % em pílula.
- **Linha 2**: barras azuis de depósitos por hora/dia (à esquerda, grande) + rosca de temperatura (à direita).
- **Linha 3**: cards coloridos por temperatura (como os cards de status da referência), clicáveis para abrir o Kanban já filtrado.
- **Linha 4**: fila do dia, ranking de campanhas (campanha → dinheiro) e ranking de influenciadores.
- **Tipografia**: números e títulos em Bebas Neue/Anton caixa alta; destaque em laranja #FF6A00; corpo em Inter; Noto Sans SC no mandarim.
- **Seletor de período e de casa** no topo, sempre visível; "Todas as casas" com moeda base.
- **Cor de variação configurável** (padrão chinês × ocidental).

## 5. Rotina do time de retenção (o produto deve servir a ela)

1. Abrir o painel antes do lote de campanhas da manhã.
2. Olhar a tendência e os **novos sinalizados** (maior retorno).
3. Entender quais sinais e segmentos puxam a queda.
4. Calcular a receita ameaçada e priorizar.
5. Cruzar jogadores em risco com campanhas ativas: corrigir duplicidade e ofertas erradas **antes** do disparo.
6. Mandar VIPs que não respondem para contato humano.
7. Inscrever quem está em risco e sem campanha numa régua de prevenção.
8. Medir recuperação e retorno das ações.

Erros comuns que o produto deve evitar: usar o CRM só para dar bônus (o jogador só aposta com promoção); segmentar só no cadastro; medir só volume de envios, sem ligar ao redepósito; deixar o jogo responsável para depois.

Gatilhos de mercado a garantir na régua: 1º depósito (boas-vindas de 7 dias), saque realizado, 7 dias sem apostar, depósito recorrente alto (virar VIP), autoexclusão (supressão imediata), aniversário de cadastro.

## Fontes
- [Track360 — Casino CRM Vendors Compared 2026](https://track360.io/blog/casino-crm-vendors-comparison-2026)
- [G2 — Optimove reviews](https://www.g2.com/products/optimove/reviews?page=3)
- [G2 — Fast Track reviews](https://www.g2.com/products/fast-track/reviews)
- [SpotSaaS — Smartico pricing](https://www.spotsaas.com/product/smartico/pricing)
- [Track360 — CRM para operadores de apostas (pt-BR)](https://track360.io/pt-br/blog/crm-operadores-apostas-esportivas-guia-2026)
- [Gaming Mind — CRM daily churn risk dashboard](https://gaming-mind-front.pages.dev/en/blog/crm-daily-churn-risk-dashboard)
- [HackMD — 代理後台 規格文件](https://hackmd.io/@MTTeam/Skae39CSR)
- [KZING — 博彩代理在博彩业界扮演什么角色](https://www.kzing.co/%E5%8D%9A%E5%BD%A9%E4%BB%A3%E7%90%86%E5%9C%A8%E5%8D%9A%E5%BD%A9%E4%B8%9A%E7%95%8C%E6%89%AE%E6%BC%94%E4%BB%80%E4%B9%88%E8%A7%92%E8%89%B2/)
- [SaaS UI — Kanban board UX patterns](https://www.saasui.design/blog/saas-kanban-board-ux-patterns)
- [SiGMA — Apostas conversacionais via WhatsApp](https://sigma.world/pt-br/news/apostas-conversacionais-chegam-as-casas-de-apostas-via-whatsapp/)
- [Consumidor Moderno — Atendimento nas bets](https://consumidormoderno.com.br/apostas-online-bets-atendimento-cliente/)
