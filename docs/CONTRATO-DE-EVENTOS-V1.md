# Contrato de eventos v1.1 — guia para o desenvolvedor da casa

Este documento explica como a plataforma da sua casa de apostas envia dados para o CRM.
Você só precisa de **duas coisas** para começar: mandar o **cadastro** (com celular) e o **depósito**. O resto melhora o sistema, mas é opcional.

> Exemplos prontos para copiar e colar em PHP, Node.js, Python, Java e Go: pasta [`docs/exemplos/`](exemplos/).

---

## 1. Como funciona, em uma frase

Cada vez que algo acontece com um jogador na sua plataforma (cadastrou, depositou, sacou…), você faz um `POST` assinado para o CRM. O CRM guarda, calcula a temperatura do jogador, move o card no Kanban e dispara as automações.

## 2. Pegue suas credenciais

No painel do CRM: **Integrações → Chaves de API → Gerar chave**. Você recebe:

| Item | Exemplo | Para que serve |
|---|---|---|
| **URL do webhook** | `https://crm.suacasa.com/api/v1/events` | Para onde você manda os eventos |
| **Chave pública** | `brk_live_8fK2...` | Vai no cabeçalho `X-Brand-Key`. Identifica a casa |
| **Segredo** | `Zq9...` | Usado para assinar. **Aparece uma única vez.** Guarde no cofre de segredos do seu servidor, nunca no navegador nem no app |

Você pode criar várias chaves (uma por sistema ou ambiente) e revogar quando quiser.

## 3. A requisição

```
POST /api/v1/events
Content-Type: application/json
X-Brand-Key: brk_live_8fK2...
X-Timestamp: 1795025000
X-Signature: sha256=3b1f...e9
```

- **Corpo**: um evento solto, ou um lote `{"events": [ ... ]}` com **até 500** eventos.
- **`X-Timestamp`**: hora atual em segundos (Unix). Se a diferença para o relógio do CRM passar de **5 minutos**, a requisição é recusada (proteção contra reenvio malicioso). Mantenha o relógio do servidor sincronizado (NTP).
- **`X-Signature`**: `sha256=` + HMAC-SHA256 em hexadecimal, usando o **segredo** como chave, sobre o texto:

```
<X-Timestamp> + "." + <corpo exatamente como foi enviado>
```

Importante: assine **exatamente os bytes que você envia**. Se você serializar o JSON de novo depois de assinar (mudando espaços ou a ordem), a assinatura não bate.

## 4. A resposta

`202 Accepted` com o resultado de cada evento:

```json
{
  "results": [
    { "event_id": "reg-88213", "status": "accepted" },
    { "event_id": "dep-551902", "status": "duplicate" },
    { "event_id": "x-1", "status": "rejected", "reason": "amount: valor deve ser string decimal" }
  ]
}
```

| Status | O que significa | O que fazer |
|---|---|---|
| `accepted` | Recebido e enfileirado | Nada |
| `duplicate` | Esse `event_id` já tinha chegado | Nada (é seguro reenviar) |
| `rejected` | Evento inválido | Corrigir o evento; **não** adianta reenviar igual |

**Quando reenviar**: só em erro `5xx`, `429` (excesso de requisições — respeite o cabeçalho `Retry-After`) ou falha de rede. Use espera crescente (1s, 2s, 4s…). Erros `400`/`401`/`403` não devem ser reenviados: indicam corpo, chave ou assinatura errados.

Limite padrão: 100 requisições por segundo por chave. Para volume alto, use lotes.

## 5. Campos comuns a todo evento

