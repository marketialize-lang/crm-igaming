# A3 — Avaliação de Produto, UX e Idiomas

> Agente A3 (avaliador) · 18/11/2026 · Base: plano v4 + relatórios B1 (dados/operação), B2 (produto/UX), B3 (integrações/infra) + pedidos do usuário nesta conversa.
> Ângulo: **valor para o comprador** (donos chineses com várias casas, em vários países) e **força na venda/demo**, sem inchar a v1.

---

## 0. Diagnóstico rápido

- Os três relatórios trazem ~45 ideias novas. Muitas são **a mesma ideia com nomes diferentes** (ex.: "jogador atrasado", "sinais de esfriamento", "score de risco de saída", "alerta vai esfriar", "receita em risco"). Se forem construídas separadas, o produto fica confuso e a v1 atrasa.
- O núcleo pedido pelo usuário (Kanban por temperatura, métricas de tempo, WhatsApp multicontas com disparo automático, nome+celular, exportar, chaves de API, Pixel, influenciadores, várias casas, qualquer país, 3 idiomas, tudo editável) já é um produto vendável sozinho. As ideias novas entram como **camada de "dinheiro"** por cima dele.
- A maior lacuna de mercado confirmada (B2): **CRMs caros que levam meses e não mostram dinheiro** × **CRMs de WhatsApp baratos que não entendem apostas** × **back-offices chineses que têm os números mas não agem**. Nosso posicionamento é exatamente o meio: *entende apostas, age sozinho, mostra dinheiro, é do dono*.
- Risco de idioma: o B1 não achou fonte chinesa primária. O glossário abaixo usa os termos correntes do setor, mas **deve ser validado pelos amigos chineses do usuário antes da entrega**.

---

## 1. Classificação MoSCoW

Legenda: **M** = Obrigatório na v1 · **S** = Deveria (logo após a v1, ainda na primeira venda se der) · **C** = Poderia · **D** = Depois
Origem: v4 = plano v4 · B1/B2/B3 = relatório do agente.

### 1.1 Conexão, plataforma e operação

| Funcionalidade | Origem | Classe | Comentário |
|---|---|---|---|
| Chaves de API geradas pelo cliente (ID da casa, segredo, webhook), várias por casa, revogação | v4 (pedido) | **M** | Núcleo |
| Mapeamento visual de campos + "Testar conexão" + log de eventos + reprocessar | v4 | **M** | É o que permite "conecta hoje" |
| Documentação no painel com código pronto (PHP/Node/Python/Java/Go) | v4 | **M** | Barato e vende |
| Contrato de eventos ampliado: `cadastro` (com `ref_id`, `cupom`, `device_id`, `documento_hash`, `event_id`), `deposito_iniciado`, `deposito`, `deposito_falhou` (`status_falha`, `metodo`, `gateway`), `saque_solicitado`, `saque_pago`, `login`, `aposta` (tipo de jogo), `bonus_creditado`, `autoexclusao` | v4 + B1 + B3 | **M** (contrato) | Definir **todos** já na Fase 1, mesmo que alguns só sejam usados depois. Mudar contrato depois dói para o cliente |
| Eventos `chargeback`, `ticket_aberto/resolvido`, `bonus_convertido/cancelado` | B1 | **S** (aceitar no contrato), uso **C** | Aceitar e guardar; telas depois |
| Script de rastreio (UTM, fbclid/fbp/fbc, ref) | v4 | **M** | Necessário para Pixel e influenciador |
| Busca automática (pull) na API da casa e importação CSV | v4 | **S** | Importação CSV é útil para histórico; pull pode esperar |
| Monitor "a casa parou de enviar eventos" | v4 | **M** | Simples e evita suporte |
| Multimarca + **Clonar casa** | v4 (pedido) | **M** | Pedido explícito (casas novas toda semana) |
| Qualquer país, qualquer moeda (ISO + cripto), fuso por casa, celular internacional E.164 | pedido | **M** | "Sem limites" |
| Visão consolidada do dono (todas as casas, moeda base) | v4 | **M** | Comprador tem várias casas |
| 3 idiomas (pt/en/zh-CN) com glossário do setor | pedido | **M** | Ver seção 3 |
| **Modo métricas chinesas**: termos do setor em zh + **cor de variação configurável** (vermelho = alta) + números em 万 no zh | B2 | **M** (termos + cor + 万) / **S** (métricas 杀率/有效投注, que dependem de dados de aposta) | Custo baixo, impacto alto na demo para chinês |
| White-label (nome, logo, cores, domínio) | v4 | **M** | |
| Papéis: Admin, Gerente, Atendente, Gestor de influenciadores, Somente leitura | v4 | **M** | Portal do influenciador fica **C** |
| Log de auditoria (quem fez o quê) | v4 + B2 | **M** | Back-office chinês já tem; eles esperam |
| Login 2 fatores | v4 | **S** | |
| Lista de IPs permitidos para login | B2 | **S** | Expectativa de back-office chinês |
| Instalador Docker Compose **com Cloudflare Tunnel embutido** | B3 | **M** | Arquitetura híbrida recomendada |
| Backup automático diário (R2 opcional) | B3 | **S** | |
| Simulador de casa (cadastros, depósitos, influenciadores) | v4 | **M** | Base da demo e dos testes |
| Campo informativo de licença/países/permissão Meta por casa (sem bloquear) | B3 | **C** | Lembrete, não trava |

