# Fase 2 — Avaliação de segurança do gateway de WhatsApp (A1) — **parcial**

> 18/11/2026 · Escopo pedido: verificação de assinatura do webhook da Meta, armazenamento de tokens e sessões, regras de opt-in/opt-out/silêncio/limite, isolamento de licença do plugin, ausência de recursos de evasão de banimento.
> **Estado do código no momento da revisão:** `apps/whatsapp-gateway/src` tem `contract.ts`, `policy.ts`, `store.ts`, `crypto.ts`, `time.ts`, `providers/{cloud,simulated,types}.ts` (1.187 linhas). **Ainda não existem:** `main.ts`/dispatcher (quem escolhe o número e aplica limites), o servidor HTTP do webhook da Meta, testes e a pasta `plugins/whatsapp-qr`. Avaliei o que existe e deixei a lista do que preciso conferir quando o resto chegar (seção 4).

## Veredito: **PARCIAL — sem bloqueio no que existe; 4 ajustes MÉDIO antes de ligar envios reais**

O desenho está certo: regras obrigatórias em funções puras, pessoa identificada por HMAC (celular nunca em claro no Redis), tokens criptografados, assinatura da Meta conferida com comparação em tempo constante, restrição de número leva a **pausa** (não a troca de número), plugins como serviços separados. **Nenhum recurso de evasão de banimento** no código atual. Os ajustes abaixo fecham brechas pelas quais as proteções obrigatórias podem ser desligadas ou contornadas.

| Severidade | Qtde |
|---|---|
| CRÍTICO | 0 |
| ALTO | 0 |
| MÉDIO | 4 |
| BAIXO | 5 |

---

## 1. MÉDIO

### G-1 · A casa consegue desligar proteções que deveriam ser obrigatórias
- **Onde:** `contract.ts` `brandPolicySchema` (aceita `quietStartHour === quietEndHour` e `optOutKeywords: []`) + `time.ts:30` (`if (startHour === endHour) return false` = sem silêncio).
- **Como:** um comando `brand.policy` com `{ quietStartHour: 0, quietEndHour: 0, optOutKeywords: [] }` desliga o horário de silêncio e a detecção de "SAIR/STOP" — quem pedir para sair continua recebendo.
- **Por que importa:** o A1 definiu silêncio, opt-out e limite como **sempre ligados**; são eles que protegem o jogador e os números da casa (denúncia de spam é o que derruba número).
- **Correção:** palavras de saída = padrão **∪** personalizadas (personalizadas só acrescentam); janela de silêncio mínima (ex.: ≥ 8 h; a casa escolhe o início, não pode zerar); validar no schema e no `setPolicy`. Teste para cada caso.

### G-2 · Categoria "service" pula todas as regras e confia num campo que vem do pedido
- **Onde:** `policy.ts:34-39`. Para `category: "service"` não há checagem de menor, autoexcluído, trava de risco, opt-in, silêncio nem limite diário; basta `recipient.lastInboundAt` (enviado **pela API no pedido**) estar nas últimas 24 h.
- **Como:** um pedido de campanha marcado `service`, com `lastInboundAt` preenchido, passa por cima de tudo. O gateway já guarda o próprio horário da última mensagem recebida (`store.getLastInbound`), mas a política não usa.
- **Correção:**
  1. Usar **só** o `getLastInbound` do gateway (o que a Meta/plugin realmente entregou), nunca o valor do pedido.
  2. Recusar `service` com `campaignId`/`journeyRunId` ou com `message.kind = "template"`; exigir `agentUserId` (resposta de atendente).
  3. Mesmo em `service`, bloquear **menor**; para autoexcluído/trava de risco, permitir só texto de atendimento (sem mídia/link de depósito) e registrar.

