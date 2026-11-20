# Fase 3 — Avaliação de segurança (A1)

> 19–20/11/2026 · Código avaliado: `wip/fase-1` em `a9b6cca` (os achados foram encontrados em `ccbd888` e **todos reproduzidos de novo em `a9b6cca`**).
> Escopo: teste grátis multi-tenant (`/trial/*`, `/internal/trial/*`, trial-janitor, painel do vendedor), licença Ed25519, 2FA TOTP, WhatsApp na API (contas, modelos, conversas, QR via WS, opt-out), réguas/campanhas/links `/r/*`, equipes e transferência de carteira, influenciadores (acordos, extratos imutáveis, pagamentos), Pixel/CAPI, gateway (W-1) e revisão dos achados antigos.
> Método: cópia isolada (`git worktree` em `/tmp/a1-audit`), banco próprio `crm_a1`, Redis db 9, duas APIs vivas ao mesmo tempo (`hosted_trial` na 4099 e `self_hosted` na 4098). Ataques por HTTP/WS como cada papel, SQL direto como `crm_app` (sempre em transação revertida), gateway testado com o handler HTTP real. Tudo foi removido no fim (worktree, banco, Redis db 9, processos).
> Fora do escopo: a camada de dinheiro da Fase 4 (`apps/api/src/money/*`). Ela ainda não está ligada no `app.module` em `a9b6cca`, então não dá para alcançá-la pela API.

## Veredito: **REPROVADO para abrir o teste grátis ao público** — aprovado para seguir desenvolvendo

O isolamento por RLS continua firme. Nenhum tenant de teste viu dado de outro. As permissões por papel se seguram em todas as ~25 rotas sensíveis testadas, e QR e tokens não vazam. A licença não se forja nem se adultera. Mas há **1 achado ALTO** (painel do vendedor aberto a qualquer cliente comum da instância hospedada) e **10 MÉDIOS**. Os mais graves entre os médios: pagamento de comissão registrado em dobro por corrida, 2FA contornado pelo WebSocket, redirecionamento aberto no domínio do vendedor e extratos "imutáveis" que o `crm_app` ainda altera. As correções são pequenas e locais.

| Severidade | Qtde |
|---|---|
| CRÍTICO | 0 |
| ALTO | 1 |
| MÉDIO | 10 |
| BAIXO | 10 |

---

## ALTO

### F3-1 · Painel do vendedor ("Testes grátis") liberado para qualquer tenant que não seja de teste
- **Onde:** `apps/api/src/license/trial.service.ts:158-164` (`assertVendor`): o filtro por `TRIAL_VENDOR_TENANT_ID` (`config.ts:54`) só vale se a variável estiver preenchida. Ela vem vazia por padrão e nem `install.sh` nem o compose a definem. Sem ela, basta ser dono de um tenant com `plan = 'licensed'`.
- **Reproduzir** (instância `hosted_trial`, com o tenant "Tenant B" = cliente comum, criado pelo seed):
  - dono do Tenant B → `GET /vendor/trials` → **200**, com e-mail, empresa e contato de **todos** os interessados;
  - `GET /vendor/trials/leads.csv` → **200** (todos os leads);
  - `DELETE /vendor/trials/<tenant de outro interessado>` → **204**: o tenant de teste dele foi **apagado**;
  - `POST /vendor/trials/<t1>/extend {"days":60}` → **200** (teste estendido até 2027-01-26).
  - Os donos de tenants de teste recebem 403, como devem.
- **Quando acontece:** em qualquer instância hospedada com mais de um tenant não-teste: o tenant de demonstração do seed (`install.sh --seed-demo`, cuja senha sai no log), um tenant "convertido" (o próprio `license.service.ts` prevê "tenant convertido pelo vendedor na instância hospedada") ou um segundo tenant criado pelo vendedor.
- **Correção:** tornar `TRIAL_VENDOR_TENANT_ID` **obrigatória** em `hosted_trial`. Sem ela, o painel do vendedor fica desligado (falha fechada). O instalador grava o ID do tenant do vendedor no `--trial`. Melhor ainda: uma marca explícita `tenants.is_vendor` criada só pela migração/instalador. Teste: dono de tenant `licensed` ≠ vendedor → 403 em todas as rotas `/vendor/trials*`.