### 1.2 CRM (Kanban, jogador, métricas)

| Funcionalidade | Origem | Classe | Comentário |
|---|---|---|---|
| Kanban por temperatura (Novo, Pegando fogo, Quente, Morno, Frio, Congelado) com regras editáveis | pedido | **M** | Núcleo |
| Atualização em tempo real com animação ao mudar de coluna | v4 + B2 | **M** | É o "uau" da demo |
| Cabeçalho da coluna com contador, variação e **soma em dinheiro** | B2 | **M** | Mostra dinheiro desde a tela 1 |
| Card enxuto (nome, celular mascarado, total, dias sem depositar, selo, origem, atendente) | B2 | **M** | |
| **Tempo na coluna** no card | B2 | **M** | Barato |
| Kanban ↔ Lista com mesmos filtros; visões salvas | v4 + B2 | **M** (lista+filtros) / **S** (visões salvas) | |
| Agrupar por faixas (casa, influenciador, atendente, país) | B2 | **S** | |
| Arrastar manual com aviso "isso vai disparar a régua X" + travar | v4 + B2 | **M** | Evita disparo acidental |
| Ações em massa (mensagem, atendente, tag, exportar) | B2 | **S** | |
| Busca global (Ctrl+K) | B2 | **S** | Barato, sensação de software caro |
| Métricas de tempo: até depositar, depositando, sem depositar | pedido | **M** | Núcleo |
| **Ritmo pessoal** ("deposita a cada ~3 dias · atrasado 2") | v4 + B2 | **M** | Base do motor de risco |
| Ficha do jogador: 4 números grandes, linha do tempo filtrável, origem, tags, notas, tarefas, conversa WhatsApp | v4 + B2 | **M** (sem tarefas) / **S** (tarefas com lembrete) | |
| Gráfico de temperatura ao longo do tempo | v4 | **S** | |
| Linha do tempo **animada** ("replay") | B2 | **D** | Cortar: a linha do tempo estática já conta a história |
| Selo de valor (Bronze→Diamante) | v4 | **M** | |
| Perfil de jogo (esporte/cassino/crash/ao vivo) | v4 | **S** | Depende do evento `aposta` |
| Exportar com 1 clique (Excel/CSV) | pedido | **M** | |
| Exportação só com permissão + marca de quem exportou + alerta | v4 | **M** | Dor do dono chinês (base é o ativo) |
| Celular mascarado para atendentes | v4 | **M** | Barato, vende muito |
| Catálogo de bônus criado pelo cliente | pedido | **M** | |

### 1.3 WhatsApp e régua

