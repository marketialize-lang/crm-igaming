# B1 — Dores ocultas dos operadores (dados, retenção, pagamentos, VIP, fraude, multimarca, equipe, influenciadores)

> Pesquisa do agente B1 · 18/11/2026 · Base: plano v4 (`claude/01-planejamento-crm-igaming.md`)
> Legenda: **[NOVA]** = não está no plano v4 · **[PARCIAL]** = existe no v4, mas precisa evoluir · **[JÁ NO V4]**
> Prioridade = impacto × esforço → **Alta / Média / Baixa**

Observação sobre as fontes: muitos números vêm de blogs de fornecedores (track360, Fluid, Optimove, SEON) e devem ser tratados como referência de mercado, não como verdade absoluta. As buscas em chinês (菠菜 运营 痛点, 代理 结算 负盈利, 出款 流失, 电销 回访) retornaram quase só traduções de sites ocidentais e páginas de baixa qualidade; não encontrei fonte chinesa primária confiável. As dores asiáticas abaixo vêm de fontes ocidentais sobre Ásia e da lógica do modelo de agentes.

---

## A. Retenção e funil

### 1. A maioria dos depositantes nunca faz o 2º depósito — e ninguém mede isso por origem [NOVA] · **Alta**
- **Dor oculta**: o dono olha cadastros e FTDs; a perda real está no 2º depósito. Taxa saudável de redepósito em cassino é 30–50% (esportes 20–40%); abaixo de 15% indica tráfego ruim. Ou seja, 50–70% dos FTDs não voltam.
- **Evidência**: https://track360.io/glossary/player-redeposit-rate · janela crítica de 48h após o FTD: https://track360.io/pt-br/blog/retencao-de-jogadores-cassino-online-guia-operador-2026
- **Impacto**: CPA típico de R$ 150–400 por FTD (mesma fonte); cada FTD que não volta é CPA queimado.
- **Funcionalidade**: **Painel do 2º depósito** — taxa de redepósito e tempo médio até o 2º depósito por casa, campanha, anúncio e influenciador; alerta quando uma origem cai abaixo de 15%; coluna/etiqueta "FTD aguardando 2º depósito" com contador de horas (janela de 48h).

### 2. Reativação genérica quase não converte [PARCIAL] · **Alta**
- **Dor oculta**: o time manda o mesmo "volte e ganhe bônus" para todos. Reativação com oferta genérica converte abaixo de 2%; com campanha personalizada, 8–15%.
- **Evidência**: https://track360.io/pt-br/blog/retencao-de-jogadores-cassino-online-guia-operador-2026
- **Impacto**: 4 a 7× mais reativações com o mesmo volume de mensagens.
- **Funcionalidade**: **Biblioteca de réguas prontas** com as janelas do mercado (48h pós-FTD, 3, 7, 14 e 30 dias) e variáveis de personalização obrigatórias (jogo favorito, valor do último depósito, nome do influenciador); relatório que compara conversão de mensagem genérica × personalizada.

### 3. Sinais de saída que o CRM não enxerga [PARCIAL] · **Alta**
- **Dor oculta**: a temperatura do v4 olha só depósitos. Os sinais de saída citados pelo mercado são: sessões caindo (ex.: de 5 para 1 por semana), **saque do saldo total**, pausa de 2+ semanas e **reclamação de suporte não resolvida**.
- **Evidência**: https://track360.io/pt-br/blog/retencao-de-jogadores-cassino-online-guia-operador-2026
- **Funcionalidade**: **Score de risco de saída** no card, combinando queda de logins, saque total do saldo, quebra do ritmo pessoal e reclamação aberta; o jogador pode estar "Quente" e já com risco alto.

### 4. Mandar bônus para quem está bravo com a casa [NOVA] · **Média**
- **Dor oculta**: jogador com reclamação aberta (saque atrasado, bônus cancelado) recebe disparo de "promoção imperdível", piora a irritação, vira denúncia e reclamação pública. 70% dos operadores veem a velocidade de resolução como fator de retenção.
- **Evidência**: https://www.comm100.com/blog/state-of-customer-support-igaming-survey-report
- **Funcionalidade**: evento `ticket_aberto` / `ticket_resolvido` (ou marcação manual); o card mostra "reclamação aberta" e o jogador sai da régua promocional até a resolução; quando resolver, a régua envia "resolvido + gesto de desculpas".

