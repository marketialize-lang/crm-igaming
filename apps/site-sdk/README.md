# @crm/site-sdk — notificações web e pop-up no site da casa

Script leve (sem dependências) que o dev da casa coloca no site para o CRM falar com o jogador **sem custo de WhatsApp**:
**notificação web (Web Push)**, **pop-up no site** e **caixa de entrada**. O e-mail não precisa de nada no site (só o consentimento no cadastro).

Arquivos (rode `pnpm --filter @crm/site-sdk build` e publique o conteúdo de `dist/`):

| Arquivo | Onde publicar |
|---|---|
| `crm-site.js` | qualquer pasta do site (carregado com `<script>`) |
| `crm-site.d.ts` | tipagens opcionais para a integração com TypeScript |
| `crm-sw.js` | **na raiz do site** (`https://suacasa.com/crm-sw.js`): o escopo do service worker precisa cobrir todas as páginas |
| `sign-token.mjs` | só no **servidor** da casa (exemplo de como gerar o token do jogador) |

## Passo a passo

### 1. No painel do CRM (dono da instalação)
1. `Canais` da casa: ligue **Notificação web** e/ou **Pop-up** (`PUT /brands/:brandId/channels/push` e `/popup`, ou pela tela). As chaves VAPID da instalação são geradas sozinhas (ou use `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` no `.env`).
2. Pegue a **chave pública** (`X-Brand-Key`) e o **segredo** da chave de integração da casa (a mesma usada para enviar eventos). O segredo **nunca** vai para o navegador.
3. O CRM precisa estar em **HTTPS** e o proxy deve encaminhar `/api/*`, `/r/*` (links rastreados) e `/e/*` (descadastro e abertura de e-mail) para a API.
4. Em *Links permitidos* da casa, cadastre o domínio do site: os links das mensagens só levam a domínios permitidos.

### 2. No servidor da casa: gerar o token do jogador
Quando o jogador faz login/cadastro, o **servidor da casa** gera um token curto assinado com HMAC-SHA256 e o entrega à página:

```
payload = base64url( JSON{ "p": "<player_id>", "e": <expira em, segundos unix> } )
token   = payload + "." + base64url( HMAC_SHA256( segredo, "site-player.v1:" + chavePublica + ":" + payload ) )
```
- `player_id` = o **mesmo** `player_id` que a casa envia nos eventos ao CRM.
- Validade máxima de 24 horas (padrão da API, `SITE_TOKEN_TTL_SEC`; renove a cada login). Revogação: `POST /brands/:id/channels/site-tokens/:playerId/revoke` devolve a nova `version`; assine com ela (`signPlayerToken({ ..., version })`).
- O token só vale para a chave pública da casa. Token adulterado, vencido ou de outra casa recebe `401`.

Node: `import { signPlayerToken } from "./sign-token.mjs"; signPlayerToken({ secret, publicKey, playerId, ttlSeconds: 86400 })`. Para missões de segurança/contato, o servidor pode incluir comprovantes que ele próprio verificou: `missionClaims: ["secure_account", "email_verified", "phone_verified"]`. Nunca aceite esses valores diretamente do navegador; o CRM valida a assinatura do token.

PHP:
```php
$payload = rtrim(strtr(base64_encode(json_encode(['p' => (string)$playerId, 'e' => time() + 86400])), '+/', '-_'), '=');
$sig = rtrim(strtr(base64_encode(hash_hmac('sha256', "site-player.v1:$publicKey:$payload", $secret, true)), '+/', '-_'), '=');
$token = "$payload.$sig";
```
Python:
```python
import base64, hashlib, hmac, json, time
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
payload = b64(json.dumps({"p": str(player_id), "e": int(time.time()) + 86400}, separators=(",", ":")).encode())
token = payload + "." + b64(hmac.new(secret.encode(), f"site-player.v1:{public_key}:{payload}".encode(), hashlib.sha256).digest())
```

### 3. No site: incluir e iniciar
```html
<script src="/crm-site.js" defer></script>
<script>
  window.addEventListener("load", function () {
    CrmSite.init({
      apiUrl: "https://crm.suacasa.com/api/v1",
      brandKey: "<chave pública da casa>",
      playerToken: "<token gerado pelo servidor>",   // ou getPlayerToken: async () => fetch("/meu-endpoint-de-token").then(r => r.text())
      serviceWorkerPath: "/crm-sw.js"                // padrão
    });
  });
</script>
```
Sem jogador logado, **não chame** `init`. Ao sair da conta: `CrmSite.setPlayerToken(null)`.

### 4. Pedir permissão de notificação no momento certo
Chame **logo depois do cadastro concluído** (ou em um botão "Ativar avisos"), nunca ao abrir a página (navegadores penalizam e o jogador nega):

```js
// depois de o cadastro dar certo:
CrmSite.requestPush().then(function (status) { /* "subscribed" | "denied" | "dismissed" | "unsupported" | "disabled" | "failed" */ });
```
O SDK pede a permissão, registra o service worker, cria a inscrição e a envia ao CRM. Se o cadastro ainda estiver na fila do CRM (`player_not_found`), tenta de novo sozinho (2 s, 5 s, 10 s). Quem já deu permissão tem a inscrição renovada em silêncio a cada visita.

### 5. Pop-up
Com o canal ligado, o SDK busca a próxima mensagem pendente do jogador ao iniciar e quando a aba volta ao foco (`popupPollSeconds: 60` para consultar de minuto em minuto). O pop-up usa Shadow DOM (não quebra o CSS do site), mostra o título, o texto e o botão com o link rastreado, e registra **exibido** e **clicado**. Para desenhar o seu: `onPopup(msg, { shown, clicked })`.