| Funcionalidade | Origem | Classe | Comentário |
|---|---|---|---|
| Várias contas por casa, **os dois modos** (Cloud API e QR) atrás de um gateway próprio | pedido + B3 | **M** | Gateway próprio por causa da licença da Evolution API (white-label) |
| Templates com variáveis e mídia, em qualquer idioma | v4 | **M** (texto+imagem) / **S** (vídeo/áudio) | |
| Distribuição entre números, limite por hora/dia, intervalo | v4 | **M** | |
| Painel de saúde dos números (conectado/caiu, enviados hoje) | v4 | **M** (básico) | |
| Medidor de limite/qualidade da API oficial (250→ilimitado) | B3 | **C** | |
| Calculadora de custo do disparo (API oficial) | B3 | **C** | |
| Opt-out automático (SAIR/PARAR) + bloqueio de autoexcluídos | v4 | **M** | Protege números e o cliente |
| Respostas do jogador visíveis na ficha | v4 | **M** | Necessário para opt-out e atendimento mínimo |
| Caixa de entrada multiatendente completa, respostas rápidas | v4 | **S** | |
| Régua automática por mudança de temperatura | pedido | **M** | Núcleo |
| **Depósito iniciado e não pago** → mensagem em 5–10 min | v4 | **M** | Dinheiro rápido; o `status_falha` (recusado × abandonado) entra como **variável** da mesma régua, não como módulo novo |
| Boas-vindas, convite ao 2º depósito em até 48h, jogador atrasado | v4 + B1 | **M** | |
| **Biblioteca de réguas prontas** (48h, 3, 7, 14, 30 dias), editáveis | B1 | **M** | O cliente liga e já funciona; ótimo para demo |
| Horário inteligente (manda na hora em que o jogador costuma depositar) | v4 | **S** | |
| **Botão "Pausar tudo"** por casa | B2 | **M** | Barato, ataca reclamação nº 2 da Optimove |
| Histórico de versões da régua | B2 | **S** | |
| Limite de mensagens por pessoa por dia (inclusive somando casas do mesmo dono) | B1 + B2 | **S** | Substitui o "detector de conflito de campanha" completo (cortar o resto) |
| Reclamação aberta tira o jogador da régua promocional | B1 | **C** | Depende de evento de ticket |
| Click-to-WhatsApp (janela grátis de 7 dias) | B3 | **C** | |
| Link rastreável em cada mensagem | v4 | **M** | Liga mensagem a depósito |

### 1.4 Pixel da Meta

| Funcionalidade | Origem | Classe |
|---|---|---|
| CAPI por casa: CompleteRegistration, Purchase com valor/moeda, evento FTD; hash; fbp/fbc; `event_id` para deduplicação | v4 + B3 | **M** |
| Log de eventos enviados + teste com código de evento de teste | v4 | **M** |
| Evento `SegundoDeposito` | B3 | **S** |
| Ranking de campanhas/anúncios por depositantes | v4 | **S** |
| Monitor de qualidade do Pixel (erros, dedup) | B3 | **C** |
| Gerador de links rastreados | v4 | **S** |

### 1.5 Influenciadores