| Campo | Obrigatório | Descrição |
|---|---|---|
| `event_id` | ✅ | ID único **do evento** na sua plataforma (até 128 caracteres). É a chave contra duplicidade: reenviar o mesmo `event_id` nunca conta duas vezes. Também é usado para deduplicar com o Pixel da Meta |
| `type` | ✅ | Tipo do evento (tabela abaixo) |
| `occurred_at` | ✅ | **Quando aconteceu** na sua plataforma, ISO 8601 **com fuso**: `2026-11-18T14:05:00-03:00` |
| `player_id` | ✅ | ID do jogador na sua plataforma (único dentro da casa) |
| `schema_version` | — | Sempre `1` (padrão) |
| `extra` | — | Objeto livre: o CRM guarda, mas não interpreta |

**Regras de formato**
- **Dinheiro sempre como texto decimal** + moeda: `"amount": "150.00", "currency": "BRL"`. Nunca número com vírgula flutuante (`150.0`), nunca centavos inteiros (se sua plataforma usa centavos, configure a conversão no painel em **Integrações → Mapeamento de campos**).
- **Moeda**: código ISO 4217 (`BRL`, `USD`, `INR`, `PHP`, `MXN`, `IDR`, `VND`…) ou cripto em maiúsculas (`USDT`).
- **Celular**: formato internacional E.164 (`+5511999998888`). Se vier sem `+`, o CRM completa com o país da casa.
- **País**: ISO 3166 de 2 letras (`BR`, `PH`, `IN`, `US`…).
- Campos desconhecidos **não** derrubam o evento: são guardados em `extra`.

## 6. Tipos de evento

### Obrigatórios para funcionar

#### `cadastro`
Quando o jogador cria a conta. Todos os campos abaixo são opcionais, mas **sem `phone` não há WhatsApp**, e sem `ref_id` o influenciador não recebe o jogador.

| Campo | Descrição |
|---|---|
| `name`, `phone`, `email` | Dados de contato |
| `country`, `language`, `currency` | País, idioma (`pt`, `en`, `zh`…) e moeda do jogador |
| `ref_id` | **ID do influenciador/link de indicação** que trouxe o jogador |
| `coupon` | Cupom usado no cadastro |
| `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` | Origem do tráfego |
| `ad_id`, `adset_id`, `campaign_id` | IDs do anúncio (Meta e outros) |
| `fbp`, `fbc`, `fbclid` | Identificadores da Meta (cookies `_fbp`/`_fbc` e parâmetro da URL). Fazem o Pixel reconhecer quem clicou no anúncio |
| `ip`, `user_agent`, `device_id` | Usados no antifraude (mesmo aparelho em várias contas) |
| `document_hash` | **Hash** (SHA-256) do documento, nunca o documento em claro |
| `birth_year` | Ano de nascimento (menores de idade nunca recebem mensagens) |
| `marketing_consent` | `{ "whatsapp": true, "email": false, "sms": false }` — autorização para receber mensagens |

#### `deposito`
Depósito **confirmado** (dinheiro caiu).

| Campo | Obrig. | Descrição |
|---|---|---|
| `transaction_id` | ✅ | ID da transação |
| `amount`, `currency` | ✅ | Valor e moeda |
| `method` | — | `pix`, `upi`, `card`, `bank_transfer`, `ewallet`, `crypto`… |
| `gateway` | — | Qual gateway/adquirente processou |
| `bonus_id` | — | Se veio com bônus |
| `is_first` | — | `true` se for o primeiro depósito (o CRM também calcula sozinho) |

### Recomendados (liberam funções importantes)

| Evento | Campos obrigatórios | Opcionais | Para que serve |
|---|---|---|---|
| `deposito_iniciado` | `transaction_id`, `amount`, `currency` | `method`, `gateway` | Jogador gerou o pagamento (PIX/QR/boleto) e ainda não pagou → recuperação automática |
| `autoexclusao` | `active` (true/false) | `until`, `scope` | Jogador pediu para se afastar → **nunca** recebe mensagem. Sempre respeitado |
| `resumo_apostas` | `date` (AAAA-MM-DD no fuso da casa), `bets_count`, `stake`, `payout`, `currency` | `bonus_stake`, `valid_stake` (有效投注), `by_category`, `by_game` (v1.1) | Um por jogador por dia. Libera receita do jogador (GGR), perfil de jogo e comissão por receita |