---

## MÉDIO

### F3-2 · Extrato aprovado ou pago várias vezes em paralelo (corrida no `transition`)
- **Onde:** `apps/api/src/influencers/commission.service.ts:397-401`. O código lê o extrato (`loadStatement`) **antes** do `select … for update` e confere o status lido antes do bloqueio, que já pode estar velho.
- **Reproduzir:** extrato `aprovado`; 4 `POST /commission/statements/:id/pay` em paralelo (dono + admin) → **200, 200, 200, 409**. O `history` passa a ter 3 entradas `aprovado→pago`, a auditoria registra 3 pagamentos (`ref-1/100`, `ref-2/200`, `ref-3/300`) e o campo `payment` fica só com o último. Em `a9b6cca`, 3 `approve` em paralelo → 200, 200, 200.
- **Impacto:** dois operadores pagam o mesmo influenciador. O extrato e a auditoria passam a não bater.
- **Correção:** fazer a transição atômica: `update commission_statements set status = $to … where id = $id and status = any($from) returning *`; se não houver linha, 409. Ou então ler com `for update` primeiro e só depois conferir. Teste de concorrência com `Promise.all`.

### F3-3 · Gatilhos de imutabilidade do extrato contornáveis pelo `crm_app`
- **Onde:** `apps/api/drizzle/0010_fase3.sql:144-165` (o gatilho só protege `snapshot/hash/next_state/total/period/influencer_id/closed_at/currency`) e `:237-240` (`INSERT, UPDATE` em `commission_statements`, `INSERT` em `commission_periods`).
- **Reproduzir** (`psql` como `crm_app`, `set_config('app.tenant_id', …)`, transação revertida):
  - `update commission_statements set status='pago', payment='{"amount":"99999.00"}', history='[]', number='FORJADO'` → **UPDATE 1** (histórico apagado, pagamento forjado, número trocado);
  - `insert into commission_periods (…'2026-08'…)` e `insert into commission_statements (… total 50000, status 'aprovado' …)` → **INSERT 1** (um período fechado e um extrato forjados, com data retroativa);
  - `DELETE`, `DISABLE TRIGGER` e `session_replication_role` → recusados (correto).
- **Impacto:** quem obtiver a credencial do `crm_app` ou execução na API reescreve extratos e pagamentos sem deixar rastro. O hash é SHA-256 puro do snapshot, então um extrato forjado passa no `/verify`.
- **Correção:** (a) o gatilho passa a impor a máquina de estados (`pendente→aprovado→pago`, `→contestado→pendente`), `history` só cresce (`NEW.history` começa por `OLD.history`), `payment/paid_at/approved_*/number/brand_id` não mudam depois de gravados; (b) revogar `INSERT` em `commission_statements` e `commission_periods` do `crm_app` e fechar períodos por uma função `SECURITY DEFINER` dedicada; (c) cada transição grava no `audit_log` pelo próprio gatilho; (d) opcional: encadear hash com o extrato anterior da casa.

### F3-4 · 2FA obrigatório e senha temporária contornados pelo WebSocket
- **Onde:** `apps/api/src/realtime/realtime.gateway.ts:38-54`. O `handleConnection` aceita qualquer sessão válida e não confere `twoFactorSetupRequired` nem `mustChangePassword`, que o `AuthGuard` aplica só no HTTP.
- **Reproduzir:** política "2FA obrigatório para dono e admin" ligada. Um admin sem 2FA recebe 403 `2fa_setup_required` no HTTP, mas conecta em `/ws` e recebe `event.ingested`, `player.created` (card com nome, celular mascarado e depósitos) e `metrics.updated`. O mesmo vale para um usuário com senha temporária que ainda não a trocou.
- **Impacto:** com só a senha (justamente o cenário que a política combate), o atacante acompanha o feed ao vivo.
- **Correção:** no `handleConnection`, recusar quando `s.user.twoFactorSetupRequired || s.user.mustChangePassword`. Revalidar a sessão a cada N minutos e ao mudar a política (ver B-4 antigo).

