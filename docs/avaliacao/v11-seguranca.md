# V1.1 — Avaliação de segurança (A1)

> 23/11/2026 · `wip/fase-1` em `e8624bd` (migrações 0013–0015). Método: worktree `/tmp/a1-v11`, banco `crm_a1v11`, Redis db 9, API viva (porta 4097; uma segunda na 4096 com SMTP real), 2 tenants (A e B) com seed. Ataques por HTTP, injeção de eventos na fila `wa-events` (papel do gateway) e SQL como superusuário só para ler. Nada foi editado no código; tudo removido no fim.
> Limites: gateway e Graph API reais não foram exercitados (conta real exige licença; a BM só foi testada simulada); `NODE_ENV=production` não foi usado (as checagens de DNS do SMTP foram avaliadas por leitura).

## Veredito: **APROVADO COM RESSALVAS para seguir em desenvolvimento; REPROVADO para operar multi-tenant/revenda até corrigir V11-1**

A API pública do site, os links de e-mail, o isolamento entre tenants (BMs, modelos, campanhas, relatórios, canais) e as supressões se seguraram. O problema sério é a carteira de créditos.

| Severidade | Qtde |
|---|---|
| CRÍTICO | 0 |
| ALTO | 1 |
| MÉDIO | 4 |
| BAIXO | 5 |

## ALTO

### V11-1 · Carteira: qualquer dono de tenant recarrega o próprio saldo e lê a carteira de outros tenants
- **Onde:** `apps/api/src/whatsapp/wallet.service.ts:33-37` (`assertAdmin`: sem `WALLET_VENDOR_TENANT_ID` basta ser `owner` do próprio tenant; `install.sh`/compose não definem a variável) e `cost.controller.ts:81-109` (`/vendor/wallets/:tenantId*` aceita qualquer `tenantId` e abre a transação nele).
- **Reproduzir:** dono do Tenant B: `POST /wa/wallet/topup {"amountUsd":1000000}` → 200, saldo 1.000.000; `PUT /wa/wallet/config {"enabled":true,"multiplier":0}` → 200 (mensagens a custo zero); `GET /vendor/wallets/<tenant A>` → **200 com saldo, preço e ledger do tenant A** (notas, nomes de quem recarregou). `POST/PUT` do mesmo caminho em A deram 500, só porque o `audit.log` usa o tenant do atacante e a RLS recusa (proteção acidental, não desenho).
- **Correção:** falha fechada: sem `WALLET_VENDOR_TENANT_ID` a recarga/config só vale para a instalação do vendedor (ou fica desligada); o instalador grava a variável. Em `/vendor/wallets/:tenantId*` exigir o tenant vendedor antes de abrir a transação. Teste: dono de tenant ≠ vendedor → 403 em todas as rotas de recarga/config/vendor.

## MÉDIO

### V11-2 · Robô de primeira resposta cria jogadores esqueleto e respostas sem limite
- **Onde:** `whatsapp/free-windows.service.ts:152-167` (`botPlan`), chamado em `wa-events.service.ts` (`message.inbound`).
- **Reproduzir:** 300 eventos `message.inbound` de 300 números distintos → 300 jogadores `incomplete` e 300 respostas `despachada`. Sem teto por hora/dia nem por casa.
- **Impacto:** polui o CRM, consome cota de jogadores (limite do teste), gera rajada de saída e risco à qualidade do número.
- **Correção:** teto de contatos novos e de respostas do robô por casa/hora (ex. 200/h, configurável), alerta e pausa automática ao estourar.

### V11-3 · Sequestro de contato pelo celular (adoção do esqueleto no cadastro)
- **Onde:** `engine/processor.service.ts:141-147` (`ensurePlayer`: cadastro com o mesmo celular "adota" o contato `wa:%`).
- **Reproduzir:** número +5599900000005 escreve no WhatsApp (vira esqueleto com conversa). Depois o site da casa envia `cadastro` de `atacante-1` com `phone` = esse número, `ref_id: INF-0042`, `marketing_consent.whatsapp: true` → a conversa e o histórico passam ao `atacante-1`, a origem vira o influenciador INF-0042 e o consentimento fica `true`.
- **Impacto:** quem digita o celular de outra pessoa no cadastro (sem verificação por SMS) herda a conversa dela, desvia comissão (CPA/NGR do 提成) e grava consentimento que o dono do número não deu.
- **Correção:** adotar só quando o evento trouxer `phone_verified: true` (contrato novo); ao adotar, manter a origem do esqueleto e não aceitar consentimento do payload; registrar a adoção na auditoria.