`by_category` é uma lista: `[{ "category": "crash", "stake": "300.00", "payout": "240.00", "bets_count": 40 }]`. Categorias: `esporte`, `cassino`, `crash`, `ao_vivo`, `outro`. Reenviar o resumo do mesmo dia **substitui** o anterior (útil para corrigir).

**v1.1 (retrocompatível) — `by_game`** (até 500 linhas): `[{ "game_id": "pg-fortune-tiger", "provider": "pgsoft", "stake": "120.00", "payout": "95.00", "bets_count": 18, "bonus_stake": "10.00" }]`. Alimenta o **Lucro real** (royalty por provedor/jogo). `provider` é o estúdio do jogo; use `caiyuan-originals` para os jogos do criador do CAIYUAN (royalty 0). Sem `by_game`, o royalty do dia usa a taxa padrão do tenant. Quem não enviar continua funcionando exatamente como antes.

### Opcionais

| Evento | Campos obrigatórios | Opcionais |
|---|---|---|
| `atualizacao_jogador` | — | qualquer campo do `cadastro` (substitui o valor) |
| `deposito_falhou` | `transaction_id`, `reason` (`recusado`, `expirado`, `cancelado`, `outro`) | `amount`, `currency`, `method`, `gateway`, `detail` |
| `saque_solicitado` | `transaction_id`, `amount`, `currency` | `method` |
| `saque_pago` | `transaction_id` | `amount`, `currency` |
| `saque_recusado` | `transaction_id` | `reason` |
| `saque_cancelado` | `transaction_id` | `reason` (ex.: cancelado pelo jogador) |
| `bonus_concedido` | `bonus_grant_id`, `amount`, `currency` | `bonus_id`, `bonus_type` |
| `bonus_cumprido` | `bonus_grant_id` | `converted_amount` |
| `bonus_cancelado` | `bonus_grant_id` | `reason` |
| `aposta` | `bet_id`, `stake`, `currency`, `category` | `payout`, `game_id`, `provider` (v1.1) |
| `login` | — | `ip`, `device_id`, `user_agent` |
| `responsible_pause` | `active` (true/false) | `until` | Estado verificado de pausa responsável; `active: true` sem `until` permanece ativo até novo evento inativo |
| `deposit_limit` | `active` (true/false) | — | Estado verificado de limite de depósito ativo; o evento mais recente prevalece |
| `kyc` | `status` (`pendente`, `aprovado`, `rejeitado`) | — |
| `chargeback` | `transaction_id`, `amount`, `currency` | `reason` |
| `ticket_aberto` | `ticket_id` | `subject` |
| `ticket_resolvido` | `ticket_id` | — |
| `saldo_canal` | `channel`, `balance`, `currency` | — (sem `player_id`) |

> **`saldo_canal` (opcional, Radar de saque):** saldo atual de um canal de pagamento da casa, ex.: `{ "event_id": "sc-001", "type": "saldo_canal", "occurred_at": "2026-03-04T10:00:00-03:00", "channel": "pix", "balance": "15230.50", "currency": "BRL" }`. `channel` é o nome do canal cadastrado no painel ou um dos métodos/gateways dele. Não é evento de jogador (não precisa de `player_id`, não conta no limite de jogadores). Sem ele, o painel estima o saldo: último saldo informado + recargas registradas − saques pagos. Detalhes: [`RADAR-DE-SAQUE.md`](RADAR-DE-SAQUE.md).

## 7. Exemplo completo