### G-3 · O opt-out só existe no Redis do gateway
- **Onde:** `store.ts:180-185` (`wa:optout:<tenant>` no Redis); `recipientSchema` (`contract.ts`) não tem campo de opt-out vindo da API.
- **Risco:** se o volume do Redis for perdido, recriado ou trocado (reinstalação, migração de servidor, restauração de backup só do Postgres), **todos os pedidos de saída somem** e o marketing volta para quem pediu para parar — violação de consentimento e motivo clássico de banimento.
- **Correção:** a API grava o opt-out (evento `contact.opt_out`) no Postgres como fonte da verdade e manda `optedOutAt` em `recipient`; o gateway bloqueia se **qualquer um** dos dois disser opt-out; na subida, o gateway ressincroniza a lista com a API. O backup do Postgres passa a cobrir os opt-outs.

### G-4 · Criptografia do gateway diverge da API e reutiliza a chave mestra
- **Onde:** `crypto.ts:8-29` usa `APP_ENCRYPTION_KEY` **crua** e o formato `v1:base64(iv|tag|ct)`; a API (`apps/api/src/common/crypto.service.ts`) usa chaves **derivadas por HKDF** e o formato `v1.<iv>.<tag>.<ct>`. A "pimenta" do `personKey` é `sha256(chave‖rótulo)` feito à mão (`crypto.ts:37-39`).
- **Risco:** a mesma chave usada crua em um serviço e derivada no outro (sem separação de domínio); dois formatos chamados "v1" que não se leem — a API vai gravar token num formato que o gateway não abre (ou alguém "resolve" desligando a criptografia).
- **Correção:** um único módulo em `@crm/shared` usado pelos dois, com HKDF e contextos próprios (`crm:wa-secrets:v1`, `crm:wa-person:v1`) e identificador de chave no prefixo (permite rotação).

---

## 2. BAIXO

| # | Achado | Onde | Correção |
|---|---|---|---|
| G-5 | `isMinor` padrão `false`: idade desconhecida passa | `contract.ts` `recipientSchema` | API mandar `isMinor=true` quando a casa marcar idade não verificada; opção da casa "bloquear marketing sem idade confirmada" |
| G-6 | `phoneNumberId`, `wabaId` e `apiVersion` sem validação, interpolados no caminho da Graph API | `contract.ts` (`cloud`), `providers/cloud.ts:328,365,377,386` | `phoneNumberId`/`wabaId` só dígitos; `apiVersion` `^v\d+\.\d+$` (o host é fixo, então o risco é só chamar outro endpoint da Meta com o próprio token) |
| G-7 | `dailyLimit` por número até 1.000.000 para qualquer provedor | `contract.ts` `accountConfigSchema` | Teto por tipo: Cloud segue o tier da Meta; plugin QR com teto baixo (ex.: 250 padrão, máx. 1.000) — não para driblar a Meta, mas para limitar dano de uso como disparador em massa |
| G-8 | Webhook da Meta não tem carimbo de tempo na assinatura → reenvio de um POST antigo assinado é aceito | (servidor ainda não existe) | Deduplicar por `message.id` e por `(status.id, status)`; guardar por 7 dias |
| G-9 | Lista de palavras de saída tem termos amplos ("ALTO", "END", "CANCEL") e `matchKeyword` aceita a palavra dentro de mensagens de até 3 palavras ("don't stop") | `contract.ts`, `policy.ts:71-83` | Aceitável — erra para o lado seguro (bloqueia a mais). Só registrar o motivo para o atendente poder conferir |

---

## 3. Conferido e aprovado no que existe

