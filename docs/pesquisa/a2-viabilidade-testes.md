# A2 — Viabilidade técnica, contrato de eventos, modelo de dados e testes

> Agente A2 (QA Funcional) · 18/11/2026 · Base: plano v4 + relatórios B1, B2, B3
> Stack avaliada: Docker Compose num VPS com Cloudflare Tunnel na frente · Next.js (painel) · NestJS (API) · PostgreSQL · Redis/BullMQ · gateway próprio de WhatsApp (Cloud API + QR Code)

---

## 0. Veredito rápido

- **Viável na stack proposta.** Nenhuma funcionalidade levantada exige tecnologia fora dela. A arquitetura híbrida do B3 (Docker + Tunnel) é a certa: aprovada.
- **O ponto que decide o sucesso é o contrato de eventos.** Quase todas as ideias novas (2º depósito, monitor de pagamentos, custo de bônus, fila de saque, comissão por NGR, chargeback) dependem de a casa mandar eventos que o v4 não pedia. Por isso o contrato v1 (seção 2) já nasce com eles, mas **só o mínimo é obrigatório**; o resto é opcional e cada painel mostra "sem dados — a casa não envia o evento X" em vez de quebrar.
- **Três riscos técnicos reais:**
  1. **Gateway de WhatsApp por QR Code**: instável por natureza (sessão cai, reconexão, possível banimento). Precisa de isolamento (processo próprio), sessão persistida e criptografada, e a **licença do Baileys confirmada antes de embutir**. Evolution API **reprovada** para embutir (condições de marca conflitam com white-label).
  2. **Volume de eventos** (milhões, várias casas): tabela de eventos particionada por mês e agregados por jogador calculados na ingestão (não em consulta).
  3. **Isolamento entre casas e entre donos**: toda tabela com `tenant_id` (dono) e `brand_id` (casa) + Row-Level Security no Postgres. A "identidade entre casas" só cruza casas do **mesmo** tenant.
- **Corte de escopo recomendado**: as funcionalidades marcadas **P2** abaixo ficam para depois da 1ª venda. As **P0** formam o produto mínimo vendável; as **P1** formam a demo "uau".

---

## 1. Avaliação por funcionalidade

Legenda — **Esforço**: P (≤3 dias), M (1–2 semanas), G (3+ semanas) · **Sim.** = testável com o simulador · **Prior.**: P0 (mínimo vendável), P1 (demo forte), P2 (depois).

### 1.1 Fundação

| Funcionalidade | Esf. | Dados da casa | Sim. | Riscos técnicos | Prior. |
|---|---|---|---|---|---|
| Multitenant (dono → casas), RLS | M | — | Sim | Vazamento entre casas se faltar `brand_id` numa query; mitigar com RLS + teste automático de isolamento | P0 |
| Login, papéis, 2FA, log de auditoria | M | — | Sim | — | P0 |
| Lista de IPs permitidos para login | P | — | Sim | Atrás do Tunnel o IP real vem no header `CF-Connecting-IP`; ler dele, não do socket | P1 |
| 3 idiomas (pt/en/zh) | M | — | Sim | Fontes condensadas sem chinês → fallback Noto Sans SC; textos longos em pt quebram layout | P0 |
| White-label (nome, logo, cores, domínio) | P | — | Sim | — | P0 |
| Chaves de API + webhook + HMAC | M | — | Sim | Rotação de chave sem derrubar a casa: aceitar 2 chaves ativas por um período | P0 |
| Mapeamento visual de campos | G | Exemplo de JSON da casa | Sim | Transformações (centavos, datas, status) precisam de linguagem restrita e segura — **nada de `eval`**; usar JSONata ou mapeamento declarativo | P1 |
| Busca na API da casa (pull) | G | Endpoints da casa | Parcial (simulador expõe API falsa) | Paginação/limites variam por casa; incremental por cursor | P2 |
| Importação CSV/Excel | M | Arquivo | Sim | Arquivos grandes → processar em fila | P1 |
| Log de eventos + reprocessamento | M | — | Sim | — | P0 |
| Monitor "casa parou de enviar" | P | Volume normal de eventos | Sim | Falso alarme de madrugada: comparar com a mesma hora da semana anterior | P1 |
| Multimoeda + conversão | M | `moeda` | Sim | Cotação: guardar valor original + taxa usada no dia; nunca recalcular histórico | P0 |
| Clonar casa | P | — | Sim | Não copiar chaves, números de WhatsApp nem Pixel | P1 |
| Visão consolidada do dono | M | — | Sim | Depende da conversão de moeda | P1 |
| Script de rastreio (UTM, fbp/fbc, ref) | M | Casa instala o script e repassa os valores no `cadastro` | Parcial | Bloqueadores de anúncio; cookies de terceiros. Script grava em cookie 1st-party e a casa repassa no evento | P1 |
| Instalador Docker + Tunnel embutido | M | — | Sim | Testar em VPS limpo (Ubuntu 22/24) a cada release | P0 |
| Backup diário (local + R2 opcional) | P | — | Sim | Testar restauração, não só backup | P1 |

