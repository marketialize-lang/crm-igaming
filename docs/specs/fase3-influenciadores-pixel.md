# Especificação — Fase 3: Influenciadores + Pixel da Meta

> Autor: A3 (produto). Base: plano v5, `docs/CONTRATOS-INTERNOS.md`, contrato de eventos v1, pesquisas B1/B3/A1/A2. Os exemplos numéricos da seção 3.9 são **gabaritos de teste**: o A2 transforma cada um em teste automático com o resultado esperado exato.
> Convenções: dinheiro em `numeric(20,8)` + moeda; arredondamento **só na exibição e no fechamento** (2 casas, meia para cima). Toda tabela com `tenant_id` + `brand_id` e RLS.

---

## 1. Objetivo da fase

1. O dono sabe **quem trouxe cada jogador** e **quanto cada influenciador realmente gera** — não só cadastro, mas jogador que fica.
2. A comissão é **calculada pelo sistema**, com regras claras, e **os dois lados veem o mesmo número**: acaba a briga e a planilha.
3. O sistema **barra a fraude antes de pagar**.
4. Os anúncios da Meta aprendem com **quem deposita**, por casa.

---

## 2. Influenciadores — cadastro, links e vínculo

### 2.1 Objetivo
Cada influenciador tem um ID único por casa; todo jogador que chega por ele fica ligado a ele automaticamente.

### 2.2 Telas
- **Influenciadores › Lista**: nome, ID (`ref_id`), status (ativo/pausado/encerrado), acordo, nº de cadastros, FTDs, depositado pelos jogadores, comissão do período, selo de qualidade. Filtros por casa, status, selo, influenciador-pai. Botão "Novo influenciador". Exportar.
- **Novo/editar influenciador**: nome, apelido público, redes (lista livre: rede + @), país, idioma, contato (opcional, criptografado), `ref_id` (gerado automaticamente `INF-0001`, editável enquanto não houver jogador ligado), influenciador-pai (hierarquia, seção 6), acordo (seção 3), moeda do acordo, observações. Datas de início/fim.
- **Links e códigos**: por influenciador, uma tabela de links rastreados — cada link tem `ref_id` + `sub_id` (campanha/rede, ex.: `instagram-stories`, `youtube-nov`), destino (URL da casa com `?ref=INF-0001&sub=...`), código de indicação/cupom opcional, cliques (se o link passar pelo encurtador do CRM) e cadastros. Botão "Copiar link" e QR code.

### 2.3 Regras
- `ref_id` único por casa. O mesmo influenciador pode ter IDs em várias casas do mesmo dono (vínculo opcional "mesma pessoa" para o painel consolidado).
- **Vínculo**: `cadastro.ref_id` (ou `coupon` igual a um código cadastrado) → jogador ligado ao influenciador e ao `sub_id` (se o `ref_id` vier no formato `INF-0001.sub`, ou via campo `utm_content`).
- **Primeiro vínculo vence** (padrão). `atualizacao_jogador.ref_id` só muda o vínculo se o jogador ainda não tem FTD **e** o dono ativou "permitir troca antes do 1º depósito". Toda troca fica na auditoria.
- `ref_id` desconhecido: o jogador fica com origem "influenciador não cadastrado (`<ref_id>`)" e aparece num alerta para o gestor criar o cadastro; ao criar, o vínculo é aplicado retroativamente.
- Influenciador **pausado** continua recebendo vínculos (o tráfego não para na hora), mas a comissão segue o acordo vigente na data do evento.
- Encurtador (opcional): `https://<dominio-do-crm>/r/<código>` registra clique (sem guardar IP em claro: só hash + país) e redireciona para o destino com `ref` e `sub`.

### 2.4 Dados necessários
`cadastro.ref_id`, `cadastro.coupon`, `utm_*`; para comissão: `deposito`, `resumo_apostas` (GGR), `bonus_concedido/cancelado`, `chargeback`, `kyc` (opcional), `login`/`device_id`/`ip` (antifraude).

### 2.5 Critérios de aceite
- Cadastro com `ref_id` existente liga o jogador em até 2 s após o processamento; aparece no Kanban filtrado do influenciador.
- `ref_id` desconhecido gera alerta; criar o influenciador religa os jogadores antigos.
- Troca de vínculo após FTD é recusada (a não ser por correção manual de Admin, auditada).
- Link copiado contém `ref` e `sub`; clique no encurtador conta 1 clique e redireciona em < 300 ms.

