# Fase 2 — Avaliação independente de componentes (A2, QA)

> 19/11/2026 · ramo `wip/fase-1` · Avaliador: A2. Sem alterações em código de produto; nada commitado.
> Escopo: `packages/commission` (@crm/commission), `apps/whatsapp-gateway` + `plugins/whatsapp-qr`, `apps/meta-capi`.

## 0. Como reproduzir

| Script (novo, `scripts/qa/`) | O que faz | Resultado |
|---|---|---|
| `a2-fase2-commission.mjs` | 57 verificações fora do gabarito da spec, esperado calculado à mão (comentários no script) | 40 OK · **8 FALHA** · 9 OBS |
| `a2-fase2-whatsapp-e2e.mjs [redisUrl]` | sobe o `dist/main.js` **real** do gateway (provedor simulado, Redis db 7), injeta `wa-send`/`wa-control`/webhooks da Meta e lê `wa-events` | 89 OK · **9 FALHA** · 8 OBS |
| `a2-fase2-meta-capi.mjs` | vetores de hash da Meta, dedup, supressões, lote/retentativa com Graph falso (sem rede), modo teste | 60 OK · **3 FALHA** · 5 OBS |
| `a2-fase2-meta-capi-e2e.mjs [redisUrl]` | sobe o `dist/main.js` **real** do meta-capi (simulado, Redis db 7): fila, retentativa como job atrasado, `/internal/health` | 10 OK · 0 FALHA |

Saídas em `scripts/qa/out/a2-fase2-*.json`. Os scripts de e2e apagam **só** o db informado (recusam db 0) e matam **só** o PID que sobem. O db 7 ficou vazio no fim.

Testes dos autores: `@crm/commission` 44/44 (inclui `scripts/qa/aceite/casos.mjs`), gateway 30/30, plugin QR 6/6, meta-capi 22/22.

## 1. Vereditos

| Componente | Veredito | Alta | Média | Baixa |
|---|---|---|---|---|
| `@crm/commission` | **APROVADO COM RESSALVAS** — não fechar período real com acordo trocado no meio do mês até corrigir C-1 | 1 | 3 | 3 |
| `whatsapp-gateway` + `whatsapp-qr` | **REPROVADO para instalação com mais de um dono** (W-1); aprovado com ressalvas para instalação de um dono só | 1 | 4 | 6 |
| `meta-capi` | **APROVADO COM RESSALVAS** — corrigir M-1 e M-2 antes de ligar Pixel real em casas da Ásia/BR | 0 | 2 | 2 |

---

## 2. `@crm/commission`

**Funciona bem (conferido):** os 9 exemplos da spec e as variantes do A2; prejuízo acumulado em vários meses, com escalonado; estorno que chega depois do fechamento do mês seguinte (vai para o próximo mês aberto, com `periodoRef`); câmbio cruzado BRL→EUR via USD; erro explícito sem taxa do dia; override com um filho negativo e outro positivo; filho só com fixo não gera override; janela de 72 h nas bordas exatas (72h00m00s conta, 72h00m01s não), offset de fuso, janela fora de 24–168 limitada; autoexclusão no mesmo instante do depósito bloqueia, e quando a autoexclusão acaba o jogador volta a ser elegível.

### Decisões do autor

| Decisão | Parecer A2 |
|---|---|
| Janela de estorno contada **a partir do pagamento** | Aceita **com ressalva**: sem pagamento registrado a janela nunca fecha (C-2). |
| Mínimo garantido **não absorve** estornos | **Concordo.** Se absorvesse, o estorno nunca chegaria ao influenciador. Conferido em N9: março 500, abril 50 + complemento 450 − estorno 50 = **450**, maio 900 − 50 = **850**. |
| Base do override = CPA + RevShare + estornos, **sem fixo** | **Concordo** (fixo não é jogo real, §3.6). Ressalva: o piso em zero impede recuperar override já pago (C-5). |
| Acordo alterado no mês = **segmentos** | **Discordo de como foi feito** (C-1): cada segmento fecha a própria base, e o mês deixa de ser a unidade de cálculo de §3.3. |