### V11-4 · SMTP da casa: SSRF cego e bloqueio de rede interna incompleto
- **Onde:** `channels/channels.service.ts:146-155` (`isPrivateHost`) e `265-270` (`putEmail`); resposta de erro em `300-318`.
- **Reproduzir:** `PUT .../channels/email {"mode":"brand","host":"127.1","port":6379}` → 200 (fora de produção não há resolução) e `POST .../email/test` revela a porta: fechada = `connect ECONNREFUSED` em 8 ms; aberta = 30 s `Greeting never received`. Também aceitos: `localhost.`, `2130706433`, `100.100.100.200`, `100.64.0.1`, `192.0.0.192`. Em produção a resolução bloqueia decimal/`127.1`, mas faltam 100.64.0.0/10 (inclui metadados da Alibaba), 192.0.0.0/24, 168.63.129.16 (Azure), só o 1º registro A é conferido e a checagem é feita uma vez (rebinding entre salvar e enviar).
- **Correção:** resolver e validar TODOS os endereços no momento da conexão (hook `lookup` do socket do nodemailer), com lista de bloqueio completa (RFC 6890 + IPv4-mapeado), restringir portas a 25/465/587/2525 e devolver erro genérico.

### V11-5 · Web Push sem teto de inscrições por jogador
- **Onde:** `channels.service.ts:715-733` (insert) e `631-650` (envio em série, timeout 15 s por inscrição).
- **Reproduzir:** 101 endpoints distintos para um jogador (120 req/min por chave+IP, 7 dias de token = ~17 mil/dia).
- **Impacto:** o despacho do tenant fica preso em saídas seriais; armazenamento cresce.
- **Correção:** máximo 10 inscrições por jogador (descarta a mais antiga) e envio com concorrência limitada.

## BAIXO
- **V11-6** Rate limit do site é um `Map` em memória por chave+IP (`channels.service.ts:685-697`): chaves aleatórias nunca batem no limite (400 req em 0,7 s, cada uma consulta o banco) e o mapa se zera aos 20 mil. O `ThrottlerGuard` global (1200/min/IP) é a única barreira. Correção: limitar por IP antes da consulta e usar Redis.
- **V11-7** `sendTest` (`:300`) envia a qualquer destinatário e, no modo "instância", o `fromEmail` da casa é livre (`fromHeader` `:288`): relé com remetente forjado pelo SMTP do vendedor. Limitar destinatário ao e-mail do usuário e fixar o remetente da instância.
- **V11-8** Token do jogador vale até 7 dias, sem revogação/`jti`; só a rotação da chave da casa o invalida. Reduzir o TTL máximo para 24 h e documentar.
- **V11-9** `wallet.adjust` usa `greatest(0, …)` (`wallet.service.ts:133`): débito extra do custo real é perdoado em silêncio quando falta saldo. Registrar a diferença como dívida.
- **V11-10** `siteSubscribe` (`:727`) reatribui no conflito um endpoint já inscrito ao jogador do token. Exige conhecer o endpoint (segredo do aparelho); manter o dono original no conflito.

## O que foi atacado e se segurou
- **API pública do site:** token forjado, payload trocado com a mesma assinatura, `alg none`, expirado, TTL longo, HMAC com a chave pública, `p` como array, token de outra casa/tenant (todos 401); id de jogador de outro tenant assinado com a chave A → 404; corpo de 300 KB → 413; `text/plain` → 400; CORS `*` sem credenciais e `/auth/me` sem CORS; endpoints de push com host falso, IP, `http`, usuário na URL → 400.
- **E-mail:** token adulterado/de outra finalidade/de outro jogador/longo → 404; 200 assinaturas aleatórias → 0 acertos; GET do descadastro não descadastra; XSS no token escapado; `/r/*` só redireciona para domínios permitidos da casa; nome do jogador escapado no HTML e assunto sem quebra de linha.
- **Pop-up e SDK:** conteúdo vai por `textContent`; o link é sempre o curto `/r/<código>`.
- **Isolamento:** o tenant B recebeu 404 em BM (get/patch/sync/preço/painel/modelos/apagar), canais, modelos de e-mail, campanhas, relatórios, janelas grátis, robô e modo somente grátis do tenant A. O agente leva 403 em BM, canais e carteira. (Obs.: o agente lê a lista de modelos de e-mail, igual aos modelos do WhatsApp.)
- **Segredos:** senha SMTP, token de BM e chave privada VAPID só aparecem criptografados no banco; não vão para respostas (`hasPassword`, `hasAccessToken`), auditoria ou logs.
- **Supressões:** autoexcluído, menor de idade e opt-out de canal suprimem pop-up/e-mail/push também depois de enfileirar (reconferência no despacho); o descadastro de e-mail cancela a fila.
- **Carteira:** débito condicional (nunca negativo) e índice único (mensagem, tipo) impedem débito duplo.
- **Graph API:** host fixo, `wabaId`/`phoneNumberId` só dígitos, versão por regex, token em cabeçalho.

## Pendências de teste
Gateway real/Graph API, produção (`NODE_ENV=production`) e a ordem de proxy confiável (`TRUST_PROXY`) não foram exercitados.