### 1.2 CRM e inteligência

| Funcionalidade | Esf. | Dados da casa | Sim. | Riscos técnicos | Prior. |
|---|---|---|---|---|---|
| Kanban por temperatura em tempo real | G | `cadastro`, `deposito` | Sim | Bases de 100k+ jogadores: virtualização e paginação por coluna; WebSocket com reconexão; temperatura recalculada por job (dias passam sem evento) | P0 |
| Regras de temperatura editáveis | M | — | Sim | Mudar a regra recalcula toda a base → job em lote, não síncrono | P0 |
| Métricas de tempo (até depositar, depositando, sem depositar) | P | `cadastro`, `deposito` | Sim | Fuso: armazenar UTC, exibir no fuso da casa | P0 |
| Ritmo pessoal / jogador atrasado | M | ≥3 depósitos do jogador | Sim | Jogadores com poucos depósitos: não calcular (mostrar "dados insuficientes") | P1 |
| Score de risco de saída / sinais de esfriamento | M | `login`, `aposta`/resumo diário, saques | Sim | Sem logins/apostas o score fica só com depósitos: degradar com aviso | P1 |
| Ficha do jogador + linha do tempo | M | Todos | Sim | — | P0 |
| Tempo na coluna, ações em massa, busca global (Ctrl+K) | M | — | Sim | Busca global precisa de índice (pg_trgm) | P1 |
| Visões salvas, agrupar por faixa | P | — | Sim | — | P1 |
| Linha do tempo animada | P | — | Sim | — | P2 |
| Exportação 1 clique | P | — | Sim | Exportações grandes em fila + link de download expirável | P0 |
| Catálogo de bônus | P | — | Sim | — | P0 |
| Etiqueta "caçador de bônus" | P | `deposito.bonus_id` ou `bonus_concedido` | Sim | — | P1 |
| Perfil de jogo (esporte/cassino/crash) | P | `aposta` ou resumo diário com `categoria` | Sim | — | P1 |
| Selo de valor (Bronze→Diamante) | P | `deposito` | Sim | — | P0 |

### 1.3 Pagamentos, bônus e risco