### F3-5 · Redirecionamento aberto no domínio do vendedor (`/r/*`) a partir de qualquer teste grátis
- **Onde:** `apps/api/src/links/links.service.ts:19` (`assertHttpUrl` aceita qualquer host http/https), usado por `influencers.service.ts` `addLink` (`baseUrl`) e pelos links de campanha. A rota pública é `redirect.controller.ts`.
- **Reproduzir:** um tenant de teste cria um influenciador e um link com `baseUrl: "https://login-banco.evil.example/entrar"` → `shortUrl` `https://<domínio do vendedor>/r/bMrfrcP` → `GET` → **302** para o site falso. Também aceita `http://169.254.169.254/…` e `https://evil.example\@casa.example/`. `javascript:` e `data:` são recusados (correto).
- **Impacto:** qualquer pessoa com um e-mail cria em 1 minuto links de phishing no domínio, no certificado e na reputação do vendedor (e da Cloudflare dele). Não é SSRF: o servidor nunca busca o destino (conferido).
- **Correção:** destino só dentro dos domínios da casa (`settings.influencers.siteUrl`, `websiteUrl` do Pixel, lista "domínios permitidos" por casa). Em `hosted_trial`, links só para esses domínios ou página intermediária "você está saindo para…". Recusar `http:` fora de `localhost`, IPs literais e credenciais na URL (`user@`).

### F3-6 · Enumeração e "reserva" de e-mails de outros tenants (agravamento do B-10)
- **Onde:** `apps/api/src/users/users.controller.ts:87-88`. O e-mail é único globalmente e a resposta diz "e-mail já cadastrado".
- **Reproduzir:** um tenant de teste chama `POST /users` com `owner@a.test` (vendedor) e com `t2@trialt2.example` (outro interessado) → **400 "e-mail já cadastrado"**; com um e-mail novo → **201**.
- **Impacto:** na instância hospedada, qualquer pessoa que se cadastre descobre quem mais testou (concorrentes) e os e-mails da equipe do vendedor. Também **reserva** o e-mail de um futuro cliente: quando ele tentar o teste, recebe "conta já existe".
- **Correção:** convite por e-mail (o usuário só existe depois de aceitar o link enviado ao próprio e-mail). Resposta genérica ("convite enviado"). Em `hosted_trial`, unicidade de e-mail só depois da confirmação.

### F3-7 · Limite de 5 tentativas do código do teste grátis furado por corrida
- **Onde:** `apps/api/src/license/signup.service.ts:170-174`. O código lê `attempts`, compara e só depois faz `attempts = attempts + 1`, sem bloqueio.
- **Reproduzir:** 60 `POST /trial/verify` errados em paralelo → **41 avaliados** (400) e 19 com 429. Deveriam ser no máximo 5.
- **Impacto:** com muitos IPs (o limite por IP é de 10/min), quem tenta adivinhar ganha ordens de grandeza a mais de chances por código e pode criar um teste com o e-mail de outra pessoa.
- **Correção:** `update signups set attempts = attempts + 1 where id = $1 and attempts < 5 returning attempts` **antes** de comparar o código; se não houver linha, 429.

