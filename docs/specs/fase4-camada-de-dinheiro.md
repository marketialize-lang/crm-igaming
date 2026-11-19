# Especificação — Fase 4: Camada de dinheiro

> Autor: A3 (produto). Base: plano v5; pesquisas B1, B2, B3, A1 (rodadas 1 e 2), A3 rodada 2. Valores de referência do setor marcados **(ref.)** vêm das pesquisas; os marcados **(a confirmar)** vieram de fontes não lidas na íntegra e não devem ir para material de venda antes de confirmar.
> Regras transversais (valem para todos os itens): trava de jogo responsável e supressões (autoexcluído, menor, opt-out, risco de dano nível 3) **sempre** antes de qualquer oferta; nada de oferta disparada por perda grande ou saldo zerado; RLS por tenant/casa; tudo nas 3 línguas.

Índice
1. Fila do dia
2. Motor de risco completo (regras + regressão logística + BG/NBD/Gamma-Gamma + baleia precoce + risco de dano)
3. Concentração de receita
4. Identidade entre casas do mesmo dono
5. Saúde do bônus
6. Monitor de pagamentos
7. SLA de saque
8. Cohort de retenção
9. Relatório diário (日报)
10. Equipe & 提成
11. IA: tradução de conversas e resumo do jogador
12. Qualidade das conversas (质检)
13. Pedidos de mudança no contrato/shared

---

## 1. Fila do dia

**Objetivo.** Toda manhã cada atendente/gerente abre uma lista curta de **quem contatar hoje, por quê e com o quê**, ordenada por dinheiro em jogo. Transforma dados em tarefa.

**Telas.**
- **Fila do dia** (menu principal; por usuário): seções com contador — ① Baleias esfriando, ② Atrasados no ritmo (2+ sinais), ③ Janela do 2º depósito (FTD há < 48h), ④ VIPs que ignoram a automação (contato humano), ⑤ Depósito pendente sem resposta, ⑥ Tarefas vencidas, ⑦ **Contato de cuidado** (risco de dano nível 3 — sem oferta, roteiro de cuidado). Cada item: card do jogador, motivo em 1 linha, valor em jogo, ação sugerida (abrir conversa, roteiro, criar tarefa, "não contatar hoje").
- Ao concluir: resultado (contatado / sem resposta / não quis / depositou) — alimenta a atribuição (seção 10).
- Visão do gerente: filas de todos os atendentes, itens não tratados, redistribuir.

**Regras.**
- Gerada às 08:00 no fuso do usuário (configurável) e atualizada em tempo real durante o dia (item novo aparece com destaque).
- Tamanho máximo por atendente (padrão 40 itens), priorizado por `valor em jogo = receita em risco (30d)` e, empate, pelo valor previsto 90d.
- Um jogador aparece em **uma** seção só (a de maior prioridade, na ordem ①→⑦; ⑦ tem prioridade de exibição mas fica isolada).
- VIP "ignora automação" = 3 mensagens automáticas seguidas sem resposta nem depósito em 7 dias → sai da régua automática e entra em ④.
- Itens da seção ⑦ nunca mostram botão de oferta/bônus.
- Respeita carteira (atendente vê só os seus jogadores, a não ser gerente).

**Dados.** Saídas do motor de risco (2), `deposito_iniciado`, conversas (Fase 2), tarefas, atribuição de carteira.

**Métricas de sucesso.** ≥ 80% dos itens tratados no dia; receita recuperada dos itens tratados (depósitos em 7 dias após o contato) visível por atendente.

**Critérios de aceite.**
- Com o simulador (relógio de demo), a fila do atendente mostra os jogadores esperados em cada seção (gabarito do A2).
- Jogador com risco de dano nível 3 aparece só em ⑦ e nenhuma ação de oferta fica disponível.
- Concluir item com "depositou" cria o vínculo de atribuição.

---

## 2. Motor de risco completo