### Defeitos

**C-1 · ALTA · Com troca de acordo no mês, o RevShare paga sobre lucro de parte do mês, mesmo quando o mês fecha no zero**
- Passos (N3a/N3b/N3e/N3f): acordo v1 RevShare 30% (com carry) desde 01/03; v2, igual, desde 15/03. GGR +10.000 em 10/03 e −10.000 em 20/03.
- Esperado (§3.3, base por **período**): NGR do mês 0 → comissão **0,00**, carry 0.
- Obtido: comissão **3.000,00** e carry **−10.000**. Se a v2 for sem prejuízo acumulado, o prejuízo some e ficam pagos 3.000 num mês de NGR 0. A taxa admin também sai por segmento: com +20.000/−15.000 e taxa de 10%, cobra **2.000** em vez de **500** (10% × GGR do mês, 5.000).
- O efeito depende da ordem: −10k e depois +10k dá 0 (N3d); +10k e depois −10k dá 3.000. Basta trocar uma vírgula no acordo no meio do mês para mudar o valor.
- Correção sugerida: calcular **uma base por mês** (NGR do mês + carry); taxa e imposto sobre o GGR do mês; o percentual de cada versão vale para a parte positiva da base na proporção do NGR positivo de cada segmento; carry pela regra da versão vigente no fim do mês. Adicionar N3a–N3f aos testes.

