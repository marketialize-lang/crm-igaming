# A3 — Rodada 2: dores ocultas em fontes chinesas/asiáticas, operação de equipe e ideias de venda

> 18/11/2026 · Autor: A3 (Produto, UX e Idiomas) · Pesquisa só com WebSearch/WebFetch.

## 0. Limitações (ler primeiro)

- **Fontes chinesas de operador são raras e difíceis de acessar.** Zhihu (知乎), Qianxin (奇安信) e PASA365 bloqueiam leitura automática (robots). A busca devolve pouco conteúdo chinês de operação de apostas: o setor é ilegal na China continental e plataformas como BOSS直聘 removem esse conteúdo ativamente.
- **A melhor evidência primária encontrada são anúncios de vaga em canais públicos do Telegram** (博牛招聘). Eles mostram os cargos reais, como as equipes são pagas e como se organizam. São anúncios não verificados e servem como **sinal**, não como prova.
- **Alerta de ecossistema:** os mesmos canais misturam vagas de operadores com anúncios ligados a complexos de golpes ("园区", "杀猪盘", "精聊") no Sudeste Asiático. Isso influencia a recomendação de termos de licença (seção 3.9).

## 1. O que as fontes chinesas e asiáticas revelaram

### 1.1 Como as equipes são organizadas (vagas reais)