| Funcionalidade | Origem | Classe | Comentário |
|---|---|---|---|
| Cadastro com ID, link de indicação (`?ref=ID`), vínculo automático pelo `ref_id` | pedido | **M** | Núcleo |
| Painel por influenciador: cadastros, FTD, conversão, total depositado, ticket médio, quem redepositou | pedido | **M** | |
| Kanban filtrado por influenciador | v4 | **M** | Só um filtro |
| Ranking | v4 | **M** | |
| Comissão: fixo, CPA, RevShare, híbrido (cálculo simples) + registro de pagamento | v4 | **M** | |
| **Extrato do influenciador** (mesmo número para os dois lados, pendente→aprovado→pago, PDF) | B2 | **S** | Transparência é o medo nº 1 dos agentes |
| Motor avançado: base GGR × NGR, **prejuízo acumulado**, mínimo garantido, prazo de comissão | B1 | **S** | Evita pagar 50% efetivo num RevShare de 30% |
| **FTD qualificado + carência + estorno** (baseline) | B1 + B3 | **S** | |
| Placar de qualidade (redepósito, D7/D30, valor 90d, % caçador de bônus) = **selo de qualidade** | B1 + v4 | **S** | Unificar com o selo antifraude |
| Boas-vindas específica por influenciador | B1 | **S** | É só um template por influenciador |
| Hierarquia (subinfluenciador/agente) | B1 + B3 | **S** com **2 níveis**; N níveis **D** | Modelo de dados já preparado na Fase 1 |
| Cupom + "como nos conheceu" + tela de disputa de atribuição | B1 | **C** | |
| Fila de aprovação de comissões em lote | B3 | **C** | O extrato com status já cobre |
| Portal do influenciador (login próprio) | v4 + B3 | **C** | O extrato em PDF cobre a transparência na v1 |
| Postback S2S de saída | B3 | **C** | |

### 1.6 Inteligência de dinheiro (dashboard)

| Funcionalidade | Origem | Classe | Comentário |
|---|---|---|---|
| Dashboard da referência 1: depósitos hoje, FTDs, cadastros, receita líquida, funil, rosca de temperatura, barras | v4 + B2 | **M** | |
| **Painel do 2º depósito** (taxa por casa/influenciador/campanha, alerta < 15%, janela 48h) | B1 | **M** | Barato e é a dor nº 1 escondida |
| **Motor de risco único** = ritmo pessoal + sinais de esfriamento + saque do saldo total → **Receita em risco** (em dinheiro, no topo) | B1 + B2 | **M** (versão simples: ritmo + dias + valor) / **S** (sinais extras: sessões, troca de jogo) | Unifica 5 ideias em 1 |
| **Campanha → dinheiro** (enviados → clicaram → depositaram → valor) | B2 | **M** | Grupo de controle e custo do bônus = **S** |
| Fila do dia (briefing da manhã por gerente) | B2 | **S** | Muito forte na venda; depende do motor de risco |
| Concentração de receita + **baleia esfriando** | B1 | **S** | Alerta é barato; painel pode vir junto |
| Identidade entre casas do mesmo dono ("também joga em…", 1 bônus de boas-vindas por pessoa) | B1 | **S** | Diferencial forte para quem abre casa toda semana |
| **Saúde do bônus** = termômetro de custo (% do GGR) + índice de dependência + etiqueta "caçador de bônus" | B1 + B2 | **S** | Unifica 3 ideias |
| Monitor de pagamentos (taxa de sucesso por gateway, alerta de queda) | B1 | **S** | Barato se `deposito_falhou` vier com gateway |
| SLA de saque + alerta de saque VIP > 1h + mensagem "saque pago" | B1 + v4 | **S** (alerta + mensagem) | |
| Grade de retenção (cohort D1/D7/D30/D90) por casa/influenciador | B2 | **S** | |
| Relatório diário automático por WhatsApp para o dono | v4 | **S** | Barato, dono chinês adora |
| Carteira do gerente VIP + cronômetro de resposta + KPIs | B1 | **S** | |
| Painel de chargeback | B1 | **C** | |
| Fila de revisão de saque (sinais de abuso) | B1 | **C** | É função do financeiro/plataforma; CRM só alerta |

### 1.7 Proteção, fraude e jogo responsável

| Funcionalidade | Origem | Classe |
|---|---|---|
| Autoexclusão e opt-out bloqueiam disparos | v4 | **M** |
| Alerta de multicontas (mesmo celular/IP/dispositivo/documento) | v4 | **S** |
| Trava de risco (depósitos em escalada, >3 no dia) → sai das réguas promocionais | B1 + B2 | **S** |
| Abuso de bônus (deposita com bônus e saca logo) | v4 | **S** (dentro de "Saúde do bônus") |

### 1.8 Já cortados / Depois