**C-2 · MÉDIA · Janela de estorno sem fim quando o CPA não foi marcado como pago; `pagoEm` não fica guardado no estado**
- Passos (N2f): CPA contado em 03/2026, nenhum `pagamentosCpa`; chargeback em 20/03/**2027**.
- Esperado: sem estorno (fora de qualquer janela de 60 dias).
- Obtido: **−50,00** em 03/2027 ("CPA cancelado após fechamento").
- N2g: `CarryState.cpaContados[]` nunca recebe `pagoEm`. Se a API passar o pagamento só no mês em que ele ocorreu, nos meses seguintes o CPA volta a contar como "não pago", e a janela nunca fecha.
- N2h: com pagamento atrasado (pago em 30/12), um chargeback 348 dias depois da qualificação ainda estorna.
- Correção: gravar `pagoEm` em `cpaContados` e contar a janela a partir de `min(pagoEm, fechamento do período em que foi contado)`. Também vale avaliar se o limite deveria contar da qualificação.

**C-3 · MÉDIA · 提成: empate de atendentes depende da ordem da lista**
- Passos (N6a/N6b): contatos válidos de A e B no **mesmo instante**, dentro da janela; mesmo depósito avaliado com a lista `[A,B]` e com `[B,A]`.
- Esperado: o mesmo atendente nos dois casos.
- Obtido: **B** e **A**. A ordem que vem do banco decide quem recebe; reprocessar pode trocar o dono do depósito. A regra de desempate precisa ser definida (ex.: contato registrado primeiro, ou o dono da carteira), com teste.

**C-4 · MÉDIA · 提成 "% do depósito líquido": saque atrasado de período fechado se perde**
- Passos (N7f): depósito atribuído de 1.000 em 20/03; saque de 800 em 25/03 que **chega** em 10/04, depois do fechamento de março (05/04). Regra: 10% do líquido.
- Esperado: o saque entra como ajuste em abril (como já acontece com os depósitos atrasados).
- Obtido: março sai com 100,00 (sem o saque), e abril não tem nenhuma linha. Os 80,00 pagos a mais nunca voltam. O mesmo `routePeriod` dos depósitos precisa valer para `withdrawals`.

**C-5 · BAIXA · Override do pai não é estornado quando o CPA do filho é estornado**
- N5f: março: filho CPA 50 → override do pai 5,00. Abril: filho só tem estorno −50 → `baseOverride = max(0, −50) = 0` → override 0. Os 5,00 ficam com o pai. Se for intencional, documentar; senão, gerar estorno de override proporcional.

**C-6 · BAIXA · CPA liberado depois do fechamento aparece como "teto"**
- N8: fraude aberta em março, descartada em 10/04, depois do fechamento de março. Abril recebe o CPA (certo), mas a linha diz `"CPA (ref. 2026-03, teto)"` sem teto no acordo, e `ajustesRef` fica vazio. O extrato e o PDF ficam enganosos. Causa: `diferido` em `statement.ts:232` é verdadeiro para qualquer CPA atrasado.

**C-7 · BAIXA · Override entre moedas exige taxa exatamente no último dia do mês**
- N4e: pai em USD, filho em BRL, taxa só em 05/03. `computeTreePeriod` lança `MissingFxRateError (2026-03-31)` e a árvore inteira deixa de calcular. Documentar que a API precisa gravar a taxa do último dia (inclusive fim de semana), ou usar a última taxa disponível até essa data.

**Observações (sem defeito):** N3i: o valor do CPA vem da versão vigente na **qualificação** e as regras vêm da versão vigente no **FTD**. É coerente, mas não está escrito na spec. N7g: o RevShare do influenciador não exclui NGR de autoexcluído (a spec não pede). `pct_liquido` aplica o piso zero no total do atendente, não por jogador (spec ambígua).

---

## 3. `apps/whatsapp-gateway` + `plugins/whatsapp-qr`

**Funciona bem (verificado no processo real):** verify token (200 só com o challenge; 403 com token errado); assinatura (sem cabeçalho, com outro segredo ou com corpo alterado → 401); replay idêntico → 200 sem segundo evento (`wa:seen:*`); corpo > 1 MiB → 413. Palavras de saída em pt/en/zh ("SAIR", "sair.", "Stop", "please stop", "退订", "取消订阅", "停止发送", "Não quero", "Cancelar"…). Frase longa ("não quero parar de jogar") **não** vira opt-out. "VOLTAR/start/订阅" só pedem opt-in e **não** reativam. O opt-out vale nas casas do mesmo dono e não vaza para outro dono; `contact.optin` libera; `optedOutAt` da API bloqueia mesmo com o cache limpo. Silêncio 22h–8h conferido em 15 fusos reais (incluindo +5:30, +5:45, +12:45 e +10:30); o adiamento cai às **08:00 locais**, com job atrasado criado; `drop` funciona. `brand.policy` com silêncio 0–0, `pauseMarketingOnRestriction=false`, limite 50 ou campo extra → job recusado, e a política fica intacta. Limite diário soma as casas do dono e não soma entre donos; `service` não conta no limite. Autoexclusão, menor e trava de risco bloqueiam as 3 categorias. `lastInboundAt` forjado no pedido é ignorado. Janela de 24h vs 25h correta. Mesmo `requestId` em outro job → 1 envio. `expiresAt`, pausa e retomada da casa funcionam. **Logs e chaves Redis sem celular nem texto.** Plugin: HMAC ±5 min, recusa sem aceite de risco.

### Defeitos

**W-1 · ALTA (segurança, várias empresas na mesma instalação) · O webhook da Meta aceita um corpo assinado com o segredo de outro dono e o aplica às contas deste dono**
- Onde: `http.ts:77-120`. `metaSecrets()` junta o `META_APP_SECRET` com o `appSecretEnc` de **todas** as contas de **todos** os donos. Basta **qualquer** um desses segredos validar a assinatura; depois o corpo é roteado pelo `phone_number_id`/WABA que ele mesmo declara.
- Passos (W9): o dono T2 cadastra uma conta Cloud com `appSecretEnc` do próprio app (segredo que ele conhece). Depois assina com esse segredo um corpo com o `phone_number_id` da conta do dono T1 e a mensagem "SAIR" de um jogador de T1. Em seguida, assina um `account_update ACCOUNT_RESTRICTION` para a WABA de T1.
- Esperado: 401 nos dois.
- Obtido: **200**. O jogador de T1 passa a ter opt-out (W9b: `blocked:opted_out`) e o marketing da casa de T1 fica **pausado** (W9c: `pausa=true`). Pelo mesmo caminho dá para injetar mensagens falsas na caixa de entrada dos atendentes de T1 (phishing), abrir janelas de 24h e forjar status.
- Correção: guardar qual segredo validou a assinatura e aceitar só os `entry` cujo `phone_number_id`/WABA pertençam a contas daquele segredo. O `META_APP_SECRET` global vale só para contas sem `appSecretEnc`. Teste de regressão: W9a–c.

**W-2 · MÉDIA · `service` com cara de campanha passa por cima do silêncio e do limite diário**
- Passos (W5g): o jogador escreve "Oi"; a casa manda 3 marketing (o 3º bloqueado por `daily_cap`); depois manda `category: "service"`, `campaignId`, `journeyRunId`, texto "Bonus 200% so hoje".
- Esperado: `blocked: invalid_request`. A correção G-2, item 2 do A1, pedia recusar `service` com `campaignId`/`journeyRunId`/template e exigir o atendente.
- Obtido: **accepted**. Esse item da G-2 não foi implementado.

**W-3 · MÉDIA · A janela de 24h vale por dono, não por número/casa**
- Passos (W5f): o jogador escreve só para a casa B1; a casa B2 (mesmo dono) manda `service` pelo próprio número.
- Esperado: `outside_service_window`. A janela da Meta é da conversa com **aquele** número.
- Obtido: **accepted**. Pela Cloud API a Meta recusaria (erro de reengajamento). Pelo plugin QR sairia uma mensagem não solicitada de um número com o qual o jogador nunca falou, sem silêncio e sem limite. Correção: chave `inbound` por `(tenant, brand/conta, pessoa)`.

**W-4 · MÉDIA · Fuso inválido derruba o job sem avisar a API e trava o `requestId` por 7 dias**
- Passos (W2f/W2g): `recipient.timezone = "Mars/Olympus"`.
- Esperado: `message.status blocked: invalid_request`.
- Obtido: nenhum evento. O job falha (`Invalid time zone specified`) e `wa:req:<id>` fica `pending` por 7 dias, então reenviar o mesmo `requestId` dá `duplicate`. Correção: validar no schema (`isValidTimeZone` já existe em `time.ts`) e/ou envolver `evaluate` em try/catch com `finishBlocked`.

**W-5 · MÉDIA · Número "sticky" **desligado** bloqueia a pessoa por 90 dias, mesmo com outro número conectado**
- Passos (W8): o jogador escreve para um número que a casa desligou (`enabled:false`); depois a casa manda marketing tendo outro número conectado.
- Obtido: `blocked: account_unavailable` (não retentável), com sticky de 90 dias (TTL 7.775.976 s). `account.remove`, ao contrário, libera o sticky.
- A regra do A1 (não trocar número **restringido/banido**) deve continuar. Para número desligado pelo dono, falta decidir: (a) tratar como removido quando o último estado não era `restricted/banned`, ou (b) bloquear também o `remove` de número restringido. Hoje desligar e remover se comportam ao contrário um do outro.

**W-6 · BAIXA · Palavras de saída: falsos positivos comuns em pt-BR e falso negativo em chinês**
- "td bem?" → opt-out (palavra "TD"); "som alto" → opt-out ("ALTO"). "td" = "tudo" é muito usado no Brasil, então haverá muitos opt-outs indevidos e muitas etiquetas "pediu para sair".
- "我想退订这个服务的所有消息谢谢" (15 caracteres) **não** é detectado: o limite de 10 caracteres vale para CJK.
- O A1 aceitou errar para o lado seguro (G-9), mas sugiro tirar "TD"/"ALTO" das obrigatórias em casas pt-BR e, para CJK, aceitar "退订/取消订阅" em mensagens de até ~30 caracteres.

**W-7 · BAIXA · O limite por pessoa usa o teto da casa do pedido** (W3e): com 2 envios já feitos e teto 2 na B1, a casa B2 (teto 5) consegue mandar o 3º. Usar o menor teto entre as casas do dono, ou um teto por dono.

**W-8 · BAIXA · `template_required` não devolve a reserva do limite da pessoa** (`gateway.ts:139`: `finishBlocked` sem `releasePerson`). Visto na leitura do código; o roteador costuma barrar antes, mas a Cloud/plugin podem devolver esse código.

**W-9 · BAIXA · Deduplicação de status marca "visto" antes de achar o mapeamento** (`gateway.ts:220-224`). Um status que chega antes de `mapMessage` (corrida com a Cloud) é descartado, e a reentrega da Meta também, então ele se perde. Além disso, um status é aceito vindo de outra conta que não a que enviou (W0l).

**W-10 · BAIXA · Inbound fora de ordem encurta a janela** (W5e): uma mensagem antiga que chega depois de uma recente sobrescreve `lastInbound`. Fica do lado seguro; usar `max`.

**W-11 · BAIXA · Motivo enganoso** (W6g): template sem `fallbackText` numa casa só com o simulado → `no_account_available` em vez de `template_required`.

**Observações:** W4d: `isMinor` ausente vale `false` (já é a G-5 do A1). Os eventos de plugin aceitam replay dentro de ±5 min sem nonce (só na rede interna; inbound tem dedup, eventos de conta não). Quando o jogador manda "SAIR" e escreve de novo **no mesmo segundo**, a mensagem nova não reabre o `service`, porque o timestamp da Meta é em segundos. É aceitável.

---

## 4. `apps/meta-capi`

**Funciona bem (conferido):** vetores oficiais da Meta para **e-mail** (`John_Smith@gmail.com` → `62a14e44…`), **telefone** (`(650)555-1212` US → `e323ec62…`), **fn "Mary"** (`6915771b…`) e **country "us"** (`79adb2a2…`); `external_id = sha256("<brandId>:<player>")`; `fbc` montado do `fbclid` com o ms do cadastro; `user_data` só com as chaves permitidas, PII só em hash e `fbp`/IP/UA em claro. Mapeamento: 1º depósito = Purchase+FTD, 2º = Purchase+SegundoDeposito, 3º = Purchase, cadastro sem `custom_data`. Dedup: reenvio, reenvio manual depois de "enviado" e 2 jobs simultâneos → 1 envio; pedido de outro dono → `casa_de_outro_dono`. Supressões (menor por flag e por ano conservador, autoexclusão, opt-out, política (a)/(b), atraso de 121 min, histórico, pixel desligado, evento desmapeado); o evento de teste **não** pula supressão. Job parado 7 dias → `evento_expirado`. Lote: 10 eventos = 1 chamada; 1001 = 1000 + 1; erro de dados isolado (2 enviados, 1 erro, 4 chamadas); backoff 30 s → 240 s → teto 1 h; desiste em 24 h; respeita `Retry-After`; código 4 → ≥ 5 min; 190 → ≥ 15 min + `ultimoErro`; token só no corpo, `redirect:"error"`, host fixo, `pixelId` com "/" recusado. Modo teste: `test_event_code` por pedido e por casa; sem código → erro. Ao vivo: fila, job `-retry-1` com `__attempt`/`__firstAttemptAt`, envio com `attempts=2` depois de promovido, `/internal/health` com e sem token, nada de PII em logs/eventos/Redis.

Fontes dos vetores: [Customer Information Parameters (Meta)](https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/customer-information-parameters) · [Using the API](https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api).

### Defeitos

**M-1 · MÉDIA · Nomes em coreano, japonês e tailandês saem com hash que nunca casa**
- Onde: `payload.ts:53`. `normalize("NFD")` + remoção de `\p{M}`.
- Passos (H5): `firstName: "정"`.
- Esperado (vetor da Meta): `8fa8cd9c440be61d0151429310034083132b35975c4bea67fdd74158eb51db14` (= sha256 de "정").
- Obtido: `3a818b93…`, que é o hash dos **jamo decompostos** (U+110C U+1165 U+11BC). O mesmo mecanismo apaga o dakuten do japonês (ガ→カ) e as vogais/tons do tailandês (são marcas). Para um produto voltado à Ásia, fn/ln dessas casas viram ruído e a correspondência cai.
- Correção: `normalize("NFC")` e tirar acento **só** de letras latinas (ou seguir a decisão de M-3); adicionar os vetores H3–H5 aos testes.

**M-2 · MÉDIA · Celular brasileiro de DDD 55 sem "+55" é normalizado errado**
- Onde: `packages/shared/src/phone.ts:25`. `local.startsWith(cc) && local.length > 10` assume que o número já tem o DDI.
- Passos (H2c): `phone: "(55) 98888-7777"`, `country: "BR"`.
- Esperado: sha256("5555988887777").
- Obtido: sha256("55988887777"), sem o DDD. Toda a região do DDD 55 (RS) perde a correspondência por telefone sem nenhum aviso. A função é do `@crm/shared`, então vale conferir os outros usos.
- Correção: decidir pelo tamanho nacional esperado por país (BR: 10–11 dígitos; só considerar que o DDI já está presente com 12–13 dígitos).

**M-3 · BAIXA (decisão de spec) · "Sem acento" diverge do vetor da Meta**
- H4: `"Valéry"`. A Meta documenta `valéry` → `08e1996b…`; o serviço manda sha256("valery") = `4c022d98…`. A spec §7.4 manda tirar o acento, então o código segue a spec, e a spec diverge da documentação. Decidir com o A3: manter o acento (NFC), seguindo a Meta, e medir o EMQ no Gerenciador de Eventos.

**M-4 · BAIXA · Exceção inesperada do provedor perde o lote inteiro sem log** (L15): se `sendBatch` lançar (bug, e não erro classificado), o `Batcher` rejeita todos os itens do lote (até 1000). O job falha sem `capi.log` (BullMQ com 1 tentativa) e os `claim` ficam `em_andamento` por 10 min (reenvio = duplicado). Envolver `flushGroup` em try/catch e devolver `retry`.

**Observações:** S15: idade desconhecida (sem `birthYear` e sem `isMinor`) envia, conforme a spec. T5: o evento enviado em modo teste é reenviado quando o modo teste é desligado (a dedup separa `:teste`); parece intencional, mas convém registrar. H12: `ln` = último nome ("da Silva" → "silva"). As flags de supressão são as do momento em que a API enfileirou: uma retentativa até 24 h depois não reconfere uma autoexclusão feita nesse intervalo.

---

## 5. Prioridade sugerida

1. **W-1** (antes de qualquer instalação com mais de um dono). 2. **C-1** (antes do 1º fechamento real). 3. **M-1/M-2** (antes de ligar Pixel real). 4. W-2, W-3, W-4, W-5, C-2, C-3, C-4. 5. As Baixas.

## 6. Resumo (≤ 250 palavras)

Avaliei os três componentes com scripts próprios (`scripts/qa/a2-fase2-*.mjs`), subindo os processos reais do gateway e do meta-capi com os provedores simulados e o Redis no db 7. Os testes dos autores passam todos (44, 30+6, 22).

**@crm/commission — aprovado com ressalvas.** A aritmética é exata e os casos novos de carry, estorno atrasado, moedas e autoexclusão batem com o cálculo à mão. Problema grave (C-1, Alta): trocar o acordo no meio do mês paga RevShare de 3.000 num mês com NGR 0 e cobra a taxa admin por segmento. Também: janela de estorno sem fim quando o CPA não foi marcado pago (C-2), empate de atendentes que depende da ordem da lista (C-3) e saque atrasado perdido no 提成 líquido (C-4). Concordo com as decisões sobre o mínimo garantido e a base do override.

**WhatsApp — reprovado para instalação com vários donos.** Opt-in/opt-out em pt/en/zh, silêncio em 15 fusos, limite diário, proteções absolutas, idempotência e privacidade funcionam. Mas o webhook aceita a assinatura com o segredo de **outro dono** e aplica o corpo às contas deste: um dono forja opt-outs e pausa o marketing do outro (W-1, Alta). Médias: `service` com campanha pula silêncio e limite; janela de 24h por dono e não por número; fuso inválido trava o pedido sem avisar a API; número desligado bloqueia a pessoa por 90 dias.

**Meta CAPI — aprovado com ressalvas.** Dedup, supressões, lote, retentativa e modo teste estão corretos. Médias: nomes coreanos/japoneses/tailandeses com hash errado (vetor oficial "정" falha) e celular de DDD 55 sem +55 normalizado errado.