Um único motor, com um número no card (0–100), **3 motivos** em texto e o total em dinheiro no topo. Quatro camadas; a casa vê qual está ativa.

### 2.1 Camada 1 — Regras (já existe na Fase 1)
Ritmo pessoal, atraso, receita em risco simples. Fallback quando não há dados para as camadas 2–3.

### 2.2 Camada 2 — Risco de saída por regressão logística (treinada com os dados da própria casa)
- **Rótulo**: "não depositou nos próximos 14 dias" (configurável 7/14/30), entre jogadores com depósito nos últimos 30 dias.
- **Variáveis** (todas do contrato v1): dias desde o último depósito; atraso relativo (`dias_sem_depositar / intervalo_médio`); depósitos em 7/30/90 dias; tendência (depósitos 7d ÷ média semanal dos 28d anteriores); ticket médio e desvio; % de depósitos com bônus; saques ÷ depósitos em 30d; depósitos falhados em 7d; dias desde o último saque pago; logins 7d vs média; troca de categoria favorita (`by_category`); dias desde o cadastro; origem (influenciador/anúncio/orgânico).
- **Treino**: semanal, dentro do servidor do cliente (TypeScript puro; sidecar Python opcional), sem serviço externo. Variáveis padronizadas; regularização L2; divisão temporal (treina no passado, valida nas últimas 4 semanas).
- **Liga sozinho** só com **≥ 90 dias de histórico e ≥ 200 jogadores que saíram** na casa (ref.); e só se, na validação, **AUC ≥ 0,70** e recall no decil de maior risco ≥ 2× a média. Senão, fica na Camada 1 e mostra "modelo aprendendo: faltam X dias / Y saídas".
- **Motivos**: as 3 variáveis com maior contribuição (`coeficiente × valor padronizado`) viram frases prontas nas 3 línguas ("atrasado 2× o ritmo", "3 depósitos recusados nesta semana", "sacou 80% do que depositou").
- **Painel "o modelo acertou?"**: mês anterior — recall e precisão entre quem realmente saiu; curva por decil.

### 2.3 Camada 3 — Valor previsto 30/90 dias (BG/NBD + Gamma-Gamma)
- **Entradas** por jogador: frequência (nº de depósitos repetidos), recência (idade no último depósito), T (idade do jogador), valor médio dos depósitos repetidos.
- **Saídas**: depósitos esperados em 30/90 dias, **P(ativo)**, valor esperado por depósito → **valor previsto 30/90d** (em depósito; multiplicar pelo hold da casa, de `resumo_apostas`, para estimar receita).
- Ajuste semanal por casa (Nelder–Mead); **limitar outliers** (acima do percentil 99,5 do valor médio, truncar no ajuste) porque baleias distorcem o modelo.
- Liga com ≥ 90 dias e ≥ 1.000 jogadores com depósito repetido; senão usa a projeção da Camada 1.
- Validação: erro absoluto percentual médio da previsão de 30 dias no período de validação, mostrado no painel.

### 2.4 Receita em risco (fórmula final)
`receita_em_risco_30d = valor_previsto_30d_se_ativo × P(saída)` — com P(saída) da Camada 2 (ou `1 − P(ativo)` da Camada 3, ou regra da Camada 1, nesta ordem de preferência).

### 2.5 Baleia precoce
- Nos **primeiros 15 dias** do jogador, a cada evento: percentil do 1º depósito **dentro da casa e do país**; tempo até o 2º depósito; nº e soma de depósitos nas primeiras 72h; stake médio (`resumo_apostas`); método.
- Pontuação = média ponderada dos percentis (pesos configuráveis; padrão 40% soma 72h, 25% 1º depósito, 20% tempo até o 2º — invertido, 15% stake médio).
- Acima do limiar (padrão percentil 97 da pontuação na casa) → alerta para o gerente VIP e item na Fila do dia (①/④).
- **Passa pela trava de risco de dano antes de qualquer oferta.**