| Funcionalidade | Esf. | Dados da casa | Sim. | Riscos técnicos | Prior. |
|---|---|---|---|---|---|
| Recuperação de depósito não concluído | M | `deposito_iniciado` + `deposito`/`deposito_falhou` com o mesmo `transacao_id` | Sim | Corrida: depósito confirmado chega 1s depois do disparo → atraso mínimo + checagem antes de enviar | P0 |
| Recusado × abandonado | P | `deposito_falhou.motivo` | Sim | — | P1 |
| Monitor de pagamentos por método/gateway | M | `metodo`, `gateway` nos eventos de depósito | Sim | Baseline por hora precisa de ~2 semanas de histórico | P1 |
| SLA de saque / alerta de VIP | P | `saque_solicitado`, `saque_pago` | Sim | — | P1 |
| Fila de revisão de saque (sinais de abuso) | M | `bonus_*`, `saque_solicitado`, `device_id` | Sim | Só alerta; nunca bloquear saque (decisão da casa) | P1 |
| Termômetro de custo de bônus | M | `bonus_concedido` (valor), GGR (resumo diário de apostas) | Sim | Sem GGR o termômetro usa "custo / depósitos" com aviso | P1 |
| Índice de dependência de bônus | P | `deposito.bonus_id` | Sim | — | P2 |
| Painel de chargeback | P | `chargeback` | Sim | — | P2 |
| Antifraude multicontas | M | `device_id`, `ip`, `documento_hash`, celular | Sim | Celular compartilhado em família → falso positivo; só alerta | P1 |
| Trava de risco (jogo responsável) | M | `deposito`, `aposta` | Sim | Regras configuráveis, padrão conservador | P1 |
| Autoexclusão bloqueia disparos | P | `autoexclusao` | Sim | Precisa ser checada **no momento do envio**, não só ao agendar | P0 |
| Reclamação aberta pausa régua | P | `ticket_aberto`/`ticket_resolvido` ou marcação manual | Sim | — | P2 |

### 1.4 WhatsApp e régua

| Funcionalidade | Esf. | Dados da casa | Sim. | Riscos técnicos | Prior. |
|---|---|---|---|---|---|
| Gateway Cloud API (multi-número) | G | — | Simulado (mock da Meta) | Templates precisam de aprovação da Meta; webhooks de status; limites por portfólio | P0 |
| Gateway QR Code (Baileys) | G | — | Simulado | Sessão cai/reconecta; memória; licença **a confirmar**; processo isolado com restart automático | P0 |
| Distribuição entre números + limites | M | — | Sim | Garantir que o mesmo jogador fale sempre pelo mesmo número (afinidade) | P0 |
| Saúde dos números + medidor de limite oficial | M | — | Simulado | — | P1 |
| Templates com variáveis e mídia | M | — | Sim | Mídia: armazenar em disco/R2 | P0 |
| Link rastreável | P | — | Sim | Domínio de redirecionamento do cliente | P1 |
| Caixa de entrada multiatendente | G | — | Simulado | Volume e ordenação; mídia recebida | P1 |
| Opt-out automático | P | — | Sim | Palavras nos idiomas de todos os países (configurável) | P0 |
| Régua automática por temperatura/eventos | G | Eventos | Sim | Idempotência do disparo (nunca mandar 2x); "horário de silêncio" no fuso **do jogador/casa** | P0 |
| Biblioteca de réguas prontas | P | — | Sim | — | P1 |
| Horário inteligente | M | Histórico de depósitos | Sim | — | P2 |
| Detector de conflito de campanha | M | — | Sim | — | P1 |
| Pausar tudo + versões da régua | M | — | Sim | Pausa precisa parar jobs já enfileirados | P1 |
| Grupo de controle / lucro incremental | M | `deposito` | Sim | Precisa de volume para significância; mostrar intervalo | P2 |
| Calculadora de custo (API oficial) | P | — | Sim | Tabela de preço muda por trimestre → arquivo editável | P2 |
| Click-to-WhatsApp (janela 7 dias) | M | Referral do webhook da Meta | Simulado | — | P2 |
| Teste A/B de mensagem | M | — | Sim | — | P2 |
| Relatório diário para o dono | P | — | Sim | — | P1 |

### 1.5 Meta

| Funcionalidade | Esf. | Dados da casa | Sim. | Riscos técnicos | Prior. |
|---|---|---|---|---|---|
| CAPI (CompleteRegistration, Purchase, FTD) | M | `cadastro` com fbp/fbc/ip/user_agent; `deposito` com `event_id` | Mock da Meta + teste com Test Event Code | Dedup com `event_id` se a casa também usar Pixel no navegador; fila com retentativa | P0 |
| Monitor de qualidade do Pixel | P | — | Sim | — | P1 |
| Ranking campanha/anúncio por depositante e valor 7/30/90 | M | UTM/campaign/ad_id no `cadastro` | Sim | — | P1 |
| ROAS com gasto da conta de anúncios (Marketing API) | G | Token da conta de anúncios | Não (mock) | Permissões e revisão de app da Meta | P2 |
| Públicos personalizados automáticos | M | — | Não (mock) | Políticas de apostas | P2 |