IA plugável, previsão de LTV, app PWA do gerente, gamificação, Telegram, linha do tempo animada, portal do influenciador (C), agentes com 7 níveis → **D**.

---

## 2. Ordem final das fases (enxuta)

Princípio: **a 1ª entrega já é navegável e mostra dinheiro**, para o usuário validar o visual com os amigos chineses cedo.

| Fase | Nome | O que entra | Resultado para o usuário |
|---|---|---|---|
| **1** | **Fundação + Kanban vivo** | Docker Compose + Tunnel; Postgres/Redis/API; login e papéis; multimarca + clonar casa; qualquer moeda/país/fuso; 3 idiomas com glossário e modo métricas chinesas (termos, cor, 万); white-label básico; log de auditoria; **chaves de API + webhook + contrato completo de eventos**; mapeamento e teste de conexão; **simulador**; Kanban por temperatura em tempo real com regras editáveis; card; ficha; métricas de tempo e ritmo pessoal; lista + filtros; exportar com permissão; celular mascarado; dashboard básico + painel do 2º depósito + receita em risco simples | **Primeira demo navegável**: dados do simulador entrando e cards mudando de cor ao vivo, nos 3 idiomas |
| **2** | **WhatsApp + régua** | Gateway próprio (Cloud API + QR); multicontas; distribuição e limites; saúde básica; templates; opt-out; respostas na ficha; link rastreável; biblioteca de réguas prontas; régua por temperatura; depósito pendente; 2º depósito; catálogo de bônus; pausar tudo; campanha → dinheiro | Disparo automático funcionando de ponta a ponta |
| **3** | **Influenciadores + Pixel** | ID, link, vínculo por `ref_id`; painel, ranking, Kanban por influenciador; comissão simples + registro de pagamento; extrato PDF; Meta CAPI com dedup e log | O que os chineses mais vão mostrar para os sócios |
| **4** | **Camada de dinheiro** (S) | Fila do dia; motor de risco completo; baleias e concentração; identidade entre casas; saúde do bônus; monitor de pagamentos; SLA de saque; cohort; relatório diário por WhatsApp; motor de comissão avançado (NGR, carryover, baseline, carência, estorno); selo de qualidade; hierarquia 2 níveis | Diferenciais que justificam preço alto |
| **5** | **Proteção e operação** (S) | 2FA, IPs permitidos, multicontas, trava de risco, carteira VIP + SLA de resposta, caixa de entrada multiatendente, histórico de versões da régua, backup | Robustez para operar em escala |
| **6** | **Empacotamento** | Instalador final, docs em 3 idiomas, demo online (VPS + Tunnel, reset diário, WhatsApp simulado), logo, página de vendas, vídeo | Pronto para vender |

Observação: se for preciso encurtar, as Fases 1–3 formam a **v1 vendável**; 4–5 entram como "atualização" (pode até ser receita extra do pacote de atualizações).

---

## 3. Glossário pt / en / zh-CN (termos do setor)

> Validar com os amigos chineses do usuário antes da entrega. Onde há dois termos comuns, o primeiro é o recomendado para a interface.