### 2.6 Risco de dano (jogo responsável) — nível 1 a 3
- Sinais: depósitos no dia > 3× a média diária do jogador; depósitos de madrugada (00h–05h no fuso do jogador) em ≥ 3 dias de 7; depósito repetido logo após depósito recusado (≥ 3 tentativas em 30 min); aumento rápido do ticket (média 7d > 3× média 30d); saque cancelado para voltar a jogar (se o evento existir); palavras de dano na conversa (lista configurável por idioma); contato iniciado pelo jogador falando de perda/controle.
- Nível 2: 2 sinais em 7 dias → ofertas automáticas pausadas, aviso ao gerente. Nível 3: 3+ sinais ou palavra de dano → **todas as ofertas suprimidas**, entra em "Contato de cuidado" (roteiro sem bônus), registro no histórico. Volta ao nível 1 só após 30 dias sem sinal **e** liberação manual registrada.
- **Painel de jogo responsável** do dono: quantos em nível 2/3, ofertas suprimidas, contatos de cuidado feitos.

**Dados (2.x).** `deposito`, `deposito_iniciado`, `deposito_falhou`, `saque_*`, `bonus_*`, `resumo_apostas`, `login`, conversas; proposta `saque_cancelado` (seção 13).
**Métricas de sucesso.** Recall ≥ 60% no decil de maior risco; receita recuperada dos jogadores contatados vs grupo de controle (relatório da Fase 2).
**Critérios de aceite.**
- Com menos de 90 dias/200 saídas, a Camada 2 fica desligada e a tela diz o que falta.
- Com o dataset sintético do A2 (efeito plantado: "atraso" e "depósitos falhados" aumentam a saída), o modelo liga, atinge AUC ≥ 0,70 e os motivos citam essas variáveis.
- BG/NBD reproduz, com tolerância de 2%, os valores de um caso de referência publicado (o A2 escolhe o dataset de referência, ex.: CDNOW).
- Jogador com 3 sinais de dano: nenhuma mensagem com bônus sai, inclusive de campanhas manuais.

---

## 3. Concentração de receita

**Objetivo.** Mostrar quanto do dinheiro depende de poucos jogadores e avisar quando um deles esfria.
**Telas.** Dashboard › Concentração: % dos depósitos e do NGR (30d) que vem do top 10 / 50 / 100 / 1%; curva acumulada; lista do top 100 com temperatura, risco, atendente responsável. Filtro por casa ou todas.
**Regras.** Alerta prioritário quando um jogador do top 50 (por NGR 90d) passa para Morno ou pior, ou tem P(saída) > 50%. Vai para a Fila do dia ① do responsável.
**Dados.** `deposito`, `resumo_apostas`.
**Métrica.** Todos os top-50 com atendente responsável atribuído.
**Aceite.** Percentuais batem com o banco; alerta disparado em < 1 min após a mudança de temperatura.

---

## 4. Identidade entre casas do mesmo dono

**Objetivo.** Reconhecer que o jogador da casa A é o mesmo da casa B (do **mesmo dono**), para ver o valor total da pessoa e evitar abuso de bônus de boas-vindas e excesso de mensagens.
**Telas.** Ficha do jogador: bloco "Também joga em" (casas, temperatura em cada uma, total consolidado). Configurações do dono: liga/desliga (**desligado por padrão**), chave de vínculo (celular, documento ou ambos).
**Regras.**
- Vínculo por `phone_hash` e/ou `document_hash` **dentro do mesmo tenant**, nunca entre donos diferentes.
- Limite de mensagens por **pessoa** por dia soma todas as casas (o limite da Fase 2 passa a contar por pessoa).
- Alerta "bônus de boas-vindas em mais de uma casa" (marca o jogador como possível caçador de bônus).
- Usuário que só tem acesso à casa A vê "também joga em outra casa do grupo", sem nome da casa B, a não ser que tenha acesso a ela.
**Dados.** `cadastro.phone`, `document_hash`, `bonus_concedido`.
**Aceite.** Dois tenants com o mesmo celular nunca são ligados (teste de RLS); desligar a função apaga os vínculos.