### 1.6 Influenciadores

| Funcionalidade | Esf. | Dados da casa | Sim. | Riscos técnicos | Prior. |
|---|---|---|---|---|---|
| Cadastro de influenciador, ID, links | P | — | Sim | — | P0 |
| Vínculo jogador ↔ influenciador por `ref_id` | P | `cadastro.ref_id` | Sim | `ref_id` desconhecido → criar influenciador "pendente" automaticamente | P0 |
| Painel por influenciador (cadastros, FTD, depósitos, Kanban filtrado) | M | — | Sim | — | P0 |
| Placar de qualidade (2º depósito, D7/D30, chargeback) | M | — | Sim | — | P1 |
| Motor de comissão (CPA, RevShare GGR/NGR, híbrido, carryover, mínimo garantido, baseline, carência, estorno) | G | GGR/NGR exige resumo de apostas e bônus | Sim | **Maior risco de regra de negócio**: cálculo precisa ser determinístico, reprocessável e auditável; fechar período = snapshot imutável | P1 |
| Fila de aprovação + extrato PDF | M | — | Sim | — | P1 |
| Portal do influenciador | M | — | Sim | Isolamento: vê só os próprios jogadores, celular mascarado | P1 |
| Hierarquia de subinfluenciadores / agentes (N níveis) | G | — | Sim | Árvore com ciclos proibidos; recálculo em cascata | P2 |
| Atribuição link + cupom + "como nos conheceu" + disputa | M | `cupom`, `como_conheceu` | Sim | — | P2 |
| Postback S2S de saída | P | — | Sim | — | P2 |
| Boas-vindas por influenciador | P | `ref_id` | Sim | — | P1 |

### 1.7 Dashboard e operação

| Funcionalidade | Esf. | Dados da casa | Sim. | Riscos técnicos | Prior. |
|---|---|---|---|---|---|
| Dashboard principal (cards, barras, rosca, funil) | M | — | Sim | Agregados pré-calculados por hora/dia | P0 |
| Painel do 2º depósito | P | `deposito` | Sim | — | P0 |
| Receita em risco | M | Histórico de depósitos | Sim | É **estimativa**: mostrar como tal | P1 |
| Fila do dia (briefing) | M | — | Sim | — | P1 |
| Concentração de receita + baleia esfriando | P | — | Sim | — | P1 |
| Carteira e SLA do gerente VIP | M | — | Simulado | — | P1 |
| Cohort D1/D7/D30/D90 | M | — | Sim | Materialized views atualizadas por job | P1 |
| Modo "Métricas chinesas" + cor configurável | P | 有效投注/杀率 exigem resumo de apostas | Sim | — | P1 |
| Identidade entre casas do mesmo dono | M | celular normalizado, `documento_hash`, `device_id` | Sim | Só dentro do tenant; normalização E.164 do celular | P1 |
| Campo de licença/países por casa (informativo) | P | — | Sim | — | P1 |

**Contagem**: P0 ≈ 33 itens (produto mínimo vendável), P1 ≈ 40 (demo forte), P2 ≈ 17.

---

## 2. Contrato de eventos v1 (casa → CRM)

### 2.1 Transporte
- `POST https://{dominio-do-crm}/api/v1/events` — aceita **1 evento ou lote de até 500** (`{"events": [...]}`).
- Cabeçalhos obrigatórios:
  - `X-Brand-Key: brk_live_xxx` (ID público da chave — identifica casa e tenant)
  - `X-Timestamp: 1795025000` (Unix, segundos; rejeita se > 5 min de diferença)
  - `X-Signature: sha256=<hex>` = HMAC-SHA256(segredo, `timestamp + "." + corpo_bruto`)
