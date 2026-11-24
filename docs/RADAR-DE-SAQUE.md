# Radar de saque — liquidez dos canais de pagamento

O Radar de saque mostra, por canal de pagamento (PIX, e-wallet, USDT…), **quando o saldo deve chegar ao piso** e **quanto recarregar** para aguentar o pior caso até a próxima janela. Fica no menu **Radar de saque**.

> **Regra de ouro:** o radar só **avisa e sugere**. Ele nunca segura, atrasa nem reordena saques. Quem paga continua sendo a plataforma da casa.

## 1. Canais
Cada canal tem: nome, **métodos/gateways** que casam com os eventos de saque (`method`/`gateway`, em minúsculas, ex.: `pix`, `gcash`), país, moeda, saldo, **piso de alerta**, limite por saque, limite por dia e ativo/inativo. O saque pertence ao primeiro canal (por data de cadastro) cujo método casa. Botão **Criar canais padrão** cria PIX, E-wallet e USDT para você ajustar. Limites por saque/dia são só informativos.

## 2. Saldo (três jeitos)
1. **Informado:** botão *Informar saldo* (vira o ponto de partida).
2. **Evento `saldo_canal`** (opcional, ver Contrato de eventos): a plataforma envia o saldo e o painel atualiza sozinho.
3. **Estimado:** último saldo informado **+ recargas registradas − saques pagos** pelo canal depois dele. Registre cada recarga em *Registrar recarga*.

## 3. Previsão (24 h e 7 dias)
- **Pendentes:** saques já pedidos saem do canal nas próximas horas (tempo mediano de pagamento do canal).
- **Pedidos novos:** média móvel (4 a 8 semanas, padrão 6) por **hora do dia × dia da semana**, com **banda alta p90** (pior caso). Horas sem saque contam zero.
- **Ganhos grandes recentes:** jogadores com ganho líquido alto nos últimos 2 dias (e sem saque pendente) somam uma parte esperada (fator ajustável) e o total no pior caso. Fator 0 desliga.
- **Histórico mínimo:** com menos de **14 dias** o canal mostra *dados insuficientes* e não gera previsão nem alerta.
- **Cenários de estresse** (só na tela): +X% de saques (promoção/jackpot) e canal(is) fora do ar, cuja saída é redistribuída para os outros da mesma casa e moeda.

O gráfico de 7 dias mostra o saldo esperado, a faixa até o pior caso (p90) e o piso.

## 4. Alertas
Quando o **saldo projetado cruza o piso dentro de N horas** (padrão 12, ajustável) o dono recebe um alerta no painel (aba *Alertas* do Dinheiro e faixa no radar), com a **recarga sugerida** (piso + saída p90 até a próxima janela − saldo, arredondada para cima) e o **roteamento sugerido** para canais com folga. Um alerta por canal e janela de N horas. Hoje o aviso é só no painel.

## 5. Indicadores
Tempo mediano de pagamento, taxa de sucesso na 1ª tentativa (pagos ÷ pagos + recusados, por transação), fila pendente e o **efeito no redepósito**: jogadores pagos no prazo (SLA de saque da casa) vs atrasados que depositaram de novo em 7 dias. É uma comparação **descritiva, não causal**.

## 6. Ajustes (tudo do dono)
Janela do alerta, janela de recarga, semanas da média, histórico mínimo (≥ 14), valor de ganho grande, fator do ganho grande, cenário padrão de promoção e liga/desliga do aviso. Permissões: ver = quem vê o painel; cadastrar canais, informar saldo, registrar recarga e ajustar = `settings.manage` (dono, admin, gestor).

## 7. Demo
`crm-sim --radar --seed-days 45 ...` gera saques por canal com padrão semanal e eventos `saldo_canal`; a **e-wallet zera no sábado à noite** (e os pagamentos passam a demorar horas).