---

## 5. Saúde do bônus

**Objetivo.** Mostrar se o bônus está dando lucro ou só queimando dinheiro.
**Telas.** Dashboard › Saúde do bônus: custo do bônus ÷ GGR (por casa, por bônus do catálogo, por campanha, por influenciador), com faixas **saudável 15–25%**, **atenção 25–30%**, **emergência > 30%** (ref.); ROI por bônus = (depósitos em 7 dias após o bônus, atribuídos − custo do bônus) ÷ custo, contra grupo de controle; lista de **caçadores de bônus**.
**Regras.**
- Caçador de bônus: > 85% dos depósitos com bônus em 30 dias (ref.), ou saque < 72h após cumprir o rollover em 2+ ocasiões (ref.), ou bônus de boas-vindas em 2+ casas do grupo. Marcação → bônus automáticos suspensos para o jogador (o dono pode liberar).
- Regra de ouro exibida: o bônus deve devolver **2–3× o custo** (ref.); abaixo de 1× em 30 dias → alerta "bônus dando prejuízo".
**Dados.** `bonus_concedido`, `bonus_cumprido`, `bonus_cancelado`, `deposito`, `saque_*`, `resumo_apostas`, grupos de controle da Fase 2.
**Aceite.** Percentuais e ROI batem com cálculo manual no dataset do A2; perfil "caçador de bônus" do simulador é marcado.

---

## 6. Monitor de pagamentos

**Objetivo.** Avisar o dono antes do prejuízo quando o problema é **pagamento**, não jogador. (Nunca sugerir forma de contornar recusa ou bloqueio.)
**Telas.** Dashboard › Pagamentos: por método e gateway, por hora — taxa de aprovação, volume, tempo médio; conversão do **1º depósito** separada da dos **depósitos seguintes**; cadastro → 1º depósito; chargeback; depósitos ÷ saques por dia.
**Regras e referências (ref.).**
- Aprovação = `deposito` ÷ (`deposito` + `deposito_falhou` com motivo `recusado`).
- Conversão de pagamento iniciado: **1º depósito 28–40%** vs **repetido 65–78%**; alerta quando a taxa da hora cair > 15 pontos percentuais abaixo da mesma hora nos últimos 7 dias, com volume mínimo de 20 tentativas.
- Cadastro → 1º depósito: **fraco abaixo de 20%**.
- Chargeback (30 dias, ÷ transações): **verde < 0,5%**, **amarelo 0,5–1%**, **vermelho > 1%**; linha do limite da bandeira configurável (padrão **1,5%** — VAMP da Visa desde 01/04/2026).
- Alerta "gateway caiu": 0 aprovações em 15 min num gateway com média ≥ 10/15 min.
**Dados.** `deposito`, `deposito_iniciado`, `deposito_falhou` (`gateway`, `method`, `reason`), `chargeback`, `saque_*`, `cadastro`.
**Métrica.** Tempo entre a queda de um gateway e o alerta < 20 min.
**Aceite.** Simulador com "gateway falhando" (perfil do B3) gera o alerta; conversões batem com o banco.

---

## 7. SLA de saque

**Objetivo.** Saque demorado é a reclamação nº 1 e derruba confiança (ref.). Mostrar e cobrar o tempo.
**Telas.** Dashboard › Saques: mediana e p90 de `saque_solicitado → saque_pago` por casa e método; fila de saques pendentes por idade; saque → redepósito em 7 dias.
**Regras.** Alerta de saque de **VIP acima de 1h** (ref.) e de qualquer saque acima do SLA configurado (padrão 24h). Mensagem automática "saque pago" (régua da Fase 2) só após `saque_pago`. Proposta de evento `saque_cancelado` (seção 13).
**Aceite.** Percentis batem com o banco; alerta VIP > 1h dispara.