---

## B. Pagamentos e saques

### 5. Gateway caindo parece "jogador desistindo" [NOVA] · **Alta**
- **Dor oculta**: quando o provedor de pagamento (PSP) cai ou um banco começa a recusar, o dono só vê "depósitos baixos hoje". A queda vira falha de depósito silenciosa. Estudo da Worldpay citado: 30% dos jogadores abandonam a aposta se o pagamento é recusado; bancos podem recusar por categoria (MCC 7995).
- **Evidência**: https://igaming.createit.com/news/payment-provider-dependency-risks-in-igaming/
- **Impacto**: horas de depósitos perdidos por casa sem ninguém perceber.
- **Funcionalidade**: **Monitor de pagamentos** — taxa de sucesso de depósito em tempo real por casa, método e gateway (campos `metodo` e `gateway` no evento); alerta imediato ao dono quando a taxa cai X% abaixo da média da mesma hora.

### 6. Recusado ≠ abandonado [PARCIAL] · **Média**
- **Dor oculta**: o v4 recupera "depósito iniciado e não pago". Mas recusado pelo banco e abandonado pelo jogador pedem mensagens diferentes (um precisa de método alternativo, o outro de um empurrão).
- **Evidência**: https://corefy.com/blog/4-factors-preventing-gambling-players-from-checking-out (recusas e páginas de pagamento lentas/confusas)
- **Funcionalidade**: campo `status_falha` (recusado / expirado / cancelado) no evento; régua diferente para cada um; relatório de recuperação por motivo.

### 7. Saque lento destrói a confiança — e o VIP sai calado [PARCIAL] · **Alta**
- **Dor oculta**: filas genéricas: chat de 15–30 min, aprovação de saque 4–6h, resolução 24–48h; meta sugerida para VIP: saque em menos de 1h. VIP raramente reclama, simplesmente vai embora.
- **Evidência**: https://toeshee.imaginamos.com/?p=653 (números ilustrativos, sem fonte primária)
- **Funcionalidade**: **SLA de saque** — tempo entre `saque_solicitado` e `saque_pago` por casa e por nível do jogador; alerta quando um saque de VIP passa de 1h; ranking de casas por tempo de pagamento.

### 8. Chargeback silencioso até a conta do adquirente cair [NOVA] · **Média**
- **Dor oculta**: chargeback em iGaming fica em 2–4% (e-commerce 0,5–1%); 60–70% é "fraude amigável" (o próprio jogador contesta). Cada US$ 100 contestados custam cerca de US$ 207; acima de certos limites das bandeiras há multa e risco de encerramento da conta.
- **Evidência**: https://thefinrate.com/igaming-payment-statistics-2026-revenue-processing-volumes-chargeback-rates-by-region/
- **Funcionalidade**: evento `chargeback`; marca no card e bloqueio automático de ofertas para esse jogador; painel de **taxa de chargeback por casa, método e influenciador**, com alerta antes de chegar ao limite configurado.

---

## C. Bônus

### 9. Custo de bônus fora de controle sem ninguém ver [NOVA] · **Alta**
- **Dor oculta**: referência saudável: custo de bônus entre 15% e 25% do GGR; 25–32% é zona de atenção; acima de 30–35% é emergência de margem. Um bônus de 100% custa na prática 0,25–0,40 do depósito; custo real 10–15% acima do teórico indica abuso.
- **Evidência**: https://track360.io/blog/casino-bonus-economics-cost-ratio-operator-guide-2026
- **Funcionalidade**: **Termômetro de custo de bônus** por casa, bônus do catálogo, campanha e influenciador (evento `bonus_creditado` com valor e `bonus_convertido`); cores verde/amarelo/vermelho com os limites acima, editáveis.