### F3-8 · 2FA trocado sem a senha nem o código atual; sessões antigas sobrevivem ao 2FA
- **Onde:** `apps/api/src/auth/auth.service.ts:120-140` (`setup2fa`/`enable2fa`).
- **Reproduzir:** usuário com 2FA ligado e uma sessão (por exemplo, um cookie roubado). `POST /auth/2fa/setup` e depois `/auth/2fa/enable` com um código do **novo** segredo → **200** e 8 novos códigos de recuperação. O segredo antigo e os códigos antigos deixam de valer: o dono legítimo fica trancado fora e o atacante passa a controlar o 2FA. Além disso, ligar o 2FA não derruba as outras sessões.
- **Correção:** com 2FA já ligado, `setup`/`enable` exigem a senha e o código atual (o mesmo que o `disable` exige). Ao ligar ou trocar o 2FA, apagar as outras sessões e chamar `disconnectUser`. Auditar `auth.2fa_reset`.

### F3-9 · Mesmo `phoneNumberId` em dois tenants desvia as mensagens recebidas de um para o outro
- **Onde:** não há unicidade de `cloud->>'phoneNumberId'` em `wa_accounts` (`0004`/`0009`). No gateway, `apps/whatsapp-gateway/src/http.ts:151` monta `byPhoneId` e fica o último cadastrado.
- **Reproduzir:** a API aceitou uma 2ª conta Cloud com o mesmo `phoneNumberId` (**201**). No handler real do gateway (duas contas em tenants diferentes, ambas no `META_APP_SECRET` global), um webhook **legítimo** da Meta para o número do T1 resultou em `inbound → conta "cópia do T2" (tenant 22222222)`: a mensagem do jogador, com o celular, foi parar em outro tenant. Se o T2 usar `appSecretEnc` próprio, o W-1 recusa o lote inteiro, e o T1 perde as mensagens recebidas **e os opt-outs**.
- **Correção:** índice único global `(cloud->>'phoneNumberId') where provider='cloud' and removed_at is null` (vale mesmo com RLS; erro genérico "número já conectado"). O gateway recusa contas duplicadas no `account.upsert`. Hoje só o self-hosted com vários tenants ou os tenants licenciados da instância hospedada ficam expostos.

### F3-10 · Configuração do teste grátis não chega à API (`TRIAL_MODE`/`SMTP_*` × `DEPLOYMENT_MODE`/`SMTP_URL`)
- **Onde:** a API lê `DEPLOYMENT_MODE=hosted_trial` (`config.ts:34`) e `SMTP_URL` (`mail.service.ts:33`). O compose e o `install.sh --trial` só definem `TRIAL_MODE` (`docker-compose.yml:37`) e `SMTP_HOST/PORT/USER/PASSWORD/FROM` (`:43-48`). Nenhum arquivo de `infra/` ou `docs/` cita `DEPLOYMENT_MODE` nem `TRIAL_VENDOR_TENANT_ID`.
- **Impacto:** a instância de teste sobe como `self_hosted` (cadastro 404, plano "demo"). Hoje isso falha fechado, mas obriga um conserto manual às pressas, e esse conserto fica exatamente sem o `TRIAL_VENDOR_TENANT_ID` (F3-1). Em produção, o e-mail falha com 500 depois de gravar o cadastro.
- **Correção:** a API aceitar `TRIAL_MODE=1` como sinônimo e montar a URL SMTP a partir de `SMTP_*`, ou o compose passar as variáveis que a API lê. Na subida em `hosted_trial`, falhar se faltar SMTP ou `TRIAL_VENDOR_TENANT_ID`.

### F3-11 · `nodemailer` 7.0.13 com 20 advisories (5 altos), alcançável pelo cadastro público
- **Onde:** `apps/api/package.json:35`. Conferido com `pnpm audit --prod`: CRLF/SMTP injection, bypass de validação de domínio, backtracking quadrático no `addressparser` (GHSA-v53p-9fqp-m79j, GHSA-2x7j-588g-ccc2), CVE-2026-82659 e CVE-2026-82662. O destinatário vem do `POST /trial/signup` público.
- **Correção:** atualizar para `nodemailer` ≥ 10.1.4. Também continuam do W-3: `zod` 3.25.76 (CVE-2023-54404, alto) e `postcss` 8.4.31 dentro do `next` (só no build).

---

## BAIXO