---

## 8. Cohort de retenção

**Objetivo.** Saber qual casa, campanha ou influenciador traz jogador que **fica**.
**Telas.** Grade: linhas = semana/mês de cadastro (ou de FTD); colunas = D1, D7, D30, D60, D90 (% que depositou de novo na janela) e valor acumulado por FTD; filtros por casa, campanha (`utm_campaign`/`ad_id`), influenciador, país. Mapa de calor.
**Regras.** Definição "retido em Dn" = pelo menos 1 depósito entre o dia após o FTD e Dn. Redepósito em 30 dias = % com 2+ depósitos em 30d.
**Aceite.** Valores batem com cálculo manual no dataset do A2; filtros combináveis.

---

## 9. Relatório diário (日报) automático

**Objetivo.** Acabar com o relatório feito à mão: o dono recebe o resumo do dia no idioma dele.
**Telas.** Configurações › Relatórios: quem recebe (usuário/papel), canal (WhatsApp para o próprio número do dono com opt-in, e-mail, PDF no painel), horário (padrão 09:00 do fuso do destinatário), escopo (casa, equipe, atendente, todas), idioma.
**Conteúdo.** Depósitos, FTD, 2º depósito, saques, NGR (se houver `resumo_apostas`), comparação com ontem e com a mesma data da semana passada; receita em risco; top 5 movimentos (baleias esfriando, influenciador destaque); alertas (pagamentos, SLA de saque, bônus); por equipe/atendente: depósitos atribuídos, itens da fila tratados. Opcional: 1 parágrafo escrito por IA (seção 11), com os números vindos do sistema (a IA só redige).
**Aceite.** PDF e mensagem gerados nas 3 línguas, com números iguais ao dashboard do mesmo período; envio respeita o horário e o fuso.

---

## 10. Equipe & 提成

**Objetivo.** Organizar a equipe como as casas já trabalham (conversão 转化 e manutenção 维护), registrar **quem trouxe cada depósito** e calcular a comissão de equipe (提成) — acabando com a briga por jogador.

**Telas.**
- **Equipes**: criar equipes (tipo conversão ou manutenção), membros, idiomas/mercados atendidos, capacidade (carteira máxima).
- **Distribuição**: regras de roteamento — "Novo" vai para a equipe de conversão por idioma/país do jogador (rodízio ponderado pela capacidade); no 1º depósito, passa para a equipe de manutenção (atendente fixo de carteira). VIP (selo ouro/diamante ou baleia precoce) → gerente VIP.
- **Painel do atendente**: carteira, fila do dia, depósitos atribuídos (dia/mês), conversão (cadastro → FTD), redepósito da carteira, tempo de resposta, 提成 do período, metas.
- **Painel da equipe/gerente**: ranking de atendentes, comparação entre equipes, itens não tratados, contestações de atribuição.
- **Transferir carteira**: selecionar atendente de origem (ou jogadores) → destino; 1 clique; auditado; histórico de atribuição preservado.
- **Roteiros e respostas rápidas** por idioma e situação (sem promessa de ganho; lista de frases proibidas da seção 12 bloqueia salvar).