- Resposta `202 Accepted` com o resultado por evento: `accepted`, `duplicate` ou `rejected` (com motivo). Só `5xx` e `429` devem ser reenviados.
- Limite padrão: 100 requisições/s por chave (configurável).
- Versão: campo `schema_version: 1` no envelope; campos desconhecidos são **ignorados e guardados em `extra`** (não rejeitados).

### 2.2 Envelope comum (todos os eventos)

| Campo | Obrig. | Descrição |
|---|---|---|
| `event_id` | ✅ | ID único do evento na casa (string ≤ 128). Chave de deduplicação. Também usado como `event_id` na Meta |
| `type` | ✅ | Nome do evento (lista abaixo) |
| `occurred_at` | ✅ | Quando aconteceu na casa, ISO 8601 com fuso (`2026-11-18T14:05:00-03:00`) |
| `player_id` | ✅ | ID do jogador na casa (string). Único por casa |
| `schema_version` | — | Padrão 1 |
| `extra` | — | Objeto livre (guardado, não interpretado) |

Valores monetários: **string decimal** (`"150.00"`) + `currency` (ISO 4217 ou código cripto, ex.: `USDT`). Nunca float. Celular: E.164 (`+5511999998888`); se vier sem `+`, o CRM normaliza com o país da casa.

### 2.3 Eventos

| Evento | Obrigatórios (além do envelope) | Opcionais | Habilita |
|---|---|---|---|
| `cadastro` | — | `name`, `phone`, `email`, `country`, `language`, `currency`, `ref_id`, `coupon`, `how_found`, `utm_{source,medium,campaign,content,term}`, `ad_id`, `adset_id`, `campaign_id`, `fbp`, `fbc`, `fbclid`, `ip`, `user_agent`, `device_id`, `document_hash`, `birth_year`, `marketing_consent{whatsapp,email,sms}` | Kanban, influenciador, Meta, antifraude |
| `atualizacao_jogador` | — | qualquer campo de `cadastro` (substitui) | Correções de nome/celular/consentimento |
| `deposito_iniciado` | `transaction_id`, `amount`, `currency` | `method`, `gateway` | Recuperação de depósito |
| `deposito` (confirmado) | `transaction_id`, `amount`, `currency` | `method`, `gateway`, `bonus_id`, `is_first` (a casa pode informar; o CRM também calcula) | Temperatura, métricas, CAPI Purchase, comissão |
| `deposito_falhou` | `transaction_id`, `reason` (`recusado` \| `expirado` \| `cancelado` \| `outro`) | `amount`, `currency`, `method`, `gateway`, `detail` | Recusado × abandonado, monitor de pagamentos |
| `saque_solicitado` | `transaction_id`, `amount`, `currency` | `method` | SLA de saque, fila de revisão |
| `saque_pago` | `transaction_id` | `amount`, `currency` | SLA, régua "saque pago" |
| `saque_recusado` | `transaction_id` | `reason` | SLA |
| `bonus_concedido` | `bonus_grant_id`, `amount`, `currency` | `bonus_id` (do catálogo do CRM ou da casa), `type` | Custo de bônus, caçador de bônus |
| `bonus_cumprido` | `bonus_grant_id` | `converted_amount` | Fila de saque (sinal "saque < 72h após rollover") |
| `bonus_cancelado` | `bonus_grant_id` | `reason` | Custo de bônus |
| `resumo_apostas` (diário, **recomendado**) | `date` (AAAA-MM-DD no fuso da casa), `bets_count`, `stake`, `payout`, `currency` | `bonus_stake`, `by_category` (`[{category: "esporte"\|"cassino"\|"crash"\|"ao_vivo"\|"outro", stake, payout, bets_count}]`), `valid_stake` (有效投注) | GGR/NGR, perfil de jogo, comissão RevShare, métricas chinesas |
| `aposta` (individual, **opcional**) | `bet_id`, `stake`, `currency`, `category` | `payout`, `game_id` | Mesmo que o resumo, com mais detalhe (volume alto) |
| `login` | — | `ip`, `device_id`, `user_agent` | Sinais de esfriamento, antifraude |
| `autoexclusao` | `active` (bool) | `until`, `scope` | Bloqueio de disparos (**sempre respeitado**) |
| `kyc` | `status` (`pendente` \| `aprovado` \| `rejeitado`) | — | FTD qualificado, funil |
| `chargeback` | `transaction_id`, `amount`, `currency` | `reason` | Painel de chargeback, estorno de comissão |
| `ticket_aberto` | `ticket_id` | `subject` | Pausa de régua |
| `ticket_resolvido` | `ticket_id` | — | Retoma régua |