| # | Português | English | 中文 (zh-CN) |
|---|---|---|---|
| 1 | Jogador | Player | 会员（玩家） |
| 2 | Cadastro | Registration | 注册 |
| 3 | Cadastrado sem depósito | Registered, no deposit | 注册未充值 |
| 4 | Primeiro depósito (FTD) | First-time deposit (FTD) | 首充（首存） |
| 5 | Segundo depósito | Second deposit | 二充 |
| 6 | Redepósito | Redeposit | 复充 |
| 7 | Taxa de redepósito | Redeposit rate | 复充率 |
| 8 | Depósito | Deposit | 充值（存款） |
| 9 | Depósito pendente / não pago | Pending (unpaid) deposit | 待支付订单 |
| 10 | Depósito recusado | Failed deposit | 充值失败 |
| 11 | Saque | Withdrawal | 提款（出款） |
| 12 | Tempo até o 1º depósito | Time to first deposit | 首充时长 |
| 13 | Dias sem depositar | Days since last deposit | 未充值天数 |
| 14 | Ticket médio | Average deposit | 平均充值金额 |
| 15 | Temperatura | Temperature | 热度 |
| 16 | Pegando fogo | On fire | 火爆 |
| 17 | Quente | Hot | 热 |
| 18 | Morno | Warm | 温 |
| 19 | Frio | Cold | 冷 |
| 20 | Congelado | Frozen | 沉睡（冰冻） |
| 21 | Kanban | Board | 看板 |
| 22 | Régua (automação) | Automation flow | 自动化流程 |
| 23 | Campanha / disparo | Campaign / Broadcast | 营销活动（群发） |
| 24 | Modelo de mensagem | Message template | 消息模板 |
| 25 | Receita em risco | Revenue at risk | 风险收入 |
| 26 | Risco de saída | Churn risk | 流失风险 |
| 27 | Retenção (D1/D7/D30) | Retention (D1/D7/D30) | 留存（次日／7日／30日） |
| 28 | Taxa de conversão | Conversion rate | 转化率 |
| 29 | Influenciador | Influencer | 主播（KOL） |
| 30 | Agente / subagente | Agent / sub-agent | 代理／下级代理 |
| 31 | Link de indicação | Referral link | 推广链接 |
| 32 | Código de indicação | Referral code | 邀请码 |
| 33 | Comissão | Commission | 佣金 |
| 34 | CPA (por depositante) | CPA | CPA（按首充计佣） |
| 35 | RevShare (participação na receita) | Revenue share | 负盈利分成 |
| 36 | Prejuízo acumulado | Negative carryover | 亏损结转 |
| 37 | GGR (receita bruta de jogo) | GGR | 公司输赢（GGR） |
| 38 | NGR (receita líquida de jogo) | NGR | 净输赢（NGR） |
| 39 | Bônus | Bonus | 彩金（红利） |
| 40 | Rollover (exigência de apostas) | Wagering requirement | 流水（打码量） |
| 41 | Aposta válida | Valid bet / Turnover | 有效投注 |
| 42 | Rebate / cashback | Rebate / Cashback | 返水 |
| 43 | Kill rate (margem da casa) | Hold % | 杀率 |
| 44 | Caçador de bônus | Bonus hunter | 羊毛党（套利） |
| 45 | Multicontas | Multi-accounting | 一人多号 |
| 46 | Casa (marca) | Brand / Site | 站点（品牌） |
| 47 | Atendente | Support agent | 客服 |
| 48 | Gerente VIP | VIP manager | VIP专员 |
| 49 | Chave de API | API key | API密钥 |
| 50 | Webhook | Webhook | 回调地址 |
| 51 | Exportar | Export | 导出 |
| 52 | Autoexclusão | Self-exclusion | 自我排除 |
| 53 | Chargeback | Chargeback | 拒付 |
| 54 | Gateway de pagamento | Payment gateway | 支付通道 |

**Regras de localização (zh)**
- Fonte Noto Sans SC; títulos em zh sem caixa alta condensada (Bebas/Anton não têm caracteres chineses) — usar peso 700–900.
- Números grandes em **万** (ex.: 12,3万) no zh; em pt/en, separadores locais.
- **Cor de variação**: padrão chinês (vermelho = alta, verde = queda) automático quando o idioma é zh, com opção de trocar.
- Rótulos curtos: os textos em zh ocupam ~40% do comprimento do pt; os componentes devem aceitar texto curto e longo sem quebrar.
- Temperaturas: manter emoji/ícone igual nos 3 idiomas (🔥 etc.) para leitura universal.

---

## 4. Argumentos de venda e roteiro de demo