### 10. O abuso só é descoberto depois que o dinheiro saiu [PARCIAL] · **Alta**
- **Dor oculta**: sem detecção, perde-se 4–11% do GGR financiado por bônus. Pegar o abuso em até 72h após liberar o bônus recupera 60–80%; depois do saque pago, só 20–35%.
- **Evidência**: https://www.track360.io/blog/bonus-abuse-detection-igaming-operator-playbook-2026
- **Sinais prontos (da mesma fonte)**: saque menos de 72h depois de cumprir o rollover; apostas até 110% do rollover mínimo; mais de 85% dos depósitos com bônus; 2+ contas com o mesmo aparelho ou meio de pagamento; primeiro saque com conta de menos de 7 dias.
- **Funcionalidade**: **Fila de revisão de saque** — quando um `saque_solicitado` bate nesses sinais, aparece um alerta para o financeiro revisar antes de pagar (o CRM só alerta; a decisão é da casa). Limites editáveis.

### 11. Caçador de bônus come o orçamento de quem dá lucro [NOVA] · **Média**
- **Dor oculta**: jogadores que só depositam quando há oferta recebem as ofertas mais caras.
- **Evidência**: https://blask.com/knowledge/retention-manager/ (jogadores "bonus-driven" como dor do gestor de retenção)
- **Funcionalidade**: etiqueta automática **"Caçador de bônus"** (% de depósitos feitos com bônus); opção na régua de excluir essa etiqueta de bônus em dinheiro.

---

## D. Influenciadores e agentes

### 12. Influenciador traz FTD rápido e jogador que não volta [NOVA] · **Alta**
- **Dor oculta**: o 1º depósito chega rápido; o 2º desacelera. CPA e FTD enganam; as métricas úteis são tempo até a 2ª sessão (24–48h), taxa de visita repetida e momento do 2º depósito. Os gatilhos de CRM começam tarde demais para esse público.
- **Evidência**: https://altenar.com/blog/high-traffic-with-low-loyalty-and-the-real-story-behind-influencer-acquisition/
- **Funcionalidade**: **Placar de qualidade do influenciador** (redepósito, D7/D30, valor médio em 30/90 dias, % caçador de bônus, chargeback) + **boas-vindas específicas por influenciador** (a 1ª mensagem cita o influenciador e continua a promessa do conteúdo dele).

### 13. Pagar RevShare sobre o bruto e sem prejuízo acumulado [NOVA] · **Alta**
- **Dor oculta**: sem "carryover negativo", um mês de prejuízo do influenciador é ignorado. Exemplo: 30% de RevShare, +10.000 num mês e −4.000 no seguinte → sem carryover a casa paga 3.000 sobre 6.000 líquidos (50% efetivo). Pagar sobre GGR em vez de NGR também paga comissão sobre bônus.
- **Evidência**: https://track360.io/glossary/negative-carryover · https://track360.io/blog/casino-bonus-economics-cost-ratio-operator-guide-2026 · https://www.scaleo.io/blog/casino-streamer-partnerships-cpa-revshare/ (exemplo de contrato: CPA €80, 25% NGR por 6 meses, mínimo garantido €3.000/mês)
- **Funcionalidade**: **Motor de comissão** com base GGR ou NGR (desconta bônus e taxas), carryover negativo liga/desliga, mínimo garantido compensável, período de comissão (ex.: 6 meses) e extrato mensal por influenciador.

### 14. Pagar CPA antes de saber se o jogador é real [PARCIAL] · **Alta**
- **Dor oculta**: CPA por depositante pode chegar a US$ 300; fraudes típicas: contas sintéticas que depositam o mínimo e somem. Muitos programas só descobrem meses depois.
- **Evidência**: https://seon.io/resources/referral-fraud-in-igaming · https://astro.cellxpert.com/2026/05/affiliate-fraud-igaming-prevention-guide/
- **Funcionalidade**: **FTD qualificado** (depósito mínimo + X apostas + Y dias de vida ou 2º depósito) e **carência de pagamento** (comissão fica "pendente" N dias antes de "liberada"); **estorno (clawback)** automático se o jogador cair no antifraude. O selo de qualidade do v4 vira regra de pagamento.