---

## 3. Acordos e cálculo de comissão

### 3.1 Tipos de acordo (combináveis no híbrido)

| Tipo | Paga sobre | Parâmetros |
|---|---|---|
| **Fixo** | valor por período (mês) ou por entrega | `valor`, `periodicidade` |
| **CPA** | cada **depositante qualificado** | `valor_cpa`, regras de qualificação, `carencia_dias`, `janela_estorno_dias`, `teto_cpa_por_periodo` (opcional) |
| **RevShare** | % do **NGR** dos jogadores do influenciador | `percentual` (pode ser escalonado por faixa de NGR), `prejuizo_acumulado` (sim/não), `taxa_admin_pct`, `imposto_pct` |
| **Híbrido** | CPA + RevShare (e/ou fixo) | soma dos componentes |
| **Mínimo garantido** | complemento até um mínimo por período | `minimo_periodo` |

Mudança de acordo: vale a partir da data de início da nova versão (versões guardadas; o período fechado usa a versão vigente em cada evento).

### 3.2 Definições (iguais para todo cálculo)

Por período `P` (padrão: mês calendário no fuso da casa), somando os jogadores ligados ao influenciador:

- **GGR** = Σ (`stake` − `payout`) dos `resumo_apostas` com `date` em P. (Se a casa só mandar `aposta`, soma das apostas.)
- **Custo de bônus** = Σ `bonus_concedido.amount` em P − Σ valor dos `bonus_cancelado` em P (configurável: "custo = valor convertido em `bonus_cumprido`").
- **Chargebacks** = Σ `chargeback.amount` em P.
- **NGR** = GGR − custo de bônus − chargebacks − (`taxa_admin_pct` × GGR, se GGR > 0) − (`imposto_pct` × GGR, se GGR > 0).
- Conversão de moeda: cada valor convertido para a **moeda do acordo** pela taxa do **dia do evento** (`fx_rate`).

### 3.3 RevShare com prejuízo acumulado

```
base_P       = NGR_P + carry_(P-1)            # carry é ≤ 0
comissao_P   = max(0, base_P) × percentual
carry_P      = min(0, base_P)  se prejuizo_acumulado = sim
carry_P      = 0               se prejuizo_acumulado = não
```
- Escalonado: o percentual da faixa é aplicado sobre a parte da base dentro da faixa (marginal), como imposto progressivo.
- O carry é por influenciador e por casa.

**Acordo trocado no meio do mês (C-1, QA fase 2).** O mês continua sendo a unidade de cálculo: **uma base por mês**.
1. GGR, custo de bônus e chargebacks somam os dias de todas as versões (o custo de bônus segue a regra de cada versão).
2. Taxa admin e imposto incidem sobre o **GGR do mês** (se > 0), repartido entre as versões na proporção do GGR positivo de cada uma (com o mesmo % nas duas versões, é % × GGR do mês).
3. `base = NGR do mês (+ ajustes) + carry anterior`. Se `base ≤ 0`, a comissão é **0** — nunca há comissão num mês de NGR ≤ 0.
4. Se `base > 0`, cada versão recebe a **parte da base proporcional ao NGR positivo dos seus dias**: `peso_v = max(0, NGR_v) / Σ max(0, NGR_w)` e `comissão = Σ peso_v × faixas_v(base)` (com percentual único: `Σ pct_v × peso_v × base`).
5. O carry novo segue a regra (prejuízo acumulado sim/não) da versão vigente no **último dia do mês**; se ela não tem RevShare, o carry zera.

Exemplo: v1 30% de 01/03 a 14/03, v2 40% desde 15/03, carry anterior −1.000. GGR +6.000 em 10/03 (v1) e +2.000 em 20/03 (v2) → NGR 8.000, base 7.000, pesos 75% / 25% → 0,30 × 5.250 + 0,40 × 1.750 = **2.275,00**. Se o dia 20/03 fosse −3.000: NGR 3.000, base 2.000, peso da v2 = 0 → 0,30 × 2.000 = **600,00**. Com +10.000 em 10/03 e −10.000 em 20/03 (qualquer ordem): NGR 0 → **0,00**, carry 0. Taxa admin 10% com +20.000 / −15.000: **500,00** (10% × 5.000).