| # | Achado | Onde | Reprodução | Correção |
|---|---|---|---|---|
| F3-12 | Reuso do mesmo código TOTP / de recuperação por corrida (ler `totp_last_step`/`totp_recovery` e atualizar depois, sem condição) | `auth.service.ts:95-117` | 5 logins em paralelo com o mesmo código → 4×200; o reuso sequencial é recusado (correto) | `update users set totp_last_step = $step where id = $id and (totp_last_step is null or totp_last_step < $step) returning 1`; `array_remove` com `where $h = any(totp_recovery) returning` |
| F3-13 | Oráculo de senha: senha certa sem código → `totp_required`; senha errada → `invalid_credentials` (a senha certa não conta como falha) | `auth.service.ts:99` | conferido | Contar como falha e responder igual, ou login em 2 passos com token de pré-autenticação |
| F3-14 | Um **admin** desliga a política "2FA obrigatório" do dono e depois desliga o próprio 2FA | `tenant-settings.controller.ts:34` | admin: `PATCH /tenant/settings {require2faForAdmins:false}` → 200; `/auth/2fa/disable` → 204 | Só o dono desliga a política; alerta `audit.alert` |
| F3-15 | Expiração da licença offline depende do relógio do motor: `DEMO_MODE`/`DEMO_CLOCK_*` valem mesmo com `NODE_ENV=production` (e o relógio do sistema pode ser voltado) | `clock.ts:21-27`, `license.service.ts:91` | `DEMO_MODE=1 DEMO_CLOCK_START=2026-05-01 DEMO_CLOCK_SPEED=0.000001` → licença vencida em 06/2026 fica `readOnly:false` e cria casa (201). Na prática a ingestão quebra (eventos "no futuro"), o que limita o abuso | Licença sempre no relógio real; marca d'água "maior data vista" gravada no banco (relógio voltou = somente leitura); ignorar `DEMO_*` em produção sem `DEMO_ALLOW=1` |
| F3-16 | Fora de produção, a licença com `installationId:"*"` e `LICENSE_PUBLIC_KEY` próprio são aceitas; a licença fica presa à linha `installation` do banco (clonar o banco = outra instalação com a mesma licença) | `license.service.ts`, `config.ts` | wildcard → 201 com `NODE_ENV≠production`; adulterada/forjada → 400 `bad_signature` (correto) | Só aceitar wildcard e override com uma flag de build do vendedor; documentar que a licença não impede a clonagem |
| F3-17 | Depois de "apagar" o teste, o cadastro guarda `data_enc` (formulário + hash da senha) e o IP; cadastros não verificados ficam para sempre | `0008_trial_operacao.sql:47` (`purge_trial`), `signups` | após o DELETE: `ip=198.51.100.7`, `data_enc` com 619 bytes | No purge/expiração: `data_enc = null, ip = null`; janitor apaga não verificados com mais de 30 dias |
| F3-18 | "1 teste por e-mail" contornado por aliases (`a+1@gmail.com`, `a.b@gmail.com`); o teto global de 50/dia pode ser esgotado por um só atacante (DoS do funil) | `signup.service.ts:116-133` | 3 aliases → 202 | Normalizar Gmail/Outlook (tirar `+…` e pontos); Turnstile no `/trial/signup`; teto por /24 e por ASN |
| F3-19 | Contato do influenciador descriptografado para `viewer`/`influencer_manager`/`manager`, sem auditoria | `influencers.service.ts:237` | `GET /influencers/:id` como viewer → `contact: "+5511988887777"` | Só com `influencers.manage` + auditoria, ou mascarar como o celular do jogador |
| F3-20 | Hash do IP do clique sem chave (`sha256(ip)` cortado): IPv4 se reverte por força bruta | `links.service.ts:62` | — | `crypto.lookupHash("ip:"+ip)` (HMAC), como em B-1 |
| F3-21 | Defesa em profundidade: o Express casa rotas sem diferenciar maiúsculas (`/api/v1/INTERNAL/trial/brands` → 200 com o token); o bloqueio de `/internal` depende só do proxy. `PlanGuard` usa regex sem âncora (`/\/trial\//`) | `license.controller.ts`, `plan.guard.ts:5` | conferido na API direta (o Caddy normaliza o caminho, então não é explorável atrás dele) | A API recusar `/internal/*` vindo de fora da rede interna (por IP de origem ou porta separada); regex ancoradas ao prefixo `/api/v1/` |