### 6. Caixa de entrada no site
Coloque um container na página autenticada do jogador e renderize o widget. Ele mostra mensagens e ofertas não expiradas, indica lidas/não lidas, informa a validade e permite marcar uma mensagem como lida:

```html
<div id="crm-inbox"></div>
<script>
  CrmSite.init({ apiUrl: "https://crm.suacasa.com/api/v1", brandKey: "<chave pública>", getPlayerToken: getSignedPlayerToken, lang: "pt-BR" })
    .then(function () { return CrmSite.renderInbox("#crm-inbox"); });
</script>
```

O servidor da casa assina o token de jogador; o SDK usa o mesmo token HMAC já usado pelo pop-up e pelo Web Push. O conteúdo é montado com texto seguro dentro de Shadow DOM. A interface padrão está em pt-BR, inglês, chinês simplificado e espanhol. Para uma interface própria, use `await CrmSite.getInbox()` e `await CrmSite.markInboxRead(messageId)`. As tipagens ficam em `dist/crm-site.d.ts`.

### 7. Preferências do jogador
`CrmSite.optOut("webpush" | "popup" | "email" | "inbox")` (ex.: tela "minhas notificações"). Quem se inscrever de novo no navegador reativa o Web Push.

`await CrmSite.recommendedGames(5)` devolve a vitrine de jogos do jogador logado (`gameId`, `name`, `provider`, `rtp`, `creatorGame`, `label`): ranking por afinidade, RTP sempre exibido e selo "jogo do criador do CAIYUAN". O royalty nunca vai na resposta; autoexcluído, menor e jogador com trava de risco recebem lista vazia.

## Limites e cuidados
- Safari no iPhone só recebe Web Push com o site **instalado na tela inicial** (PWA).
- O jogador que negou a permissão não pode ser perguntado de novo pelo site (decisão do navegador).
- Inscrições expiradas (HTTP 404/410 do serviço de push) são removidas pelo CRM automaticamente.
- Pop-up só vai para quem foi visto no site nos últimos 30 dias; vale 72 h por padrão (`ttlHours`).
- E-mail: configure SPF, DKIM e DMARC do domínio remetente; "entregue" significa aceito pelo servidor SMTP (bounces dependem do provedor), e "aberto" depende de imagens (pode ser inflado por proteções de privacidade).

## API pública usada pelo SDK (para quem não usar o script)
Prefixo `/api/v1/public/site`, CORS aberto, sem cookie. Cabeçalhos: `X-Brand-Key: <chave pública>` e `Authorization: Bearer <token>` (exceto `config` e `track`).

| Rota | Corpo | Resposta |
|---|---|---|
| `GET /config` | — | `{ vapidPublicKey, push:{enabled}, popup:{enabled} }` |
| `POST /push/subscribe` | `{ subscription:{endpoint,keys:{p256dh,auth}}, userAgent?, language? }` | `201 { ok }` (`404 player_not_found`: tente de novo) |
| `POST /push/unsubscribe` | `{ endpoint }` | `{ ok, removed }` |
| `POST /optout` | `{ channel:"email"\|"webpush"\|"popup"\|"inbox" }` | `{ ok }` |
| `GET /popup/next` | — | `{ message: { id, title, body, url, lang, expiresAt, token } \| null }` |
| `GET /inbox` | — | `{ items: [{ id, title, body, isOffer, createdAt, expiresAt, readAt, isRead }] }` (itens expirados são omitidos) |
| `POST /inbox/:id/read` | `{}` | `{ ok: true, readAt }` |
| `GET /missions` | — | Missões ativas, progresso e grupo atribuído do jogador. |
| `POST /missions/:id/complete` | `{ readConfirmed?: true }` | Conclui a orientação de jogo responsável ou devolve bloqueio/atribuição de controle; a concessão é idempotente. |
| `GET /gamification` | — | Mecânicas elegíveis, progresso, saldo, ranking e probabilidades publicadas da roleta. |
| `POST /gamification/events` | `{ event, eventId, value?, seconds? }` | Registra evento idempotente; envie apenas fatos verificados pelo servidor da casa. Eventos de perda não são aceitos. |
| `POST /gamification/roulette/spin` | — | Sorteia um prêmio elegível dentro do orçamento e do limite diário. |
| `POST /gamification/shop/:itemId/buy` | — | Resgata um item com moedas, sujeito a estoque e teto por jogador. |
| `POST /gamification/gift` | `{ recipient, amount, idempotencyKey }` | Presente opcional entre contas elegíveis, apenas quando a casa o habilita. |

Para exibir as missões, coloque um container na página e chame `await CrmSite.renderMissions("#missoes")`. O widget mantém o estilo isolado; para criar a sua própria interface, use `await CrmSite.missions()` e `CrmSite.completeMission(id, { readConfirmed: true })` para a orientação de jogo responsável.

Para os widgets de gamificação, use `await CrmSite.renderGamification("#gamificacao")`. Ele mostra desafios e progresso, nível, saldo de moedas, ranking, probabilidades da roleta e loja. Também há `CrmSite.gamification()`, `CrmSite.trackGamificationEvent(event, eventId, value, seconds)`, `CrmSite.spinRoulette()` e `CrmSite.buyShopItem(id)`. O `eventId` é UUID idempotente gerado pelo servidor da casa. Não envie eventos fabricados no navegador nem dados de perdas.
| `POST /track` | `{ token, event:"shown"\|"clicked" }` (token da mensagem) | `{ ok }` |