### 3.4 CPA com depositante qualificado

Um jogador vira **qualificado** quando, dentro de `janela_qualificacao_dias` (padrão 30) a partir do FTD, cumpre **todos** os critérios ligados no acordo:
- soma de depósitos ≥ `min_depositos_valor` (padrão: 1× o valor mínimo configurado);
- nº de depósitos ≥ `min_depositos_qtd` (padrão 1);
- aposta válida (`valid_stake`, ou `stake` se não houver) ≥ `min_aposta_valida` (padrão 0 = desligado);
- `kyc = aprovado` (se ligado);
- **sem sinal de fraude aberto** (seção 5) — se houver, fica "em revisão" até o gestor decidir.

Fluxo da linha de CPA:
```
qualificado → em carência (carencia_dias, padrão 14) → aprovável → aprovado → pago
                     │
                     └─ fraude confirmada / chargeback do jogador → cancelada (se ainda não paga)
pago e, dentro de janela_estorno_dias (padrão 60), fraude confirmada ou chargeback
     → linha de ESTORNO (−valor_cpa) no próximo período aberto
```
- **Início da janela de estorno (C-2):** CPA pago → conta do **pagamento**. CPA contado mas ainda **não pago** → conta do **fechamento do período em que foi contado**. Pagamento feito depois que essa janela (do fechamento) já acabou **não reabre** a janela. A data de pagamento fica guardada no estado entre períodos (`cpaContados[].pagoEm`). Ex.: contado em março (fechado 05/04), sem pagamento, chargeback em 20/05 → estorna; chargeback 12 meses depois → nada.
- O **valor** do CPA vem da versão vigente na qualificação; as **regras** de qualificação, da versão vigente no FTD.
- CPA que fica liberado depois do fechamento (ex.: sinal de fraude descartado depois do fechamento) entra no período aberto como linha com referência ao período original (`periodoRef`, `ajustesRef`); "teto" só aparece quando o acordo tem teto.
- O CPA conta no período em que a carência termina.
- `teto_cpa_por_periodo`: depositantes acima do teto ficam para o período seguinte (fila, por ordem de qualificação).

### 3.5 Mínimo garantido
```
comissao_final_P = max(comissao_calculada_P, minimo_periodo)
complemento_P    = comissao_final_P − comissao_calculada_P   # linha separada "complemento de mínimo"
```
O complemento **não altera** o carry do RevShare.

### 3.6 Hierarquia de 2 níveis (influenciador → subinfluenciador)
- Um influenciador pode ter subinfluenciadores (1 nível abaixo; o modelo de dados aceita N, a interface libera 2).
- O pai recebe **override** = `override_pct` × **comissão do filho no período** (só a parte positiva, depois do carry do filho e **antes** do complemento de mínimo do filho).
- **Nunca** há pagamento por recrutar: cadastrar um subinfluenciador, ou o filho trazer cadastros sem jogo, gera 0 para o pai. Override só existe se o filho tiver comissão sobre jogo real (CPA qualificado ou RevShare positivo).
- O override aparece como linha própria no extrato do pai, com o nome do filho.
- **Estorno de override (C-5):** se o mês do filho fecha negativo só por estorno de CPA (ex.: CPA 50 estornado → −50), o pai recebe uma linha de **estorno de override** (`override_pct` × base negativa, ex.: −5,00). Como os outros estornos, ela **não é absorvida** pelo mínimo garantido do pai.
- **Câmbio do override (C-7):** pela taxa do último dia do mês; se esse dia não tiver taxa (fim de semana, feriado), vale a última taxa disponível nos 31 dias anteriores. Sem nenhuma, erro explícito (`MissingFxRateError`).