### 3 argumentos mais fortes
1. **"É seu, para sempre — e conecta hoje."** Os CRMs especializados cobram por cotação, todo ano, e levam 2 a 4 meses para entrar no ar. Aqui: licença vitalícia, código-fonte, dados no servidor do próprio dono, conexão em 1 dia com chave de API e simulador.
2. **"Mostra dinheiro, não gráfico."** Cada coluna do Kanban tem um valor em dinheiro; o topo mostra a **receita em risco**; cada campanha mostra quanto depositaram depois da mensagem. O dono não precisa de analista.
3. **"Feito para quem tem várias casas e vive de influenciador — em chinês."** Clonar casa em minutos, visão de todas as casas juntas, influenciador com números transparentes e comissão calculada, tudo com os termos que o operador chinês usa (首充, 复充, 流水, 返水).

### Roteiro de demo (5 minutos)
| Tempo | Tela | O que mostrar | Frase |
|---|---|---|---|
| 0:00–0:30 | Dashboard em 中文, "todas as casas" | Depósitos hoje, 首充, receita em risco em 万, cor vermelha = alta; troca ao vivo para pt/en | "Tudo das suas casas numa tela, no seu idioma." |
| 0:30–1:30 | Kanban | Simulador gera um cadastro → card aparece em "Novo"; depósito → card voa para "Pegando fogo"; coluna Morno com soma em dinheiro e tempo na coluna | "Ninguém precisa mexer: o jogador muda de cor sozinho." |
| 1:30–2:15 | Ficha do jogador | 4 números (total, nº de depósitos, tempo até o 1º depósito, dias sem depositar), ritmo pessoal "atrasado 2 dias", linha do tempo com mensagem → depósito | "Você sabe quando ele deveria ter voltado." |
| 2:15–3:00 | Régua + WhatsApp | "Virou Morno → WhatsApp com o bônus X"; 3 números conectados com saúde verde; botão Pausar tudo; resultado: enviados → depositaram → valor | "Cada mensagem ligada ao dinheiro que voltou." |
| 3:00–3:45 | Influenciadores | Ranking; influenciador X: jogadores por temperatura, taxa de 2º depósito, comissão calculada e extrato | "Você sabe quem traz jogador que fica, e ele vê o mesmo número que você." |
| 3:45–4:30 | Integrações | Gerar chave de API, testar conexão com log ao vivo; **Clonar casa** em 1 clique; Pixel recebendo Purchase com valor | "Casa nova pronta em minutos, com o anúncio aprendendo com quem deposita." |
| 4:30–5:00 | Fechamento | Exportar com permissão, celular mascarado para atendente | "A base é sua, ninguém leva. E o sistema também é seu, para sempre." |

---

## 5. O que eu cortaria ou simplificaria

1. **Unificar o risco**: "jogador atrasado", "sinais de esfriamento", "score de risco de saída", "alerta vai esfriar" e "receita em risco" viram **um único motor de risco** com um número no card e um total em dinheiro no topo. Não construir telas separadas.
2. **Unificar bônus**: termômetro de custo, índice de dependência e etiqueta "caçador de bônus" viram **um painel "Saúde do bônus"**.
3. **Unificar resultado de campanha**: resultado dos disparos, campanha → dinheiro e grupo de controle viram **um relatório**.
4. **Detector de conflito de campanha**: reduzir a um **limite de mensagens por pessoa por dia** (somando casas). O resto é complexidade sem retorno na v1.
5. **Agentes de 7 níveis**: só 2 níveis na v1 (influenciador → subinfluenciador), com o modelo de dados preparado para N.
6. **Portal do influenciador, fila de aprovação de comissões em lote, postback S2S**: adiar; o extrato PDF com status resolve a transparência.
7. **Recusado × abandonado**: não é módulo; é uma **variável** da régua de depósito pendente.
8. **Fila de revisão de saque e painel de chargeback**: adiar; são funções do financeiro/plataforma. Aceitar os eventos no contrato e guardar.
9. **Linha do tempo animada, calculadora de custo do disparo, medidor de limite do portfólio, Click-to-WhatsApp, monitor de qualidade do Pixel**: adiar.
10. **Dashboards fixos, sem construtor de relatórios**: o dono chinês quer abrir e ver, não montar BI. Exportar para Excel cobre o resto.