### 15. Atribuição do streamer se perde [PARCIAL] · **Média**
- **Dor oculta**: o espectador troca de aparelho, digita a URL ou usa cupom; o clique não é contado e o influenciador reclama.
- **Evidência**: https://www.scaleo.io/blog/casino-streamer-partnerships-cpa-revshare/
- **Funcionalidade**: atribuição por **link + código de cupom + campo "como nos conheceu"**, com regra de prioridade configurável e tela de disputa de atribuição (o gestor reatribui manualmente com log).

### 16. Rede de agentes multinível sem extrato confiável [NOVA] · **Média**
- **Dor oculta**: no modelo asiático (代理), agentes e subagentes cobram comissão sobre a rede; disputas de cálculo e prejuízo acumulado geram atrito e pagamento a mais. (Inferência a partir do modelo de afiliados acima; não achei fonte chinesa primária confiável.)
- **Funcionalidade**: o módulo de influenciadores aceita **hierarquia** (influenciador → subinfluenciador) com percentual por nível, usando o mesmo motor de comissão (item 13).

---

## E. VIP e equipe

### 17. Dependência de poucas baleias [NOVA] · **Alta**
- **Dor oculta**: até 80% do lucro pode vir de um pequeno grupo VIP; uma conta perdida mexe no resultado do mês. Carteira típica de 25–80 contas por gerente.
- **Evidência**: https://blask.com/knowledge/what-is-a-vip-manager-in-igaming/ · top 5% ≈ 70% da receita (ilustrativo): https://toeshee.imaginamos.com/?p=653
- **Funcionalidade**: **Painel de concentração de receita** (% do mês vindo dos top 10/50/100 jogadores por casa) + **alerta de baleia esfriando** prioritário para o dono e o gerente.

### 18. Gerente VIP sem carteira, sem SLA, sem KPI [PARCIAL] · **Alta**
- **Dor oculta**: VIP espera na mesma fila que o pequeno apostador. KPIs do mercado: retenção VIP, churn dos top, reativação de VIP inativo e custo das cortesias × receita incremental.
- **Evidência**: https://blask.com/knowledge/what-is-a-vip-manager-in-igaming/ · https://toeshee.imaginamos.com/?p=653
- **Funcionalidade**: **Carteira do gerente** (jogadores atribuídos, limite por gerente), conversas de VIP no topo da caixa de entrada com cronômetro de resposta, alerta se ninguém respondeu em X min, e painel de KPIs por gerente.

### 19. Campanha leva crédito pelo que ia acontecer de qualquer jeito [NOVA] · **Média**
- **Dor oculta**: atribuição mostra quem recebeu a mensagem e depositou, não se a mensagem causou o depósito. No exemplo da Optimove, 60% da receita "da campanha" teria acontecido sem ela. Recomenda-se separar 10–20% do público como grupo de controle.
- **Evidência**: https://www.optimove.com/resources/blog/would-our-customers-have-bought-anyway-even-without-this-campaign
- **Funcionalidade**: **Grupo de controle** opcional por campanha/régua e relatório de **lucro incremental** (estava no v2 e saiu no v3; volta como item do relatório de disparos).

### 20. Dados espalhados entre sistemas [JÁ NO V4] · —
- **Dor**: dados divididos entre BI, produto e suporte, segmentos incompletos.
- **Evidência**: https://blask.com/knowledge/retention-manager/
- **No v4**: o próprio CRM unifica (eventos da casa + WhatsApp + Pixel). Usar como argumento de venda.

---

## F. Multimarca

### 21. O mesmo jogador em várias casas do mesmo dono [NOVA] · **Alta**
- **Dor oculta**: quem abre casa toda semana tem jogadores repetidos entre as marcas. Sem visão cruzada: o mesmo jogador pega o bônus de boas-vindas em 5 casas, recebe 5 mensagens no mesmo dia de 5 números (vira denúncia) e as casas se canibalizam. Arquiteturas multimarca precisam de desenho deliberado para não vazar dados entre marcas.
- **Evidência**: https://sourcecodelab.co/?p=115431 (vazamento de dados/saldo entre marcas; não trata jogador duplicado — a dor é inferência do modelo "casa nova toda semana")
- **Funcionalidade**: **Identidade entre casas** — o CRM reconhece o mesmo celular/documento em casas do mesmo dono (sem misturar os dados de casas de donos diferentes); mostra "também joga em: Casa B, Casa C"; regra "1 bônus de boas-vindas por pessoa no grupo" (alerta); limite de mensagens por pessoa por dia somando todas as casas.