### 3.7 Período, extrato e pagamento
- **Período aberto** → **fechado** (snapshot imutável, gerado automaticamente no dia `D+N` após o fim do mês, padrão N=5, ou manualmente pelo gestor). Depois de fechado, nada muda: eventos atrasados viram **linha de ajuste** no próximo período aberto, com referência ao período original.
- **Extrato** por influenciador e período: resumo (cadastros, FTDs, qualificados, GGR, bônus, chargebacks, NGR, carry anterior e novo, CPA, RevShare, override, complemento de mínimo, ajustes, estornos, **total**), lista por jogador (ID da casa, celular mascarado, data do FTD, depósitos, NGR do jogador, linha de CPA e status), e histórico de status.
- **Status do extrato**: `pendente` (calculado, aguardando revisão) → `aprovado` (gestor com permissão `influencers.approve`, exige 2FA quando a Fase 5 existir) → `pago` (registra data, valor, método e referência do pagamento; anexo opcional). Também `contestado` (o influenciador ou o gestor abre uma contestação com comentário; volta para `pendente` após resposta).
- **PDF** do extrato em pt/en/zh com marca da casa (white-label), número do extrato, período, versão do acordo usada e hash do snapshot no rodapé (para provar que não mudou).
- Exportar lote de pagamento do período (CSV) com todos os extratos aprovados.

### 3.8 Telas
- **Influenciadores › Comissões**: períodos (aberto/fechado), totais por status, botão "Fechar período", fila "Para aprovar" com o selo de qualidade ao lado de cada influenciador.
- **Extrato**: como 3.7; botões Aprovar, Marcar como pago, Contestar, Baixar PDF.
- **Acordo**: editor com pré-visualização ("com estes números do mês passado, este acordo pagaria X").

### 3.9 Exemplos numéricos (gabarito de testes)

Todos em USD, acordo em USD, sem taxa admin e sem imposto, salvo indicação.

**Ex. 1 — RevShare 30% com prejuízo acumulado**

| Mês | GGR | Bônus | Chargeback | NGR | Carry anterior | Base | Comissão | Carry novo |
|---|---|---|---|---|---|---|---|---|
| 1 | 10.000 | 2.000 | 0 | 8.000 | 0 | 8.000 | **2.400,00** | 0 |
| 2 | −5.000 | 1.000 | 0 | −6.000 | 0 | −6.000 | **0,00** | −6.000 |
| 3 | 12.000 | 1.000 | 0 | 11.000 | −6.000 | 5.000 | **1.500,00** | 0 |

Mesmo cenário **sem** prejuízo acumulado: mês 3 = **3.300,00** (diferença de 1.800 — é exatamente o "RevShare que vira mais" apontado pela pesquisa).

**Ex. 2 — Taxa admin e imposto**
RevShare 25%, `taxa_admin_pct` 10%, `imposto_pct` 5%. GGR 20.000, bônus 3.000, chargeback 500.
NGR = 20.000 − 3.000 − 500 − 2.000 − 1.000 = **13.500** → comissão **3.375,00**.

**Ex. 3 — CPA com qualificação, carência e estorno**
CPA US$ 50; qualificação: depósitos ≥ US$ 30 e aposta válida ≥ US$ 50 em 30 dias após o FTD; carência 14 dias; estorno em 60 dias.

| Jogador | FTD | Depósitos em 30d | Aposta válida | Outros | Resultado |
|---|---|---|---|---|---|
| A | 01/03 (US$ 20) | 40 (2º depósito de US$ 20 em 05/03) | 120 (atingido em 03/03) | — | qualifica em **05/03** (data em que o último critério é cumprido) → aprovável em 19/03 → **50** em março |
| B | 02/03 | 10 | 300 | — | **não qualifica** (depósitos < 30) |
| C | 03/03 | 100 | 200 | mesmo `device_id` que E | **em revisão** (fraude aberta) → 0 até decisão |
| D | 04/03 (US$ 35) | 35 | 60 (atingido em 04/03) | — | qualifica em 04/03 → aprovável em 18/03 → **50** em março; pago em 05/04; chargeback em 20/04 (dentro dos 60 dias) → **−50** no período de abril |
| E | 03/03 | 30 | 50 | mesmo `device_id` que C | em revisão; gestor confirma fraude → linha **cancelada** |

Março: **100,00** (A + D). Abril: **−50,00** de estorno (mais o que abril gerar).
Regra testada: a qualificação acontece na data em que **o último critério é cumprido**, e a carência conta a partir dela.