Canal público de vagas do setor no Sudeste Asiático, com vagas em Filipinas (Makati, Pasay), Malásia, Camboja, Vietnã e Dubai ([t.me/s/BNZPGF](https://t.me/s/BNZPGF?before=21566), [t.me/s/BNZPGF](https://t.me/s/BNZPGF?before=17871)):

| Cargo (中文) | Função | Como é pago |
|---|---|---|
| 转化专员 | Conversão: transforma cadastrado em depositante | Salário + "10 pontos" de comissão |
| 维护专员 / 电维专员 | Manutenção e retenção da base que já deposita, por telefone ou mensagem | 12K–30K, comissão |
| 电销专员 / 电销主管 | Vendas ativas por telefone ou mensagem | 15K–20K + 提成 (comissão) |
| 客服专员 (印度客服, 韩国客服, vietnamita) | Atendimento por idioma e mercado | Salário + 绩效 (bônus de desempenho) |
| 质检专员 | Controle de qualidade das conversas | — |
| 代理专员 / 代理客服 / 招商专员 / 渠道专员 | Gestão de agentes, influenciadores e canais | Salário + comissão |
| 推广专员 / 投流主管 | Promoção e compra de tráfego pago | "提成10–55%" |
| 风控专员 / 体育风控 | Risco | — |
| 财务出入款运营 / 存款·取款专员 / 审批监控 / 派彩·上分专员 | Financeiro: depósitos, saques, aprovação, crédito de saldo | — |
| 数据专员 | Dados e relatórios | KPI |

**Leitura para o produto:**
1. As equipes já estão **divididas em conversão (转化) e manutenção (维护)**. Isso bate exatamente com o nosso Kanban: a coluna "Novo" é trabalho do 转化, e as demais colunas são do 维护.
2. **Quase todos são pagos por comissão sobre resultado (提成).** Logo, saber "quem trouxe esse depósito" é uma questão de dinheiro e de briga interna (ver dor 2.1).
3. **As equipes são multilíngues e espalhadas por países** (客服 indiano, coreano, vietnamita), e os donos falam chinês.
4. **Existe um cargo só para 质检**, a revisão de qualidade das conversas.

### 1.2 Rotatividade alta e contratação constante

Um blog de um RH do setor com anos de experiência descreve as empresas pequenas (快盘) como presas no ciclo "contrata → sai → falta gente → contrata de novo", com meta mensal de contratações e promessas de bônus (绩效) "a critério do chefe" ([xxmaximizexx.blogspot.com](https://xxmaximizexx.blogspot.com/2019/05/blog-post_5.html)). Também cita 推广 com jornada de 9h que vira 12h quando a meta não é batida.

**Para o produto:** um atendente novo precisa render no 1º dia. E quando um atendente sai, a carteira dele tem que ser transferida sem perder histórico e sem ele levar a base.

### 1.3 Dores declaradas por operadores asiáticos (sportsbook)

Segundo a AGB, que cita a GR8 Tech (texto de fornecedor, portanto promocional) ([agbrief.com](https://agbrief.com/news/sea/16/05/2025/6-sportsbook-pain-points-asian-operators-want-solved/)):
- **Promoções lentas:** há operador que espera dias para lançar uma simples aposta grátis.
- **Risco reativo:** o problema só aparece depois do prejuízo.
- **Diferenciação lenta:** cada mudança vira ticket e espera.
- **Medo de integração demorada.**

**Para o produto:** dá para reforçar na venda: "promoção no ar em 5 minutos" (catálogo de bônus + modelo + régua) e "conecta em 1 dia".

### 1.4 Aquisição por "persona" e roteiros (contexto)

Reportagem do Beijing Daily ([news.bjd.com.cn](https://news.bjd.com.cn/2026/06/24/11825330.shtml)) mostra vagas de "推流员" em que a pessoa assume uma persona (人设) e segue roteiros para levar torcedores a apostar. A BOSS直聘 baniu mais de 300 contas.

**Para o produto:** confirma que **roteiros de conversa** são uma ferramenta central dessas equipes. O nosso CRM deve oferecer **roteiros e respostas rápidas para atendimento legítimo**, com regras de conteúdo (sem promessa de ganho, sem pressão). Nunca personas falsas.

### 1.5 Conciliação de pagamentos

Cada provedor de pagamento liquida num prazo e formato próprios e desconta taxas diferentes. Estornos reabrem transações semanas depois, e o fechamento do mês vira horas de planilha ([finera.com](https://www.finera.com/blog/automated-payment-reconciliation-across-multiple-providers-why-the-numbers-never-tie-out)). Há fornecedores especializados em conciliação para iGaming ([simetrik.com](https://simetrik.com/?p=13244), [igamingbusiness.com](https://igamingbusiness.com/company-news/reiterate-launches-game-changing-ai-agent-for-igaming-payment-reconciliation/)).

**Para o produto:** a conciliação completa é trabalho do financeiro e não é o foco. Mas o CRM pode mostrar a **diferença entre o depósito confirmado e o depósito "liquidado" por gateway**, importando o extrato do provedor em CSV. Isso fica para uma fase futura.

### 1.6 Métricas de retenção "erradas"

A Altenar argumenta que frequência, depósito e volume medem **atividade, não fidelidade**. Também aponta que a queda após uma intervenção de jogo responsável pode ser o resultado desejado, e que deve-se medir **uso sem dependência de promoção** ([altenar.com](https://altenar.com/po/blog/next-phase-sportsbook-retention-are-operators-measuring-right-metrics/)).

**Para o produto:** reforça o painel "Saúde do bônus" (índice de dependência) e a regra de **não pagar comissão de equipe sobre jogadores com trava de risco**.

### 1.7 Termos em uso (confirmados nas fontes)

运营, 电销, 电维, 维护, 转化, 风控, 推广, 投流, 代理, 招商, 渠道, 提成, 绩效, 质检, 出入款, 存款/取款, 派彩, 上分, 返水, 返佣, 盘口, 首充 (em página de promoção), 活动 (promoção), VIP系统, 责任博彩, 导流链接 ([5333js.com](https://5333js.com/%E8%BF%94%E6%B0%B4%E5%88%A9%E7%94%A8%E5%91%A8%E8%AE%A1%E5%88%92-4/)).

## 2. Dores NOVAS (não cobertas pelos relatórios anteriores)

| # | Dor oculta | Evidência | Funcionalidade proposta | Prioridade |
|---|---|---|---|---|
| 2.1 | **Briga sobre quem gerou o depósito (提成).** Atendentes ganham comissão por depósito; sem regra clara, há disputa, atendente "roubando" jogador de outro (抢单) e cobrando por depósito orgânico. O dono decide no achismo. | Vagas com 提成 10–55% e cargos 转化/维护/电销 | **Atribuição de depósito ao atendente**: contato registrado no CRM (mensagem, ligação, nota) + janela configurável (ex.: 48h) + dono do jogador; painel de 提成 por atendente com regras editáveis, teto, exclusão de depósito orgânico e de jogadores com trava de risco | **Alta** (Fase 4, base do modelo de dados já na Fase 2) |
| 2.2 | **Divisão 转化 × 维护 feita na mão.** Quem cuida de quem muda quando o jogador deposita. | Estrutura de cargos | **Filas por equipe**: "Novo" vai para a equipe de conversão e, no 1º depósito, o jogador é **passado automaticamente** para a equipe de manutenção; roleta por idioma e mercado do jogador | **Alta** (Fase 2, junto com a roleta) |
| 2.3 | **Equipe multilíngue, dono só em chinês.** O dono não consegue ler as conversas em português, hindi ou vietnamita. | Vagas 印度客服, 韩国客服, vietnamita | **Tradução embutida** de conversas e notas para o idioma de quem lê (IA com a chave do próprio cliente); roteamento por idioma do jogador | **Alta** (Fase 4; diferencial forte de demo) |
| 2.4 | **Qualidade das conversas sem controle (质检).** Promessas indevidas, demora, grosseria. | Cargo 质检专员 | **Módulo de qualidade**: amostragem de conversas, nota por critério, alerta de frases proibidas ("ganho garantido", pressão), tempo de resposta por atendente | Média (Fase 5) |
| 2.5 | **Rotatividade alta.** Atendente novo demora a render; quem sai pode levar a base. | Blog de RH do setor | **Roteiros e respostas rápidas por idioma** (com regras de conteúdo), **modo treinamento** (atendente novo vê roteiro sugerido por temperatura) e **"Transferir carteira"** em 1 clique (reatribui jogadores, revoga acesso, mantém histórico) | **Alta** (transferir: Fase 2; roteiros: Fase 2; modo treinamento: Fase 5) |
| 2.6 | **Cultura do 日报 (relatório diário) feito à mão** por atendente e líder | Cargos 数据专员 e líderes com KPI | **日报 automático** por atendente, equipe e casa (contatos, conversões, depósitos atribuídos, 提成 estimado), enviado ao dono no idioma dele | **Alta** (Fase 4; amplia o relatório diário já planejado) |
| 2.7 | **Promoção lenta para lançar** | AGB / GR8 Tech | Reforço de venda + **"promoção em 5 min"** (catálogo de bônus → modelo → régua → disparo) | Já coberto; vira argumento |
| 2.8 | **Depósito confirmado × liquidado não bate** | Finera, Simetrik | **Importar extrato do provedor (CSV)** e mostrar diferença por gateway e dia; taxa do gateway para receita líquida | Baixa (pós-v1) |
| 2.9 | **Comissão de equipe estimulando exploração de jogador vulnerável** | Altenar (métricas certas); requisitos de jogo responsável | Regra fixa: **jogador com trava de risco ou autoexclusão não gera 提成**; relatório de "depósitos com sinal de risco" por atendente | **Alta** (junto com 2.1) |

## 3. Ideias para as Fases 4–6 e para a venda

### 3.1 O que faria um dono chinês pagar mais

1. **Licença por número de casas (多站点)** — o dono abre casas toda semana:
   - **Básica:** 1 casa.
   - **Grupo:** até 5 casas.
   - **Ilimitada:** sem limite.

   Fica dentro do modelo "paga uma vez"; a chave de licença offline já está prevista no plano.
2. **Módulos premium vendidos à parte** (licença vitalícia por módulo):
   - **Equipe & 提成:** atribuição de depósito, comissão, filas 转化/维护, transferir carteira, 日报.
   - **Influenciadores avançado:** NGR, prejuízo acumulado, carência, selo de qualidade, extrato.
   - **Tradução embutida:** conversas e notas em qualquer idioma (com a chave de IA do cliente).
   - **Qualidade (质检).**
3. **Serviço de implantação "conectado em 24h"**: nosso técnico ajuda o dev da casa a conectar, importa o histórico do back-office antigo por CSV e configura régua e temperaturas. Receita alta e recorrente por casa nova.
4. **Pacote de atualizações anual** (opcional, sem quebrar o "não depende de mim").
5. **Suporte em chinês** por grupo de Telegram/WeChat com prazo de resposta definido; treinamento da equipe em vídeo nos 3 idiomas.
6. **Banco de horas de customização.**

### 3.2 Fase 4 (camada de dinheiro): o que acrescentar

- Atribuição de depósito ao atendente + painel de 提成 (2.1 e 2.9)
- 日报 automático por atendente e equipe (2.6)
- Tradução embutida (2.3)

### 3.3 Fase 5 (proteção e operação): o que acrescentar

- Qualidade das conversas (2.4)
- Modo treinamento (2.5)

### 3.4 Fase 2 (WhatsApp + régua): o que antecipar

- Filas por equipe com passagem automática no 1º depósito (2.2)
- Transferir carteira (2.5)
- Biblioteca de roteiros por idioma (2.5)

O modelo de dados da Fase 2 já deve registrar **contato → jogador → atendente → horário**, que é a base do 提成.

### 3.5 Roteiro de demo: acrescentar 30 segundos

Mostrar o painel de equipe com 提成 por atendente e uma conversa em hindi traduzida na hora para o chinês.

### 3.6 Fora do escopo (decisão de risco)

**Troca de domínio / "endereço novo".** Não recomendo nenhum recurso de rotação de domínio ou espelho, pelo corte do A1. Para rebranding legítimo, basta que o link rastreável e a URL de webhook sejam configuráveis por casa, editados manualmente pelo admin e registrados na auditoria.

### 3.7 Due diligence do comprador e termos de licença

O ecossistema de recrutamento do setor está misturado com complexos de golpe. Recomendo:
- **Contrato de licença que proíba uso para fraude**, golpes e contato com quem não é jogador cadastrado.
- **Conferência mínima de quem compra** (KYB: identificar a empresa e as casas).
- Um CRM que dispara WhatsApp em massa é exatamente o que um golpista quer.
- Isso protege o usuário juridicamente e reputacionalmente. **Encaminhar ao A1.**

## 4. Correções do glossário (`docs/GLOSSARIO.md`)

Mudanças propostas com base nos termos encontrados em uso (vagas e páginas do setor). **Ainda precisa de validação com os amigos chineses do usuário.**

| # | Termo | Atual | Proposto | Motivo |
|---|---|---|---|---|
| 8 | Depósito | 充值（存款） | **充值** nas métricas (首充, 复充); **存款** nas telas financeiras | Vagas usam 存款/取款 e 出入款 para o financeiro; métricas usam 充 |
| 11 | Saque | 提款（出款） | **出款** na visão do operador (出款审核, 出款时效); **提款** em textos para o jogador | Vagas usam 出入款/取款; 出款 é o jargão interno |
| 23 | Campanha / disparo | 营销活动（群发） | **活动** (campanha/promoção) e **群发** (disparo em massa) | 活动 / 活动策划 é o termo do setor |
| 29 | Influenciador | 主播（KOL） | **KOL / 主播**; o grupo de origem é **渠道** | 主播 = streamer; o operador organiza a origem por 渠道 |
| 33 | Comissão | 佣金 | **佣金** = comissão de influenciador/agente; **novo termo: 提成** = comissão da equipe interna | São duas coisas diferentes no dia a dia |
| 39 | Bônus | 彩金（红利） | **彩金 / 优惠**; 红包 para bônus pequeno em promoções | 优惠活动 e 红包 aparecem em promoções |
| 40 | Rollover | 流水（打码量） | Manter, marcado como **"não verificado nesta rodada"** | Não apareceu nas fontes acessadas |
| 47 | Atendente | 客服 | **客服** (atendimento); acrescentar os papéis abaixo | Os cargos reais são mais específicos |

**Termos novos sugeridos:**

| Português | English | 中文 |
|---|---|---|
| Equipe de conversão | Conversion team | 转化 (转化专员) |
| Equipe de retenção / manutenção | Retention team | 维护 (维护专员) |
| Contato ativo (telefone/mensagem) | Outbound outreach | 电销 / 电维 |
| Comissão da equipe | Staff commission | 提成 |
| Bônus de desempenho | Performance bonus | 绩效 |
| Controle de qualidade | Quality assurance | 质检 |
| Relatório diário | Daily report | 日报 |
| Canal / origem | Channel / source | 渠道 |
| Tráfego pago | Paid traffic | 投流 |
| Promoção / campanha | Promotion | 活动 |
| Financeiro (depósitos e saques) | Payments ops | 出入款 |
| Aprovação de saque | Withdrawal review | 出款审核 |
| Prazo de saque | Withdrawal time | 出款时效 |
| Jogo responsável | Responsible gambling | 责任博彩 |
| Transferir carteira | Reassign portfolio | 转移客户 |

## 5. Fontes

- Canal de vagas 博牛招聘 (Telegram, público): https://t.me/s/BNZPGF?before=21566 · https://t.me/s/BNZPGF?before=17871
- Blog de RH do setor: https://xxmaximizexx.blogspot.com/2019/05/blog-post_5.html
- Beijing Daily (推流员 / 人设): https://news.bjd.com.cn/2026/06/24/11825330.shtml
- AGB / GR8 Tech, dores de operadores asiáticos: https://agbrief.com/news/sea/16/05/2025/6-sportsbook-pain-points-asian-operators-want-solved/
- Conciliação de pagamentos: https://www.finera.com/blog/automated-payment-reconciliation-across-multiple-providers-why-the-numbers-never-tie-out · https://simetrik.com/?p=13244 · https://igamingbusiness.com/company-news/reiterate-launches-game-changing-ai-agent-for-igaming-payment-reconciliation/
- Altenar, métricas de retenção: https://altenar.com/po/blog/next-phase-sportsbook-retention-are-operators-measuring-right-metrics/
- Página com termos do setor: https://5333js.com/%E8%BF%94%E6%B0%B4%E5%88%A9%E7%94%A8%E5%91%A8%E8%AE%A1%E5%88%92-4/
- Vagas de VIP/CRM nas Filipinas: https://www.foundit.com.ph/job/vip-host-team-leader-digiplus-interactive-corp-taguig-55344666 · https://bossjob.ph/en-us/job/game-product-manager-pasay-454897 · https://jobs.workable.com/jobs/d3a25c90-be14-4c12-b14a-86804a8bbb89.md
- **Bloqueadas para leitura automática** (não usadas): zhuanlan.zhihu.com/p/262202941 · ti.qianxin.com (relatório sobre o setor de apostas no Sudeste Asiático) · pasa365.com
