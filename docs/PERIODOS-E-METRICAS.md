# Períodos, datas e escopo das métricas

O CAIYUAN apresenta datas no fuso selecionado. Confira o fuso ao comparar casas ou períodos; uma data local começa à meia-noite desse fuso e respeita mudanças de horário sazonal.

## Painel

Os filtros incluem hoje, ontem, últimos 7 dias, semana atual, mês atual, mês passado e intervalo personalizado. O agrupamento controla a série do gráfico (dia, semana ou mês), não altera o intervalo dos cartões. Depósitos, quantidade de depósitos, depositantes únicos, cadastros, primeiros depósitos, saques pagos, chargebacks, depósitos líquidos, pendências e tempo médio até o primeiro depósito são calculados dentro das datas selecionadas.

A taxa de segundo depósito usa a coorte cujo primeiro depósito ocorreu no período. Para a taxa principal, só entram jogadores cuja janela de observação já completou 48 horas até o fim efetivo do período; o numerador conta quem realizou o segundo depósito até esse corte. A taxa “em 48 h” conta, entre os mesmos elegíveis, quem voltou dentro de 48 horas do primeiro depósito. Jogadores com menos de 48 horas observáveis aparecem como aguardando.

Temperatura é o retrato atual de todos os jogadores no escopo da casa e não muda com o período selecionado. Receita em risco é uma estimativa baseada na situação atual. Funil é acumulado por casa. Feed ao vivo mostra eventos recentes. Esses blocos não são séries históricas do intervalo; a tela identifica esse escopo.

## Kanban, conversas e Fila do dia

- No Kanban, o filtro de datas limita **cadastros**. A lista mostra cadastro, primeiro depósito e último depósito no fuso selecionado; as colunas de temperatura continuam sendo situação atual.
- Em Conversas, o filtro opcional considera a data da última mensagem. A lista pode exibir até 200 conversas por consulta, portanto o número na tela é de itens exibidos, não necessariamente o total de conversas existentes.
- A Fila do dia é um retrato operacional de uma data. O seletor escolhe o dia da fila; cadastro, primeiro/último depósito e dias sem depósito são mostrados segundo o fuso da fila e o corte temporal daquela data. Ela não soma semanas ou meses; use Painel e Relatórios para análise de intervalos.

Dados indisponíveis aparecem como “—”; zero significa que a consulta não encontrou ocorrências. Métricas dependem da qualidade, cobertura e integridade dos eventos recebidos pela instalação.