**Ex. 4 — Híbrido**
CPA US$ 30 + RevShare 15% (com carry, carry anterior 0). 3 qualificados no período; NGR 4.000.
Comissão = 3 × 30 + 0,15 × 4.000 = 90 + 600 = **690,00**.

**Ex. 5 — Mínimo garantido**
RevShare 25%, mínimo US$ 500/mês, com carry.
- Mês 1: NGR 1.200 → calculado 300 → pago **500,00** (complemento 200); carry 0.
- Mês 2: NGR −800 → calculado 0 → pago **500,00** (complemento 500); **carry −800** (o mínimo não zera o carry).
- Mês 3: NGR 3.000 → base 2.200 → calculado **550,00** → pago 550,00 (sem complemento).

**Ex. 6 — Hierarquia (override)**
Pai P (acordo próprio: RevShare 20%), filho S (RevShare 30%), `override_pct` 10%.
- Mês 1: S tem NGR 10.000 → comissão S = 3.000 → override P = **300,00** (mais a comissão própria de P).
- Mês 2: S trouxe 40 cadastros e nenhum depósito; NGR 0 → comissão S = 0 → override P = **0,00**.
- Mês 3: S tem acordo com mínimo de 500 e calculado 100 → override P = 10% × 100 = **10,00** (o complemento de mínimo do filho não entra).

**Ex. 7 — Moeda**
Acordo em USD, casa em BRL. GGR do mês: R$ 5.000 em dias com taxa 5,00 e R$ 2.200 em dias com taxa 5,50 → GGR = 1.000 + 400 = **US$ 1.400**. Bônus R$ 500 a 5,00 = US$ 100 → NGR **US$ 1.300** → RevShare 30% = **390,00**.

**Ex. 8 — Evento atrasado após fechamento**
Período de março fechado com NGR 8.000 e comissão 2.400 (30%). Em 10/04 chega um `resumo_apostas` de 28/03 com GGR +1.000. Março não muda; abril recebe **linha de ajuste** +1.000 de NGR "ref. 03/2026", que entra na base de abril (+300 de comissão se a base de abril for positiva).

**Ex. 9 — Escalonado**
RevShare 25% até US$ 10.000 de base, 35% acima. Base 14.000 → 0,25 × 10.000 + 0,35 × 4.000 = 2.500 + 1.400 = **3.900,00**.

### 3.10 Métricas de sucesso
- 100% das comissões do período calculadas pelo sistema (zero planilha) na 1ª casa piloto.
- Tempo do fechamento ao pagamento < 3 dias úteis.
- Contestações < 5% dos extratos.

### 3.11 Critérios de aceite
- Os 9 exemplos acima passam como testes automáticos, com resultado exato ao centavo.
- Snapshot de período fechado não muda após reprocessar eventos (hash igual); ajustes aparecem no período seguinte.
- O influenciador nunca vê dado pessoal completo de jogador (celular mascarado; sem e-mail, IP, documento).
- PDF gerado nas 3 línguas, com o hash do snapshot.
- Override é 0 sempre que a comissão do filho for 0.

---

## 4. Painel, ranking e Kanban por influenciador

### 4.1 Telas
- **Ranking** (período selecionável; casa ou todas): colunas cadastros, FTD, conversão cadastro→FTD, **taxa de 2º depósito**, retenção D7/D30, depositado, NGR, comissão, **custo por FTD** (comissão ÷ FTD), **ROI** ((NGR − comissão) ÷ comissão), selo. Ordenável; padrão por NGR.
- **Página do influenciador**: cartões (cadastros, FTD, 2º depósito, NGR, comissão do período, selo), gráfico de cadastros/FTD por dia, **rosca de temperatura dos jogadores dele**, links com desempenho por `sub_id`, extratos, acordo vigente, subinfluenciadores.
- **Kanban filtrado**: o Kanban normal com filtro `influencerId` (e por `sub_id`), mesma interface.
- **Fila "influenciador não cadastrado"** (2.3).

### 4.2 Critérios de aceite
- Números do ranking batem com o banco para o período (teste do A2 com o simulador e 5 influenciadores).
- Kanban filtrado mostra só jogadores do influenciador, com as mesmas somas por coluna.

---

## 5. Selo de qualidade do influenciador

### 5.1 Objetivo
Saber, antes de pagar, se o tráfego é bom (jogador que fica) e se há sinais de fraude.