**Regras de atribuição (提成).**
- Contato válido = conversa com resposta do jogador, ou mensagem manual entregue + resposta, ou ligação registrada (nota com tipo "ligação"), feito pelo atendente.
- Um depósito é atribuído ao atendente com o **último contato válido** nas **72h anteriores** (janela configurável 24–168h). Sem contato na janela → "orgânico" (sem 提成).
- FTD: atribuído à conversão; depósitos seguintes: à manutenção (dono da carteira), exceto se outro atendente fez o último contato válido na janela e a casa ligou "último contato vence".
- Mensagens automáticas (régua) não geram atribuição a atendente.
- **Desempate (C-3):** vence o contato válido **mais recente**; em empate exato de instante, o **menor ID de atendente** (comparação de texto). Mesma regra para duas linhas de carteira no mesmo instante. O resultado não depende da ordem em que os dados chegam.
- **Sem 提成** para jogador autoexcluído, com risco de dano nível 2/3 no momento do depósito, ou marcado como caçador de bônus/fraude.
- Reivindicação manual: o atendente pode pedir atribuição de um depósito "orgânico" com justificativa; o gerente aprova; tudo auditado.
- Cálculo do 提成 por equipe (configurável): % dos depósitos atribuídos, % do depósito líquido (depósitos − saques do mesmo jogador no período), valor fixo por FTD, ou escalonado por meta. Período mensal; fechamento com snapshot, como no extrato de influenciador (Fase 3), status pendente → aprovado → pago. **Saque atrasado (C-4):** no "% do líquido", saque que chega depois do fechamento do seu período vira **ajuste no período aberto** (mesma regra dos depósitos atrasados), descontado do atendente a quem o depósito do jogador foi atribuído no período original e limitado à base líquida que aquele período pagou para o jogador; o ajuste pode deixar o valor do período negativo (desconto). Ex.: depósito 1.000 em 20/03, saque 800 em 25/03 que chega em 10/04 (março fechado em 05/04), 10% → março 100,00; abril −80,00 (ref. 2026-03).

**Dados.** Conversas e status de mensagens (Fase 2), notas/ligações, `deposito`, `saque_*`, risco (2), fraude.
**Métricas de sucesso.** Contestações de atribuição < 3% dos depósitos atribuídos; tempo médio de primeira resposta da equipe visível e caindo.
**Critérios de aceite (exemplos para teste).**
- Jogador X: contato válido do atendente A em 10/03 10:00, depósito em 12/03 09:00 (47h) → **A**. Depósito em 14/03 11:00 (73h, janela 72h) → **orgânico**.
- Jogador Y: contato de A em 10/03, contato de B em 11/03, depósito em 12/03 → **B** (último contato vence).
- Jogador Z com risco de dano nível 3 no momento do depósito → **sem 提成**, depósito marcado "não elegível".
- Transferir carteira de A para C: novos depósitos vão para C; depósitos antigos continuam de A no histórico.
- 提成 de 2% sobre depósitos atribuídos de US$ 10.000 → **US$ 200,00**.

---

## 11. IA: tradução de conversas e resumo do jogador

**Objetivo.** Equipes falam hindi, coreano, vietnamita…; o dono lê chinês. A IA traduz e resume — com a **chave de IA do próprio cliente**, sem dado pessoal saindo do servidor.

**Telas.**
- Configurações › IA: provedor (compatível com API de chat — ex.: Anthropic, OpenAI, Azure, endpoint próprio compatível), chave (criptografada), modelo, **orçamento mensal** (corte automático), funções ligadas, idioma de destino por usuário.
- Na conversa: botão "Traduzir" (e opção "traduzir sempre para o meu idioma"); tradução abaixo do original, marcada como "tradução automática".
- Na ficha: "Resumo do jogador" (1 parágrafo) e "Sugestão de resposta" (o atendente edita antes de enviar; nunca envia sozinho).
- Opcional (se o A1 aprovar na Fase 5): "Pergunte aos dados" — a IA **só escolhe uma métrica de um catálogo fixo** e filtros; o sistema calcula; nada de SQL livre (ref.: modelos erram ~1 em 3 consultas sem catálogo).