---

## G. Jogo responsável

### 22. Reativar quem está perdendo demais [PARCIAL] · **Média**
- **Dor oculta**: há tensão entre a pressão comercial para reativar e a obrigação de intervir com jogador em risco; supressão de jogo responsável precisa estar dentro da lógica da campanha. 55,2% dos operadores apontam ferramentas de jogo responsável desconectadas.
- **Evidência**: https://blask.com/knowledge/what-is-a-vip-manager-in-igaming/ · https://blask.com/knowledge/retention-manager/ · https://www.comm100.com/blog/state-of-customer-support-igaming-survey-report
- **Funcionalidade**: **Trava de risco** — sinais configuráveis (depósitos em escalada, muitos depósitos na madrugada, depósito logo após perder tudo) tiram o jogador das réguas promocionais e geram tarefa de contato cuidadoso para a equipe. Protege o jogador e a reputação dos números.

---

## Tabela-resumo de prioridade

| # | Funcionalidade | Status | Impacto | Esforço | Prioridade |
|---|---|---|---|---|---|
| 1 | Painel do 2º depósito | NOVA | Alto | Baixo | **Alta** |
| 5 | Monitor de pagamentos (taxa de sucesso por gateway) | NOVA | Alto | Baixo | **Alta** |
| 9 | Termômetro de custo de bônus | NOVA | Alto | Médio | **Alta** |
| 10 | Fila de revisão de saque (sinais de abuso) | PARCIAL | Alto | Médio | **Alta** |
| 12 | Placar de qualidade do influenciador + boas-vindas por influenciador | NOVA | Alto | Médio | **Alta** |
| 13 | Motor de comissão (NGR, carryover, mínimo garantido) | NOVA | Alto | Médio | **Alta** |
| 14 | FTD qualificado + carência + estorno | PARCIAL | Alto | Médio | **Alta** |
| 17 | Concentração de receita + baleia esfriando | NOVA | Alto | Baixo | **Alta** |
| 18 | Carteira do gerente VIP + SLA | PARCIAL | Alto | Médio | **Alta** |
| 21 | Identidade entre casas | NOVA | Alto | Médio | **Alta** |
| 2 | Biblioteca de réguas prontas | PARCIAL | Alto | Baixo | **Alta** |
| 3 | Score de risco de saída | PARCIAL | Alto | Médio | **Alta** |
| 7 | SLA de saque | PARCIAL | Médio | Baixo | **Média** |
| 4 | Reclamação aberta pausa a régua | NOVA | Médio | Baixo | **Média** |
| 6 | Recusado × abandonado | PARCIAL | Médio | Baixo | **Média** |
| 8 | Painel de chargeback | NOVA | Médio | Baixo | **Média** |
| 11 | Etiqueta "caçador de bônus" | NOVA | Médio | Baixo | **Média** |
| 15 | Atribuição link + cupom + "como nos conheceu" | PARCIAL | Médio | Médio | **Média** |
| 16 | Hierarquia de influenciadores (subagentes) | NOVA | Médio | Médio | **Média** |
| 19 | Grupo de controle / lucro incremental | NOVA | Médio | Médio | **Média** |
| 22 | Trava de risco (jogo responsável) | PARCIAL | Médio | Médio | **Média** |
| 20 | Unificação de dados | JÁ NO V4 | — | — | — |

## Novos eventos que a API de entrada precisa aceitar (para o contrato da Fase 1)
- `deposito_falhou` com `status_falha` (recusado / expirado / cancelado), `metodo`, `gateway`
- `bonus_creditado`, `bonus_convertido`, `bonus_cancelado` (valor, id do bônus do catálogo)
- `chargeback`
- `ticket_aberto`, `ticket_resolvido`
- `deposito` e `saque_*` com `metodo` e `gateway`
- `cadastro` com `documento_hash` e `device_id` (para identidade entre casas e antifraude) e `cupom`