### 5.2 Cálculo (janela padrão: FTDs dos últimos 90 dias; mínimo de 20 FTDs para exibir — abaixo disso, "dados insuficientes")

Componentes (cada um de 0 a 100, comparado à **média da própria casa** no mesmo período):
| Componente | Peso | Fórmula |
|---|---|---|
| Taxa de 2º depósito | 30 | `min(100, 50 × taxa_inf / taxa_casa)` |
| Retenção D30 (depositou de novo entre D8 e D30 após o FTD) | 20 | `min(100, 50 × ret_inf / ret_casa)` |
| Valor em 90 dias por FTD | 20 | `min(100, 50 × valor_inf / valor_casa)` |
| Sinais de fraude | 30 | `100 × (1 − min(1, 2 × %FTDs_com_sinal))` |

`nota = Σ peso × componente / 100`. Faixas: **verde ≥ 70**, **amarelo 40–69**, **vermelho < 40** — ou vermelho direto se **≥ 20% dos FTDs** do período tiverem sinal de fraude confirmado.
(50 = igual à média da casa; 100 = o dobro ou mais.)

### 5.3 Sinais de fraude (por jogador)
- mesmo `device_id` ou `document_hash` de outro jogador (qualquer origem);
- mesmo IP de cadastro em ≥ 3 contas em 24h;
- FTD no valor mínimo e nenhum outro depósito em 30 dias;
- FTD seguido de saque ≥ 80% do depositado em até 24h, sem aposta relevante;
- cadastro e FTD em < 2 min, em sequência com outros do mesmo influenciador (rajada);
- chargeback.
Sinal ≠ culpa: abre item "em revisão" para o gestor; a decisão (confirmar/descartar) fica na auditoria.

### 5.4 Critérios de aceite
- Com o perfil "fraude de influenciador" do simulador, o influenciador falso fica **vermelho** e seus CPAs ficam **em revisão**; influenciadores normais ficam verde/amarelo.
- O selo aparece na fila de aprovação de comissões.

---

## 6. Hierarquia de 2 níveis — telas e regras extras
- Campo "influenciador-pai" no cadastro; árvore na página do pai.
- O pai vê os números agregados dos filhos (sem dados de jogador).
- Proibido ciclo (A pai de B pai de A) e proibido 3º nível na interface.
- Critério de aceite: Ex. 6 passa; tentativa de ciclo é recusada.

---

## 7. Pixel da Meta (Conversions API) por casa

### 7.1 Objetivo
Mandar para a Meta, pelo servidor, os eventos de cadastro e depósito **com valor**, para a campanha otimizar por quem deposita.

### 7.2 Telas
- **Integrações › Pixel da Meta** (por casa): ID do Pixel, token de acesso (guardado criptografado, nunca reexibido), código de evento de teste (opcional), liga/desliga, mapeamento de eventos (abaixo, editável), política de consentimento, botão **"Enviar evento de teste"**.
- **Log do Pixel**: cada envio com data, evento, `event_id`, status (enviado/erro/suprimido + motivo), resposta da Meta resumida (`events_received`, mensagens de erro), tentativas. Filtros e reenviar.
- **Saúde**: taxa de sucesso 24h/7d, eventos suprimidos por motivo, último erro.

### 7.3 Mapeamento padrão
| Evento do contrato | Evento Meta | Dados |
|---|---|---|
| `cadastro` | `CompleteRegistration` | sem valor |
| `deposito` (1º do jogador) | `Purchase` **e** personalizado `FTD` | `value` = amount, `currency` |
| `deposito` (2º) | `Purchase` **e** personalizado `SegundoDeposito` | idem |
| `deposito` (3º em diante) | `Purchase` | idem |
Opcional: `Lead` no cadastro em vez de `CompleteRegistration`.

