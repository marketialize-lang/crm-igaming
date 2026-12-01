# Financeiro

> **Gestão gerencial; não substitui contabilidade oficial.** Tudo é configurável pelo dono em **Financeiro > Configurações**. Permissões: `finance.read` (ver) e `finance.manage` (alterar, baixar, fechar período); só dono/admin.

## O que existe
- **Plano de contas** editável (receita, custo, despesa), já com o padrão de iGaming: GGR, royalties, taxas de pagamento, impostos sobre jogo, bônus, marketing/mídia, influenciadores, folha, comissões, servidores/software, aluguel, mensagens, outros. Nomes em pt/en/zh. **Centros de custo** (casa, país, setor), **contas financeiras** (banco, carteira, canal de pagamento, cripto, caixa) e **fornecedores/clientes**.
- **Multimoeda**: cada lançamento guarda moeda, câmbio da data e valor na moeda base do tenant (câmbio cadastrado em Câmbio; sem câmbio a moeda é recusada).
- **A pagar / A receber**: vencimento, parcelas (a soma é exata; a sobra vai na última), recorrência (semanal, mensal, anual; gerada até o horizonte e sem duplicar), anexo por link, baixa parcial ou total, estorno de baixa. Status: aberto, parcial, atrasado, pago/recebido, cancelado. Alertas de vencimento (dias configuráveis).
- **Lançamentos automáticos** (idempotentes por chave de origem, rastreáveis em `source_ref`, cada fonte liga/desliga): resultado diário do Lucro real (GGR, royalty, taxas, imposto, bônus; só competência), folha fechada (`payroll_closed` / `payroll_reopened` de `hr_events`), extratos de influenciadores aprovados (a pagar) e pagos (baixa), 提成 (desligado por padrão: quem tem funcionário vinculado já recebe pela folha) e custos de mensagens (WhatsApp BM e SMS). O job roda com o agendador; **Sincronizar agora** força.
- **Fluxo de caixa** realizado (baixas) e previsto (em aberto, atrasados no dia de hoje), por dia/semana/mês, com saldo por conta e, se ligado, a previsão de saques do radar. **Conciliação**: importe o extrato CSV (data, descrição, valor ou débito/crédito); sugestões por valor exato + data + descrição; conciliar uma conta em aberto cria a baixa na data do extrato.
- **DRE** mensal consolidada, por casa ou por país (receita de jogo → lucro líquido), comparação mês a mês e **orçado x realizado** por categoria.
- **Período fechado**: não aceita novo lançamento, mudança de valor/categoria/data nem cancelamento (API e gatilho no banco; fontes automáticas pulam). Reabrir exige motivo e fica na auditoria (`fin_period_events` + `audit_log`).
- Exportação CSV de lançamentos, a pagar, a receber, fluxo de caixa, DRE e orçamento.

## Cascata de lucro líquido
Em **Lucro real**, a cascata consolida GGR → bônus → NGR → imposto → taxas de pagamento → royalties → comissões de afiliados/influenciadores → chargebacks → mensagens → IA → folha → lucro líquido. A função `netProfitWaterfall()` é a fonte única da ordem e da matemática dos degraus; o ledger existente continua sendo a fonte dos valores de jogo e custos já calculados.

Cada barra abre a consulta usada e as linhas de origem, com o escopo de casa e país aplicado. Chargebacks vêm de `transactions`; mensagens e folha usam lançamentos de competência do Financeiro; IA usa `ai_usage`. Mensagens e folha sem lançamento cadastrado não são estimadas. O custo de IA é convertido da moeda USD para a moeda base pela cotação registrada.

A comparação usa o período imediatamente anterior, e os alertas aparecem quando o custo por unidade de GGR sobe pelo menos 20% frente ao período anterior. A meta exibida vem do orçamento mensal consolidado, quando há orçamento no mês corrente.

O usuário pode receber relatórios diários, semanais e mensais em Telegram, WhatsApp já vinculado ou e-mail da própria conta. Os relatórios trazem os degraus, maiores resultados diários, atividade observada em `ai_usage` e `journey_runs` e lucro incremental medido em `automation_proof`. `verify-numbers` confere os números antes do envio. A cascata pode ser exportada em CSV ou impressa/salva como PDF pelo navegador.

## API (`/api/v1/finance`)
`config`, `lists`, `categories`, `cost-centers`, `accounts`, `parties`, `entries` (+`/:id/settle`, `/:id/cancel`, `/:id/settlements`), `settlements/:id` (DELETE), `recurrences`, `periods` (+`/:p/close`, `/:p/reopen`), `budgets`, `summary`, `alerts`, `balances`, `cashflow`, `dre`, `budget-vs-actual`, `export?type=entries|payables|receivables|dre|cashflow|budget`, `sync`, `recon/{import,lines,auto}`.