- **Assinatura da Meta** (`crypto.ts:42-47`): `sha256=` + HMAC-SHA256 do **corpo bruto** com o segredo do app, comparação com `timingSafeEqual`, recusa cabeçalho ausente ou fora do formato.
- **Tokens:** `accessTokenEnc`/`appSecretEnc` só criptografados (AES-256-GCM) no contrato, na fila e no Redis; descriptografados só na hora da chamada à Meta; host da Graph API fixo; timeout de 20 s.
- **Privacidade no Redis:** pessoa = HMAC(tenant, celular) — opt-out, limite diário, número fixo por pessoa e última mensagem recebida nunca guardam o celular.
- **Opt-in:** palavras como "VOLTAR/START" geram só um **pedido** (`contact.opt_in_request`) — não reativam ninguém sozinhas.
- **Regras de marketing/utility:** menor → autoexcluído → trava de risco → opt-out → sem opt-in → casa pausada → silêncio no **fuso do jogador** (atravessa meia-noite corretamente) com adiar/descartar; limite por pessoa **somando as casas do dono** (`reservePersonDaily`, máx. 20/dia, padrão 2) e capacidade por número.
- **Idempotência:** `claimRequest` com `SET NX` (o mesmo `requestId` nunca sai duas vezes).
- **Restrição/banimento:** erros 131048, 368, 131031 e eventos `ACCOUNT_RESTRICTION`/`DISABLED_UPDATE` marcam o número como restrito/banido e a política `pauseMarketingOnRestriction` (padrão ligado) **pausa todo o marketing da casa** até um humano retomar.
- **Sem evasão de banimento:** não há rodízio de números para fugir de limite, troca automática do número que caiu, "aquecimento" de chip, variação de texto para driblar filtro, atrasos aleatórios para imitar humano, nem contorno de bloqueio. (O `jitter` em `providers/simulated.ts` só simula latência no modo demonstração.) O número fixo por pessoa (`sticky`) reduz, em vez de aumentar, o padrão de spam.
- **Plugins fora do núcleo:** provedor `plugin:<nome>` = serviço separado registrado por `WA_PLUGINS`; o pacote do gateway não depende de Baileys/libsignal (`package.json`: só `bullmq`, `ioredis`, `zod`, `@crm/shared`).

---

## 4. A conferir quando o resto do gateway chegar (checklist obrigatório)

**Servidor do webhook da Meta**
1. `GET` de verificação: comparar `hub.verify_token` em tempo constante; responder só `hub.challenge`.
2. `POST`: conferir `X-Hub-Signature-256` sobre o **corpo bruto antes** de qualquer parse; sem `META_APP_SECRET` (ou `appSecretEnc` da conta) → recusar tudo (falhar fechado). Limite de tamanho do corpo; responder 200 rápido e processar na fila; deduplicação (G-8).
3. Nunca registrar em log o celular, o texto da mensagem nem o corpo do webhook.

**Dispatcher (escolha do número e limites)**
4. Número restrito/banido: **não** redistribuir a fila daquela casa para outros números; não reatribuir o `sticky` de marketing para outro número por causa de restrição; só humano retoma.
5. Distribuição entre números **só por capacidade e por atendente** (regra do A1).
6. `requiresRiskAcceptance`: recusar `connect` **e** `send` de conta de plugin sem `riskAcceptance` válido; contas de plugin criadas **desligadas** por padrão.
7. Liberar a reserva do limite diário quando o envio falhar antes de sair (já existe `release*` — conferir o uso).
8. Testes de tabela cobrindo G-1, G-2 e G-3.

**Plugin `plugins/whatsapp-qr`**
9. Pacote e contêiner próprios, com `LICENSE` próprio; **nenhuma** importação dele (nem de `baileys`/`libsignal`) no núcleo — conferir com `pnpm why libsignal` em `apps/*` e `packages/*` (deve vir vazio).
10. Comunicação gateway ↔ plugin só na rede interna, autenticada (HMAC ou segredo compartilhado), sem porta publicada.
11. Sessão do WhatsApp (credenciais do pareamento) criptografada em disco com chave própria; apagar ao `account.logout`.
12. O QR Code não vai para log; expira rápido; só é entregue ao painel para quem tem `settings.manage`.
13. Nenhuma das funções cortadas pelo A1 (rodízio, troca automática de número, aquecimento, variação de texto, atrasos aleatórios).