### 7.4 Regras
- **`event_id`** enviado à Meta = `event_id` do contrato (deduplicação com o Pixel do navegador da casa, que deve usar o mesmo ID). `event_time` = `occurred_at` em Unix.
- `action_source = "website"`; `event_source_url` se a casa mandar em `extra.page_url`.
- **user_data com hash SHA-256** (normalizado antes): `em` (minúsculas, sem espaços), `ph` (só dígitos, com código do país, sem `+`), `external_id` (= hash do `player_id` + `brand_id`), `country` (minúsculas), `fn`/`ln` se houver nome (minúsculas **mantendo acentos**, ver abaixo). **Sem hash** (como a Meta exige): `fbp`, `fbc`, `client_ip_address`, `client_user_agent`.
- **Normalização de nomes (M-1/M-3, decisão da fase 2):** segue a documentação da Meta — Unicode **NFC**, minúsculas com regra **neutra de idioma** (`toLowerCase()`, nunca `toLocaleLowerCase` do servidor), sem espaços nas pontas, sem pontuação, **acentos mantidos** e **nenhum caractere não latino removido**. Vetores oficiais: `"Valéry"` → `valéry` (`08e1996b…`), `"Mary"` → `mary`, `"정"` → `정` (`8fa8cd9c…`). Japonês (ガ) e tailandês (vogais/tons) ficam intactos. Medir o EMQ no Gerenciador de Eventos depois de ligar o Pixel real.
- Telefone: mesma função `normalizePhone` do `@crm/shared` (DDD 55 sem "+55" vira `5555…`).
- Se não houver `fbc` mas houver `fbclid`: `fbc = "fb.1." + <ms do cadastro> + "." + fbclid`.
- **Nunca enviar**: jogador com `birth_year` indicando menor de 18, autoexcluído, ou com opt-out de publicidade.
- **Consentimento** (por casa): (a) "exigir consentimento de publicidade" → só envia se `marketing_consent.ads = true` (**pedido de mudança no contrato: novo campo opcional `marketing_consent.ads`** — o diretor decide se entra no v1 como opcional); (b) padrão → envia, e o dono declara no painel que tem base legal (texto de aceite registrado na auditoria).
- **Frescor**: só eventos com até 2h de atraso (configurável até 7 dias, limite da Meta); históricos (> 90 dias) nunca.
- Envio em lote (até 1.000 eventos por chamada), fila com retentativa exponencial (até 24h); erro 4xx de dados → sem retentativa, vai para o log com o motivo.
- Token e Pixel criptografados; URL da Graph API fixa (sem SSRF); versão da API configurável.
- Aviso fixo na tela: anúncios de apostas exigem autorização por escrito da Meta e licença no país — responsabilidade do operador.

### 7.5 Dados necessários
`cadastro` (email, phone, country, name, ip, user_agent, fbp, fbc, fbclid, birth_year, marketing_consent), `deposito` (amount, currency), `autoexclusao`.

### 7.6 Métricas de sucesso
- ≥ 95% dos eventos elegíveis aceitos pela Meta.
- Qualidade de correspondência (EMQ) informada pela Meta ≥ 6 nas casas que mandam e-mail + celular + fbp.

### 7.7 Critérios de aceite
- "Enviar evento de teste" aparece no Gerenciador de Eventos com o código de teste.
- O mesmo `deposito` reenviado (duplicado) gera **1** envio à Meta.
- Jogador menor, autoexcluído ou sem consentimento (quando exigido) → evento **suprimido** com motivo no log.
- Payload de saída verificado em teste: e-mail e celular só em hash; `fbp`/`fbc` em claro; nenhum outro dado pessoal.
- 1º e 2º depósito geram `Purchase` + o evento personalizado certo; 3º gera só `Purchase`.

---

## 8. Mudanças no contrato e no shared (pedidos ao diretor)
1. `marketing_consent.ads?: boolean` (opcional) no `cadastro`/`atualizacao_jogador`.
2. `extra.page_url` documentado como recomendado no `cadastro` e no `deposito` (para `event_source_url`).
3. `ref_id` aceitar o formato `INF-0001.sub` **ou** novo campo opcional `ref_sub` (preferível: campo próprio).
4. Tipos novos em `@crm/shared`: `Influencer`, `Deal` (versões), `CommissionPeriod`, `CommissionLine` (tipos: cpa, revshare, override, minimo, ajuste, estorno, fixo), `Payout`, `QualityScore`, `MetaPixelConfig`, `CapiLogEntry`.
5. Permissões novas: `influencers.read`, `influencers.manage`, `influencers.approve`, `influencers.pay`, `pixel.manage`.