**Regras de privacidade (obrigatórias).**
- **Anonimização antes de enviar**: nome → `[JOGADOR]`, atendente → `[ATENDENTE]`; remover celular, e-mail, documento, endereço, números de cartão/conta (regex por formato), links com parâmetros; IDs internos substituídos por tokens temporários; mapeamento só em memória do servidor para recolocar os nomes na resposta.
- O **resumo** é gerado a partir de **números e eventos já calculados** (sem texto livre do jogador além do necessário, anonimizado).
- Log de cada chamada: função, tamanho, custo estimado, usuário — **sem** o conteúdo enviado (guardar só o hash).
- A IA nunca decide oferta nem atribuição; nunca escreve mensagem que vai direto ao jogador sem um humano aprovar.
- Desligado por padrão; ligar exige aceite do dono (texto sobre envio de conteúdo anonimizado ao provedor escolhido).

**Dados.** Conversas (Fase 2), `player_stats`, linha do tempo.
**Métricas de sucesso.** % de conversas em língua estrangeira lidas pelo dono/gerente; custo mensal dentro do orçamento.
**Critérios de aceite.**
- Teste com servidor falso de IA interceptando o payload: **nenhum** celular, e-mail, documento ou nome real aparece (conjunto de mensagens de teste com esses dados em várias línguas).
- Ao atingir o orçamento, as funções param com aviso, sem erro para o usuário.
- Tradução exibe original + tradução, marcada como automática.

---

## 12. Qualidade das conversas (质检)

**Objetivo.** Dar ao gerente de qualidade (cargo comum nessas casas) uma forma de avaliar atendimento e barrar frases proibidas.
**Telas.**
- **Amostragem**: X% das conversas por atendente por semana (padrão 5%, mínimo 10 conversas), sorteadas; fila do avaliador.
- **Ficha de avaliação** configurável: critérios com nota (saudação, clareza, tempo de resposta, solução, conformidade) e comentário; nota final 0–100.
- **Frases proibidas**: lista por idioma (ex.: promessa de ganho, "recupere suas perdas", pressão para depositar agora, oferta a quem pediu para parar) — alerta em tempo real ao gerente quando um atendente envia; bloqueio de envio opcional; roteiros que contêm frase proibida não podem ser salvos.
- **Painel**: nota média por atendente/equipe, evolução, alertas.
- Opcional: pré-avaliação por IA (seção 11, anonimizada), sempre revisada por humano.
**Dados.** Conversas e mensagens (Fase 2), tempos de resposta.
**Aceite.** Mensagem com frase proibida gera alerta em < 10 s; amostragem respeita a % configurada; avaliações ficam no histórico do atendente.

---

## 13. Pedidos de mudança no contrato e no shared

1. **Evento `saque_cancelado`** (opcional): `transaction_id`, `amount`, `currency`, `reason` (`jogador`, `casa`, `outro`). Usado no risco de dano e no SLA de saque.
2. `deposito_falhou.reason` já cobre `recusado`; documentar que o monitor de pagamentos depende de `gateway` e `method` preenchidos.
3. Nota de contato do tipo "ligação" (para atribuição) — campo `kind` em notas.
4. Tipos novos em `@crm/shared`: `DailyQueueItem`, `RiskExplanation` (score, camada, motivos), `PredictedValue`, `HarmRiskLevel`, `PersonLink`, `BonusHealth`, `PaymentHealth`, `CohortRow`, `Team`, `Attribution`, `TeamCommissionPeriod`, `AiSettings`, `QaReview`.
5. Permissões novas: `queue.read`, `teams.manage`, `attribution.approve`, `teamcommission.approve`, `ai.manage`, `qa.review`, `rg.release` (liberar risco de dano).
6. Mensagens WS: `queue.item.added`, `alert.payment`, `alert.whale`, `alert.harm`.

## Ordem sugerida de construção dentro da fase
1) Risco de dano (2.6) e supressões — antes de qualquer oferta nova · 2) Fila do dia · 3) Equipe & 提成 · 4) Monitor de pagamentos + SLA de saque · 5) Saúde do bônus · 6) Concentração + identidade entre casas · 7) Camadas 2–3 do motor + baleia precoce · 8) Cohort · 9) 日报 · 10) IA (tradução/resumo) · 11) 质检.