---

## Conferido e aprovado

- **Isolamento entre tenants e entre testes grátis:** casas, chaves, eventos, modelos, Pixel, campanhas, réguas, comissão e influenciadores de outro tenant → 404 / lista vazia. O teste nunca vê o vendedor e vice-versa (RLS). O teste expirado fica só leitura (403 `plan_read_only` em mutações, exportação liberada), as chaves são revogadas e o alimentador para de listá-lo. O `/internal/trial/*` sem token ou com token errado → 401.
- **Papéis:** `influencer_manager`, `manager`, `agent` e `viewer` → 403 para aprovar, pagar e fechar período, decidir fraude, ver o lote de pagamento, ver o celular completo, exportar jogadores, mexer no Pixel (GET/PUT/log), nas configurações do tenant, nos usuários, nas chaves e na transferência de carteira. Re-vincular jogador depois do 1º depósito → 409 para quem não é dono/admin. Acordo em período fechado → 409.
- **QR do WhatsApp:** só o gerente **da casa** recebeu (WS e HTTP). Atendente, viewer e influencer_manager → 403; gerente de outra casa → 404 e nenhum evento no WS. O QR fica no Redis só com TTL curto e nunca vai para log.
- **Tokens Meta/WhatsApp:** nunca voltam nas respostas (`hasAccessToken`/`hasAppSecret`). Zero ocorrências em texto claro no log da API, no Redis (jobs BullMQ só com `accessTokenEnc`/`userEnc`), no banco e na auditoria. A CAPI tem host fixo, `redirect:"error"` e `pixelId`/`apiVersion` validados. O teste grátis e as casas de demonstração só têm número e Pixel simulados (403 para cloud e plugin).
- **Licença:** payload adulterado e assinatura aleatória → `bad_signature`; vencida → somente leitura; `POST /license` no `hosted_trial` → 403; só o dono instala.
- **Injeção em modelos:** `render()` faz uma passada só (o nome do jogador com `{link}` não é expandido de novo); a resposta do atendente tira `{}`; não há motor de template no servidor.
- **CSV:** extrato, lote de pagamento e leads neutralizam `= + - @ \t \r` (testado com `=HYPERLINK(…)` no nome do influenciador e `@SUM…`/`=cmd|…` no cadastro).
- **Gateway W-1:** a assinatura de um app nunca autoriza contas de outro app. Corpo que cita conta não autorizada → 401 no lote inteiro. Token de verificação em tempo constante.
- **Cadastro:** a resposta e o tempo são iguais para e-mail existente e inexistente (55/18/16 ms × 21/20/16 ms); e-mails descartáveis são recusados.

---

## Status dos achados antigos

**Fase 1 — API (`fase1-a1-seguranca.md`)**