**Mínimo para funcionar (P0):** `cadastro` (com `phone`) e `deposito`. Recomendados: `deposito_iniciado`, `autoexclusao`, `resumo_apostas`. Todo o resto é opcional.

### 2.4 Exemplos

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

Resposta:
```json
{ "results": [
  { "event_id": "reg-88213", "status": "accepted" },
  { "event_id": "dep-551902", "status": "accepted" },
  { "event_id": "sum-u_88213-2026-11-18", "status": "accepted" }
] }
```

### 2.5 Idempotência
- Chave única: `(brand_id, event_id)`. Repetido → `duplicate`, sem efeito (retorna 202).
- Segunda proteção por negócio: `(brand_id, type, transaction_id)` para depósitos/saques e `(brand_id, player_id, date)` para `resumo_apostas`. Se o mesmo `transaction_id` chegar com outro `event_id`, o CRM trata como **correção** (último `occurred_at` vence) e registra no log.
- `resumo_apostas` reenviado para o mesmo dia **substitui** o anterior (permite a casa corrigir).

### 2.6 Eventos fora de ordem e atrasados
- O CRM ordena pela `occurred_at`, nunca pela ordem de chegada.
- **Jogador desconhecido** (ex.: `deposito` antes de `cadastro`): cria jogador "esqueleto" (sem nome/celular, marcado "incompleto") e completa quando o `cadastro` chegar.
- **Transações**: estado final por `transaction_id` segue a precedência `deposito` > `deposito_falhou` > `deposito_iniciado` (um "iniciado" atrasado não desfaz um confirmado); idem `saque_pago`/`saque_recusado` > `saque_solicitado`.
- **Recalcular derivados**: evento com `occurred_at` anterior ao último processado para aquele jogador dispara recálculo dos agregados do jogador (FTD, nº de depósitos, temperatura). Comissões de **período já fechado** não mudam: viram ajuste no período seguinte.
- Eventos com `occurred_at` > 10 min no futuro são rejeitados; com mais de 90 dias no passado são aceitos, mas **não disparam régua nem CAPI** (são histórico/importação).
- **Régua e CAPI só disparam para eventos "frescos"** (configurável, padrão: até 2h de atraso); evita mandar "seu depósito ficou pendente" com 3 dias de atraso.

---

## 3. Modelo de dados central (alto nível)