```json
{
  "events": [
    {
      "event_id": "reg-88213",
      "type": "cadastro",
      "occurred_at": "2026-11-18T14:05:00-03:00",
      "player_id": "u_88213",
      "name": "João Silva",
      "phone": "+5511999998888",
      "country": "BR",
      "currency": "BRL",
      "language": "pt",
      "ref_id": "INF-0042",
      "utm_source": "facebook",
      "utm_campaign": "black-friday",
      "ad_id": "120211234567890",
      "fbp": "fb.1.1795020000.123456789",
      "fbc": "fb.1.1795020000.IwAR...",
      "ip": "177.10.20.30",
      "user_agent": "Mozilla/5.0 ...",
      "marketing_consent": { "whatsapp": true }
    },
    {
      "event_id": "pix-551902",
      "type": "deposito_iniciado",
      "occurred_at": "2026-11-18T14:20:02-03:00",
      "player_id": "u_88213",
      "transaction_id": "tx_551902",
      "amount": "150.00",
      "currency": "BRL",
      "method": "pix"
    },
    {
      "event_id": "dep-551902",
      "type": "deposito",
      "occurred_at": "2026-11-18T14:21:13-03:00",
      "player_id": "u_88213",
      "transaction_id": "tx_551902",
      "amount": "150.00",
      "currency": "BRL",
      "method": "pix",
      "gateway": "gw_alpha"
    },
    {
      "event_id": "sum-u_88213-2026-11-18",
      "type": "resumo_apostas",
      "occurred_at": "2026-11-19T00:05:00-03:00",
      "player_id": "u_88213",
      "date": "2026-11-18",
      "bets_count": 42,
      "stake": "320.00",
      "payout": "250.00",
      "currency": "BRL",
      "by_category": [
        { "category": "crash", "stake": "300.00", "payout": "240.00", "bets_count": 40 },
        { "category": "esporte", "stake": "20.00", "payout": "10.00", "bets_count": 2 }
      ]
    }
  ]
}
```

## 8. Regras que o CRM aplica (para você não se preocupar)

**Duplicidade**
- Mesmo `event_id` na mesma casa → `duplicate`, sem efeito. Reenvie sem medo.
- Mesmo `transaction_id` com outro `event_id` → tratado como **correção** (vale o `occurred_at` mais recente).

**Ordem e atrasos**
- O CRM ordena por `occurred_at`, não pela ordem de chegada.
- Chegou depósito antes do cadastro? O jogador é criado como "incompleto" e completado quando o cadastro chegar.
- Um `deposito_iniciado` atrasado não desfaz um `deposito` já confirmado. Nos saques, `saque_pago`, `saque_recusado` e `saque_cancelado` são finais e valem sobre um `saque_solicitado` atrasado.
- Evento com `occurred_at` **mais de 10 minutos no futuro** é recusado (relógio errado).
- Evento com **mais de 90 dias** é aceito como histórico, mas não dispara mensagens nem Pixel. Use isso para importar o passado.
- Mensagens automáticas e Pixel só disparam para eventos com até **2 horas** de atraso (configurável), para ninguém receber "seu depósito ficou pendente" três dias depois.

## 9. Importando o histórico

1. Gere uma chave só para a importação.
2. Mande primeiro todos os `cadastro`, depois os `deposito` (e os demais), em lotes de 500, ordenados por data.
3. Eventos com mais de 90 dias entram como histórico, sem disparar nada. Os mais recentes atualizam a temperatura normalmente.
4. Acompanhe em **Integrações → Log de eventos**.

## 10. Checklist antes de ir para produção

- [ ] O segredo está só no servidor (variável de ambiente ou cofre), nunca no front-end
- [ ] O relógio do servidor está sincronizado (NTP)
- [ ] `event_id` é único e estável (o mesmo evento reenviado tem o mesmo `event_id`)
- [ ] Valores em texto decimal + moeda; celular com `+` e código do país
- [ ] `occurred_at` com fuso
- [ ] Reenvio só em `5xx`/`429`/rede, com espera crescente
- [ ] Testado em **Integrações → Testar conexão** e conferido no **Log de eventos**
