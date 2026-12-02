# Revisão de código T35–T44

Auditoria dos diffs integrados nas PRs #31–#43, com foco em isolamento por tenant/casa, permissões, dados sensíveis, erros, concorrência, jogo responsável, integridade de números, traduções e responsividade.

## Achados corrigidos

### Alta — T35 / PR #38: eventos de gamificação falsificados

`apps/api/src/missions/gamification.service.ts` aceitava valores e eventos econômicos fornecidos pelo SDK público sem vinculá-los a eventos processados pela ingestão assinada da casa. Isso permitia avançar missões e pontuações com IDs fabricados e valores arbitrários. Agora os eventos de login, depósito, aposta, giro, vitória e multiplicador são conferidos em `events_raw`, no escopo de tenant, casa e jogador, e seus valores são derivados do payload processado. `secure_account` exige a claim assinada; `read_rg` continua sendo evento de interação sem recompensa econômica. O tempo de participação ignora `seconds` do cliente e usa intervalo limitado calculado no servidor. A linha de recibo só é gravada após os limites de participação passarem, e o bloqueio das mecânicas serializa a reserva do orçamento entre jogadores.

Testes: evento econômico inventado, valor adulterado, idempotência, `seconds: 0` adulterado, limite de participação e concorrência do orçamento total.

### Alta — T41 / PR #39: oferta durante bloqueio de jogo responsável

`apps/api/src/common/player-responsible-gaming.ts` centraliza os bloqueios por autoexclusão permanente ou temporária, nível/hold de RG, pontuação de risco, pausa responsável e limite de depósito. Propostas VIP, aprovação, enqueue e despacho revalidam o estado atual do jogador; os caminhos críticos travam a linha do jogador com `FOR UPDATE`. As supressões do outbound também aplicam o bloqueio no despacho assíncrono.

Testes: proposta e despacho de ofertas com autoexclusão temporária e pausa responsável; aprovação passa pelo gate central com lock.

### Alta — T42 / PR #40: recomendação ou aprovação após mudança de estado

Recomendações e aprovação de próxima melhor ação usam o gate RG central. A aprovação relê e trava o jogador antes de aceitar, cobrindo autoexclusão temporária, pausa responsável, risco elevado e limite de depósito.

Testes: recomendações e decisões de aprovação para autoexclusão temporária, pausa responsável e risco elevado.

### Alta — T43 / PR #41: inbox exposta durante bloqueio

O enqueue do canal inbox, a listagem pública e a marcação de leitura agora verificam o mesmo estado atual de jogo responsável. A leitura/listagem bloqueia a linha do jogador durante a checagem para evitar uma mudança de estado concorrente.

Testes: mensagens existentes ficam ocultas e não podem ser marcadas como lidas; novas mensagens são suprimidas para autoexclusão temporária, pausa responsável e risco elevado.

## Revisão das demais PRs

- #31 / T34: sem falha adicional confirmada nesta revisão.
- #32 / T33: sem falha de isolamento ou resolução confirmada nos diffs auditados.
- #33 / T36: sem falha adicional confirmada.
- #34 / T38: sem falha adicional de cálculo ou escopo confirmada.
- #35 / T37: sem exposição de segredos nos relatórios do doctor.
- #36 / T40: sem bypass de assinatura, replay ou SSRF confirmado.
- #37 / T39: sem falha adicional de licença confirmada.
- #42: documentação/Estado; sem código adicional a corrigir.
- #43 / T44: sem vazamento entre casas confirmado; os assets e links conferem casa, canal e expiração.

## Revisão complementar do painel

O painel de gamificação agora usa a moeda-base e o idioma selecionado para moeda e datas. A saúde dos agentes também formata datas pelo idioma selecionado. O relatório de preferências não permite salvar antes do carregamento inicial da configuração, evitando substituir valores salvos pelos padrões. O botão móvel de retorno da inbox ganhou rótulo acessível traduzido nos quatro idiomas.

Verificações locais: typecheck da API, typecheck do painel, verificação de i18n e `git diff --check`. A suíte completa local com Postgres executou 537 testes: 534 passaram, com duas falhas que foram corrigidas — mensagens informativas durante risco responsável e o teste de autoexclusão VIP usando o relógio simulado. Os casos corrigidos passaram em execução dirigida com Postgres. O workflow CI também foi ajustado para definir `QUEUE_INLINE=1` e `RUN_WORKERS=0` antes do Node; isso evita que a fila de testes tente conectar ao Redis no runner.

O primeiro CI da revisão foi cancelado no timeout durante a suíte da API: a configuração `QUEUE_INLINE=1` era definida apenas pelo helper, tarde demais para os módulos que leem a configuração no import. O segundo CI encontrou as duas falhas de compatibilidade descritas acima. Após as correções, o CI #320 passou com a suíte completa, verificação de variáveis, i18n e build do painel.