```
tenant (dono)
 ├── user (admin, gerente, atendente, gestor de influenciadores) ── user_role, audit_log, ip_allowlist
 ├── person (identidade entre casas: phone_e164, document_hash) ── só dentro do tenant
 └── brand (casa): moeda, fuso, idioma, país(es), licença (informativo), temperatura_rules
      ├── api_key (hash do segredo, status, último uso)
      ├── field_mapping (versão, regras declarativas)
      ├── event_raw (particionada por mês; event_id único por brand; payload jsonb; status de processamento)
      ├── player (player_id da casa, person_id, nome, phone, país, idioma, consentimentos,
      │           influencer_id, origem/UTM, ad ids, flags: autoexcluído, chargeback, caçador_bônus)
      │    ├── player_stats (agregados: ftd_at, n_depósitos, total_dep, total_saq, último_dep_at,
      │    │                 intervalo_médio, temperatura, temperatura_desde, score_risco, valor_selo)
      │    ├── transaction (depósito/saque: transaction_id, status, valor, moeda, valor_base, método, gateway, tempos)
      │    ├── bonus_grant (catálogo, valor, status)
      │    ├── bet_daily (data, categoria, stake, payout, ggr)
      │    ├── temperature_history
      │    ├── note, tag, task, assignment (atendente / gerente VIP)
      │    └── conversation → message (direção, status entregue/lido, número usado, template, mídia)
      ├── bonus_catalog
      ├── whatsapp_account (tipo: cloud | qr, status, limites, sessão criptografada)
      ├── template (idioma, variáveis, mídia, status de aprovação Meta)
      ├── journey (régua) → journey_version → journey_run (por jogador) → send_job
      ├── campaign → campaign_recipient (grupo controle/teste) → resultados
      ├── tracked_link → click
      ├── meta_pixel_config → capi_event_log
      ├── influencer (ref_id, parent_id para hierarquia, deal: CPA/RevShare/híbrido, baseline, carência)
      │    ├── influencer_link / coupon
      │    ├── commission_period (aberto/fechado, snapshot imutável) → commission_line (por jogador)
      │    └── payout (pendente → aprovado → pago)
      ├── fraud_signal (tipo, jogador, evidência, status)
      └── metrics_hourly / metrics_daily (agregados pré-calculados por casa, origem, influenciador)
fx_rate (data, moeda, taxa para moeda base do tenant)
```

Regras: toda tabela abaixo de `brand` tem `tenant_id` + `brand_id` com **RLS**; `event_raw` é a fonte da verdade (tudo pode ser reconstruído reprocessando); valores em `numeric(20,8)` + moeda + `valor_base` convertido no dia.

---

## 4. Roteiro de testes de ponta a ponta (simulador)

**Simulador** = serviço do compose que age como uma casa: gera jogadores com perfis (casual, caçador de bônus, VIP/baleia, fraude de influenciador, autoexcluído, "esfria e volta"), assina eventos com HMAC e tem **relógio acelerado** (1 dia simulado = 1 min) para testar temperatura e régua. Também simula a Meta (CAPI e webhooks do WhatsApp) e um gateway de WhatsApp falso.

### Fase 1 — Fundação
1. Criar tenant → casa → chave de API; simulador envia lote assinado → 202 `accepted`.
2. Assinatura errada, timestamp velho, chave revogada → rejeitados com motivo; nada gravado.
3. Mesmo `event_id` 2x → `duplicate`; nenhum efeito duplicado.
4. `deposito` antes de `cadastro` → jogador esqueleto → completo quando o cadastro chega.
5. Lote de 500 eventos e 100 req/s por 10 min → sem perda; latência de ingestão p95 < 2s.
6. Isolamento: usuário da casa A (e do tenant X) tenta ler jogador da casa B / tenant Y por API e por UI → 403/404. Teste automatizado em toda rota.
7. Trocar idioma pt/en/zh em todas as telas: nenhuma chave de tradução faltando (teste automatizado de chaves).
8. Instalação limpa num VPS: `docker compose up` + token do Tunnel → painel acessível em HTTPS; restaurar backup em outra máquina.
9. Clonar casa → nova casa sem chaves, números nem Pixel copiados.

### Fase 2 — CRM
1. Jogador cadastra → aparece em "Novo" em < 3s, sem recarregar a página.
2. Deposita → vai para Pegando fogo/Quente; métricas de tempo corretas (conferir contra o gabarito do simulador).
3. Relógio acelerado: 4, 8 e 31 dias sem depósito → Morno, Frio, Congelado nos momentos certos.
4. Editar regras de temperatura → base recalculada; contadores das colunas batem com a lista.
5. Kanban e Lista com o mesmo filtro → mesmo total.
6. Exportar coluna com 50k jogadores → arquivo completo, exportação registrada no log.
7. Multimoeda: casa BRL + casa USD → visão consolidada na moeda base com a cotação do dia.
8. Base com 200k jogadores → Kanban abre em < 2s (virtualização).