| # | Status | Evidência |
|---|---|---|
| A-1 poluição de protótipo | **Fechado** | `__proto__.toString` e `constructor.prototype` → 400; a API segue saudável |
| A-2 celular em claro no log de eventos | **Fechado** | o gerente vê `phone_masked`; o payload completo pede `players.read_full_phone` (403) |
| A-3 admin restrito se promove | **Fechado** | auto-promoção, criar admin "all", conceder outra casa e editar usuário fora do escopo → 403 |
| A-4 HTTP aberto | **Fechado** | `install.sh` grava `127.0.0.1`, exceto no modo https |
| M-1 limite antes do HMAC | **Fechado** | assinatura antes da cota + bloqueio por IP com falhas (o IP do atacante é barrado, não a casa) |
| M-2 WS de qualquer origem | **Fechado** | `Origin: evil` → 403 |
| M-3 senha do dono do banco na API | **Fechado** | `DATABASE_OWNER_URL` só no serviço `migrate`; `crm_owner` não é superusuário |
| M-4 `crm_app` apaga tenant | **Fechado** | sem `DELETE` em `tenants`/`brands`/`events_raw`/extratos |
| M-5 senha temporária / 2FA | **Fechado no HTTP**, aberto no WS (F3-4) e na troca do 2FA (F3-8) |
| M-6 força bruta distribuída | **Parcial** | bloqueio por e-mail no Redis ok; o throttler por IP ainda é em memória por instância |
| B-1 IP/aparelho em claro | **Fechado** (migração 0003b), mas o clique do link usa hash sem chave (F3-20) |
| B-2 isolamento só por `SET LOCAL` | Aceito (documentado) |
| B-3 rejeitados reenviados duplicam | **Aberto** (`storeRejected` não deduplica) |
| B-4 WS não revalida | **Parcial** | desconecta no logout, na troca de senha e na edição do usuário; não revalida expiração nem política (F3-4) |
| B-5 cookie/inatividade | **Parcial** | `Secure` com https ok; sem timeout de inatividade |
| B-6 alerta para atendentes | **Fechado** (sala `admins:`) |
| B-7 seed em produção | **Fechado** |
| B-8 parâmetros no log | **Fechado** |
| B-9 backup | **Fechado no código** (`age`, sem apagar) — restauração não testada |
| B-10 HSTS/CSP, `logoUrl`, e-mail único | **Parcial** | HSTS e `logoUrl` só https ok; enumeração aberta e agravada (F3-6) |

**Fase 1 — painel (`fase1-a1-web.md`)**: W-1 **Fechado** (CSP com nonce no middleware, HSTS, `poweredByHeader:false`) · W-2 **Fechado** (415 + `X-CRM-Request` + `Origin`) · W-3 **Parcial** (drizzle 0.45.4 ok; zod 3 e postcss 8.4.31 continuam; nodemailer novo em F3-11) · W-4 **Fechado** (alias `mock-stub` no build) · W-5 não reavaliado · W-6 **Fechado** · W-7 **Fechado** (via A-2).

**Fase 2 — gateway (`fase2-a1-whatsapp.md`)**: G-1 **Fechado** (`QUIET_LIMITS`, palavras de saída obrigatórias) · G-2 **Fechado** (janela de 24h pelo `lastInboundAt` do gateway; campanha marcada como "service" segue as regras de marketing) · G-3 **Fechado** (`optedOutAt` vem da API; vale o mais restritivo) · G-4 **Fechado** (HKDF comum em `@crm/shared`) · G-6 **Fechado** (só dígitos e `vNN.N`) · G-7 **Fechado** (teto por tipo) · G-5, G-8 e G-9 não reavaliados. Checklist da seção 4: itens 6 e 12 conferidos (plugin nasce desligado, aceite de risco só do dono/admin, QR só com `settings.manage`); o webhook está ok, com o novo F3-9.

---

## Ordem sugerida de correção
1. **Antes de abrir o teste grátis:** F3-1, F3-10, F3-5, F3-6, F3-7, F3-11.
2. **Antes de pagar comissão de verdade:** F3-2, F3-3.
3. **Antes da venda:** F3-4, F3-8, F3-9, depois os BAIXOS.

## Efeitos colaterais
- Nada foi feito no banco `crm` de desenvolvimento nem no Redis db 0. Banco `crm_a1`, Redis db 9, worktree `/tmp/a1-audit`, scripts e processos da auditoria foram removidos.
- A máquina reiniciou no meio da auditoria. Recriei tudo em `a9b6cca` e repeti as reproduções acima.
- Em `a9b6cca`, `tsc` acusa `src/money/team-commission.service.ts(233,11) TS2783` (`transactionId` repetido). O build gera os arquivos mesmo assim; é trabalho em andamento da Fase 4.
