# Funcionários (RH)

> **Regras configuráveis; confirme com seu contador.** O sistema não embute lei trabalhista de nenhum país: tolerâncias, extras, adicional noturno, encargos e impostos são definidos pelo dono em **Funcionários > Configurações de RH**.

## O que existe
- **Cadastro**: nome, documento (cifrado), cargo, setor, casas, país, moeda, tipo de contrato (texto livre), admissão/desligamento, salário (mensal, diário ou por hora), fuso, escala, vínculo opcional a um usuário. Dados pessoais e salário: só `hr.manage` (dono/admin). Gestor (`hr.team`) vê ponto e escalas da equipe, sem salário nem documento. O funcionário vê só o próprio.
- **Ponto**: entrada, início/fim do lanche e saída. Horário do **servidor**, fuso do funcionário, IP e dispositivo. Pelo painel (aba Ponto) ou pela página `/punch#k=<chave>` com matrícula + PIN (5 erros bloqueiam 15 min). Ajustes só por gestor, com justificativa, em tabela própria: o registro original nunca é alterado nem apagado (a aplicação só tem INSERT/SELECT) e tudo vai para a auditoria.
- **Escalas**: dias e horários por dia da semana; fim igual ou antes do início = turno noturno que vira o dia (pertence ao dia da entrada).
- **Ocorrências**: falta, atestado, férias, folga, outro; remuneradas ou não.
- **Espelho mensal**: trabalhadas, previstas, extras, atrasos/saídas antecipadas, noturnas, faltas, banco de horas. CSV e HTML para imprimir/salvar como PDF.
- **Folha por competência** (`YYYY-MM`): proventos (salário, extras × multiplicador, adicional noturno, comissão 提成 importada de Equipe & 提成, bônus), descontos (faltas, atrasos, adiantamentos e os itens que você cadastrar em % da base, % dos proventos ou valor fixo, por país), líquido na moeda do funcionário e total na moeda base (câmbio do último dia da competência).

## Regras de apuração
- Sem escala não há falta, atraso nem extra. Atraso/saída antecipada até a tolerância não contam; acima dela contam inteiros. Extra = trabalhado − previsto, se passar da tolerância de extra.
- Intervalo mínimo opcional: o que faltar é descontado do trabalhado.
- Modo **banco de horas**: extras e atrasos vão ao saldo (inicial + movimentos) e não à folha.
- Mensalista: faltas descontam `salário ÷ divisor de dias`; hora = `salário ÷ horas/mês`. Diarista paga os dias trabalhados; horista, as horas trabalhadas. Mês parcial (admissão/desligamento) é proporcional.
- Turno aberto por mais de N horas fica **incompleto** (não conta; peça ajuste).

## Fechamento
Calcular → conferir → **Fechar**. Folha fechada é imutável (API e gatilho no banco). **Reabrir** exige motivo, estorna a despesa e é auditado; a revisão sobe.

## Integração com o financeiro: `payroll_closed`
Ao fechar, gravam-se `hr_payroll_expenses` (uma linha por funcionário) e um evento em `hr_events` (`consumed_at` nulo até o consumidor processar; `GET /api/v1/hr/events?pending=1`). Na reabertura: `voided_at` nas despesas e evento `payroll_reopened` (o consumidor estorna).

```json
{ "event": "payroll_closed", "tenantId": "…", "payrollId": "…", "period": "2026-10", "revision": 1,
  "baseCurrency": "USD", "totalBase": "489.61", "closedAt": "ISO-8601", "closedBy": "userId",
  "expenses": [ { "employeeId": "…", "brandId": "… | null", "category": "payroll", "currency": "BRL",
                  "gross": "3380.68", "net": "2448.06", "amountBase": "676.14" } ] }
```
`amountBase` = custo da folha (proventos) na moeda base; `totalBase` = soma dos líquidos. Encargos patronais não são lançados automaticamente.

## API (`/api/v1/hr`)
`config`, `pay-items`, `employees`, `employees/:id/{pin,punches,adjust}`, `schedules`, `occurrences`, `clock`, `punch`, `public/clock`, `mirror`, `mirror/export`, `payroll`, `payroll/{calculate,close,reopen,manual,export,payslip/:employeeId}`, `events`.
- Segurança (V1.5): a chave do ponto vai no fragmento do link (`#k=`), que não chega ao servidor, aos logs nem ao Referer. PIN novo: 6 a 8 dígitos. Matrícula inexistente, sem PIN, bloqueada ou PIN errado dão a mesma resposta. Gestor (`hr.team`) não ajusta o próprio ponto nem lança ocorrência no próprio vínculo, e ajuste retroativo vai até `adjustMaxBackDays` (padrão 45) dias. Ocorrências e escalas não mudam em competência com folha fechada. Administrador limitado a algumas casas só tem o nível de equipe (sem salário/folha).