### Fase 3 — Influenciadores
1. Cadastros com `ref_id` → vínculo correto; `ref_id` desconhecido → influenciador "pendente".
2. Comissão CPA com baseline e carência: FTD abaixo do mínimo não conta; FTD válido fica "pendente" até N dias e depois "liberado".
3. Perfil "fraude de influenciador" (mesmo device, depósito mínimo e saque) → selo vermelho e estorno do CPA.
4. RevShare NGR com carryover: mês +10.000 e mês −4.000 → valores batem com o gabarito.
5. Fechar período → snapshot imutável; evento atrasado gera ajuste no período seguinte.
6. Portal do influenciador: vê só os próprios jogadores, celular mascarado.

### Fase 4 — WhatsApp e régua
1. Conectar número QR (simulado) e Cloud API (mock) → status "conectado".
2. Régua "depósito iniciado e não pago": `deposito_iniciado` sem confirmação em 10 min → mensagem enviada 1x; se o `deposito` chegar antes → nada enviado.
3. Mudança para Morno → mensagem da régua Morno com variáveis preenchidas.
4. Jogador autoexcluído ou com opt-out ("SAIR") → nunca recebe, mesmo com job já enfileirado.
5. Horário de silêncio no fuso da casa (casa em Manila × casa em São Paulo).
6. Distribuição: 3 números, limite 100/dia cada, 450 envios → 300 enviados, 150 reagendados; afinidade jogador ↔ número mantida.
7. Número QR cai no meio do envio → mensagens pendentes vão para outro número ou aguardam; alerta de saúde disparado; nenhum envio duplicado.
8. "Pausar tudo" → nenhum envio após o clique, inclusive jobs já na fila.
9. Resposta do jogador → aparece na caixa de entrada e na ficha.
10. Link rastreável clicado → card mostra "clicou"; depósito em seguida → campanha → dinheiro.

### Fase 5 — Meta e dashboard
1. `cadastro` → `CompleteRegistration`; 1º `deposito` → `Purchase` + `FTD` com valor/moeda e `event_id` igual ao da casa (validar no mock e com Test Event Code real da Meta).
2. Falha da Meta (500) → retentativa com backoff; nunca duplicar.
3. Evento histórico/importado → **não** vai para a CAPI.
4. Dashboard: totais do dia batem com a soma do gabarito do simulador (depósitos, FTDs, cadastros, recuperados).
5. Painel do 2º depósito e cohort D1/D7/D30 conferidos contra o gabarito.

### Fase 6 — Proteção e risco
1. Atendente não vê celular completo em nenhuma tela, exportação nem API.
2. Atendente tenta exportar → bloqueado; admin exporta → log + alerta ao dono.
3. Login de IP fora da lista → bloqueado.
4. Multicontas (mesmo device/documento) → sinal de fraude; identidade entre casas do mesmo tenant aparece; entre tenants diferentes **não**.
5. Trava de risco (3+ depósitos no dia) → jogador sai das réguas promocionais e gera tarefa.
6. Fila de revisão de saque: perfil "abuso de bônus" → alerta antes do saque.

### Fase 7 — Empacotamento
1. Instalação do zero seguindo só o manual (em cada idioma) por alguém que não participou do desenvolvimento.
2. Atualização de versão com migração de banco sem perda de dados.
3. Demo online com reset diário funcionando.

---

## 5. Recomendações ao diretor

1. **Congelar o contrato v1 na Fase 1** e publicar a documentação dele no painel antes de qualquer tela; é o que os devs das casas vão usar.
2. **Simulador primeiro**: ele é ao mesmo tempo ferramenta de teste, gabarito de cálculo e demo de venda. Deve gerar um "gabarito" (valores esperados) para os testes automáticos.
3. **Gateway de WhatsApp como serviço separado** no compose (pode reiniciar sem derrubar a API); bloquear a decisão de embutir Baileys até confirmar a licença; não usar Evolution API.
4. **Motor de comissão com testes de gabarito** (tabela de casos com resultado esperado) antes de qualquer tela.
5. **Escopo**: entregar P0 primeiro (Fases 1, 2, parte da 4 e 5), depois P1 para a demo forte; P2 só após feedback dos compradores.
