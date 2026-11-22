# Fase 1 — Avaliação de segurança (A1)

> 18/11/2026 · Escopo: `apps/api` (migração, RLS, auth, ingestão, criptografia, permissões, auditoria, exportação, WebSocket, seed), `infra/` (compose, Dockerfiles, install.sh, backup, Caddy) e `packages/shared`.
> Método: leitura do código, `pnpm --filter @crm/api test` (22/22 passando), testes ao vivo contra a API em `localhost:4000` e consultas diretas ao banco como `crm_app`.

## Veredito: **REPROVADO para entrega** — aprovado para seguir desenvolvendo

A base está boa: RLS FORCE funciona, auditoria é imutável, celular mascarado e permissões do atendente se seguram, HMAC com proteção contra replay. Mas há **4 achados ALTO** que precisam ser corrigidos antes de qualquer demo com dados reais ou venda. Todas as correções são pequenas. Depois de corrigidas, reavalio só esses pontos.

| Severidade | Qtde |
|---|---|
| CRÍTICO | 0 |
| ALTO | 4 |
| MÉDIO | 6 |
| BAIXO | 10 |

---

## ALTO

### A-1 · Poluição de protótipo no mapeamento de campos (derruba o processo para todas as casas)
- **Onde:** `apps/api/src/ingest/mapping.ts:25-33` (`setPath`) e `:61` (`applyMapping`). Alcançável por `POST /brands/:id/connection-test` (aceita `rules` avulsas, sem gravar — `integrations.service.ts:109`), por `PUT /brands/:id/field-mapping` e depois em **cada evento ingerido** (API e worker).
- **Quem consegue:** qualquer usuário com `settings.manage` — inclusive o papel **gerente**.
- **Reproduzir** (processo isolado, não ataquei a API viva):
  ```js
  applyMapping({ x: "SIM" }, [{ from: "x", to: "__proto__.polluted" }]);   // ({}).polluted === "SIM"
  applyMapping({ x: "quebrado" }, [{ from: "x", to: "__proto__.toString" }]); // String({}) passa a lançar erro
  ```
  Via API: `POST /api/v1/brands/<id>/connection-test` com `{"sample":{"x":"a"},"rules":[{"from":"x","to":"__proto__.toString"}]}` → `Object.prototype.toString` sobrescrito no processo da API → erros 500 generalizados para **todos os tenants**. Se gravado no mapeamento, repete a cada evento recebido (DoS persistente após reinício). Dependendo da propriedade, pode alterar lógica de autorização que lê propriedades ausentes.
- **Correção:** no `mappingRuleSchema`, `from` e `to` com regex `^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$` **e** recusar segmentos `__proto__`, `prototype`, `constructor`; em `getPath`/`setPath` usar `Object.hasOwn` e criar objetos intermediários com `Object.create(null)`. Teste unitário com os payloads acima.

### A-2 · Celular, e-mail e IP do jogador em texto claro nos eventos brutos — e expostos a quem não pode ver
- **Onde:** `apps/api/src/ingest/ingest.service.ts:148` grava o payload inteiro (com `phone`, `email`, `ip`, `name`, `_original`) em `events_raw.payload`; `integrations.service.ts:135-149` devolve esse payload em `GET /brands/:id/events`.
- **Reproduzir:** criei um usuário **gerente** (sem `players.read_full_phone`). `GET /players/:id/phone` → **403** (correto). `GET /brands/<id>/events?type=cadastro` → payload com o **celular completo em claro**, sem registro em auditoria. Mesmo vazamento no detalhe bruto de eventos rejeitados (`_original`).
- **Impacto:** fura o mascaramento e a regra "celular criptografado em repouso" (`CONTRATOS-INTERNOS §3`); quem tem acesso ao banco/backup lê toda a base de celulares sem a chave.
- **Correção:** na ingestão, antes de gravar, substituir `phone`/`email` do payload por versão criptografada (ou remover e manter só em `players.*_enc`) e `ip`/`device_id` por hash; o log de eventos devolve payload **redigido** (`phone: "+55 ••••8888"`). Payload completo só com `players.read_full_phone` + auditoria. Migração para redigir os eventos já gravados.

### A-3 · Admin restrito a uma casa se promove para todas as casas
- **Onde:** `apps/api/src/users/users.controller.ts:78-92` (`update` permite editar o próprio `brandIds`) e `:61-72` (`create` aceita `brandIds: "all"` vindo de quem não tem "all").
- **Reproduzir:** dono cria admin com `brandIds:[Casa Brasil]` → admin vê **1** casa → `PATCH /users/<próprio id>` `{"brandIds":"all"}` → **200** → passa a ver **24** casas. Também conseguiu criar outro admin com `"all"` (**201**). (Usuários de teste desativados em seguida.)
- **Correção:** quem cria/edita só pode conceder um subconjunto das próprias casas; só o dono concede `"all"`; proibir editar o próprio `role`/`brandIds`; um admin restrito não edita usuários de casas fora do seu escopo. Teste automatizado.

### A-4 · Instalador deixa o painel em HTTP puro na internet, mesmo com o Cloudflare Tunnel
- **Onde:** `infra/install.sh:56` grava `HTTP_BIND=0.0.0.0`; `infra/docker-compose.yml:141` publica a porta; `install.sh:132` ainda divulga "Acesso direto: `http://<ip-do-servidor>:8080`".
- **Impacto:** login e senha trafegam sem TLS; o acesso direto pelo IP **contorna o WAF e a proteção DDoS da Cloudflare** (inclusive o webhook `/api/v1/events`). Em produção o cookie é `Secure`, então o login por HTTP nem funciona — o usuário tende a "consertar" desligando isso.
- **Correção:** com `TUNNEL_TOKEN` preenchido, gravar `HTTP_BIND=127.0.0.1` (só o túnel entra); sem túnel, exigir domínio e ligar HTTPS automático no Caddy; remover a linha "Acesso direto" ou trocá-la por aviso. Documentar no `INSTALACAO.md`.

---

## MÉDIO

### M-1 · Qualquer pessoa que saiba a `X-Brand-Key` derruba a ingestão daquela casa
- **Onde:** `ingest.service.ts:108` aplica o limite de 100 req/s **antes** de conferir o HMAC (`:111`).
- **Reproduzir:** 150 requisições sem assinatura com a chave pública da "Golden Vegas" → 96×401 + 54×429; logo depois, um lote **corretamente assinado → 429**. A chave pública aparece no painel, no código do dev da casa e em logs — não é segredo.
- **Correção:** conferir a assinatura primeiro (é barato) e só então contar no limite da chave; limite separado por IP para requisições não autenticadas; cache curto da consulta da chave.

### M-2 · WebSocket aceita qualquer origem com credenciais (sequestro de WebSocket entre sites)
- **Onde:** `apps/api/src/realtime/realtime.gateway.ts:18` — `cors: { origin: true, credentials: true }`, sem checar `Origin` no handshake.
- **Reproduzir:** `GET /ws/?EIO=4&transport=polling` com `Origin: https://evil.example` → `Access-Control-Allow-Origin: https://evil.example` + `Allow-Credentials: true`.
- **Impacto:** o `SameSite=Lax` segura sites de outro domínio, mas qualquer subdomínio do mesmo domínio do cliente (ex.: site de marketing da casa) conecta com o cookie do gerente e recebe o feed ao vivo (nomes, depósitos, alertas de exportação).
- **Correção:** `origin: [PUBLIC_BASE_URL]` e `allowRequest` rejeitando `Origin` diferente. Ver também B-6.

### M-3 · A API em produção carrega a senha de superusuário do Postgres
- **Onde:** `apps/api/src/config.ts:14` exige `DATABASE_OWNER_URL` em produção; `infra/docker-compose.yml:17-21` passa o mesmo `x-api-env` para `api` e `worker`. Na imagem oficial do Postgres, `POSTGRES_USER` (`crm_owner`) é **superusuário** (ignora RLS).
- **Impacto:** uma falha que permita ler variáveis de ambiente da API entrega acesso total ao banco, anulando o RLS.
- **Correção:** `DATABASE_OWNER_URL` opcional em tempo de execução (só `migrate`/`seed` usam); no compose, só o serviço `migrate` recebe essa variável; criar `crm_owner` como dono comum (não superusuário) e usar outro superusuário só no init.

### M-4 · O papel da aplicação pode apagar o tenant inteiro (cascata)
- **Onde:** `apps/api/drizzle/0001_init.sql:329-332` dá `DELETE`/`UPDATE` em `tenants` (e `DELETE` em `events_raw`, `transactions`, `temperature_history`) ao `crm_app`.
- **Reproduzir:** como `crm_app`, dentro de uma transação com `ROLLBACK`: `delete from tenants` começou a apagar em cascata (`events_raw`…) até bater em deadlock com o worker — revertido, nada se perdeu. *Observação: rodei isso no banco `crm` de desenvolvimento; não houve perda de dados, mas um job do worker pode ter sido reprocessado.*
- **Correção:** revogar `DELETE, UPDATE` em `tenants` e `DELETE` em `events_raw` e `temperature_history` do `crm_app`; exclusão de tenant/LGPD por função `SECURITY DEFINER` dedicada e auditada.

### M-5 · Senha temporária é para sempre; não existe troca de senha
- **Onde:** `users.controller.ts:61-74` gera senha temporária; não há endpoint de troca nem obrigação de trocar no 1º acesso. Também não há 2FA (planejado para a Fase 5, mas é requisito do A1 para Admin/Dono).
- **Correção (Fase 2):** `POST /auth/password` (exige senha atual, invalida as outras sessões, auditoria), flag `must_change_password` no 1º login. Antecipar o 2FA para owner/admin antes da primeira venda.

### M-6 · Força bruta distribuída no login
- **Onde:** `auth.controller.ts` — `@Throttle(10/min)` por IP, em memória do processo; sem bloqueio por conta. Confirmado: o 11º pedido do mesmo IP recebe 429. Mas, vindo de vários IPs (ou de várias instâncias da API), não há limite por e-mail.
- **Correção:** contador por e-mail no Redis (ex.: 10 falhas/15 min → atraso progressivo + alerta ao dono), e o limitador do throttler no Redis.

---

## BAIXO

| # | Achado | Onde | Correção |
|---|---|---|---|
| B-1 | `ip`, `user_agent` e `device_id` do jogador gravados em claro (requisito: aparelho só como hash) | `0001_init.sql:114-116` / processor | `device_id` → `lookupHash`; IP truncado ou hash |
| B-2 | Isolamento no banco depende só do `SET LOCAL`: `crm_app` pode escolher qualquer `app.tenant_id`, e as funções `auth_user_by_email`/`ingest_api_key`/`scheduler_tenant_ids` leem tudo. Protege contra bug da aplicação, não contra credencial do `crm_app` vazada | `0001_init.sql:298-326` | Documentar; aceitável no self-hosted (1 dono por instalação) |
| B-3 | Lote assinado e reenviado dentro de 5 min com eventos inválidos grava as linhas rejeitadas de novo (deduplicação só vale para aceitos) | `ingest.service.ts` `storeRejected` | Deduplicar também `(brand_id, event_id)` dos rejeitados por 24h ou guardar hash do corpo |
| B-4 | Sessão de WebSocket não é revalidada: após logout, desativação ou mudança de casas, o socket aberto continua recebendo dados | `realtime.gateway.ts:29-44` | Revalidar a cada N min e desconectar no logout/desativação (sala por sessão) |
| B-5 | Cookie `Secure` depende de `NODE_ENV=production`; sessão de 12h absoluta, sem expiração por inatividade | `auth.controller.ts:26-32`, `config.ts` | `Secure` sempre que `PUBLIC_BASE_URL` for https; timeout de inatividade |
| B-6 | Alerta de exportação (`audit.alert`) vai para a sala `tenant:` — atendentes com acesso a "todas as casas" também recebem | `realtime.service.ts` `emitTenant` | Sala `role:admin` ou filtrar por permissão |
| B-7 | `seed` imprime senha do dono e segredos das chaves no console (vai para `docker logs` com `install.sh --seed-demo`) e grava `.demo-credentials.json` | `scripts/seed.ts:121-126` | Só em `DEMO_MODE`; avisar para apagar; não usar em produção |
| B-8 | Filtro de exceções registra a pilha de erro; erros de banco do Drizzle podem incluir os parâmetros da consulta (dados pessoais) no log | `common/exception.filter.ts:41` | Sanitizar a mensagem antes de logar |
| B-9 | Backup: AES-CBC sem autenticação, frase-senha no mesmo `.env` do servidor, credencial do R2 pode apagar backups (risco de ransomware), sem teste de restauração | `infra/backup/backup.sh` | `age`/GPG autenticado; frase guardada fora do servidor; R2 com Object Lock ou chave sem permissão de apagar; teste mensal de restauração |
| B-10 | Caddy sem HSTS/CSP; `logoUrl` aceita qualquer esquema (`javascript:`, `data:`); e-mail único global revela se um e-mail existe em outro tenant | `proxy/Caddyfile`, `brands.service.ts` (`logoUrl`), `0001_init.sql:29` | Cabeçalhos HSTS/CSP; `logoUrl` só `https:`; mensagem genérica |

---

## O que está bem feito (conferido)

- RLS **ENABLE + FORCE** em todas as tabelas de negócio; sem `app.tenant_id` o `crm_app` vê 0 linhas; inserir com tenant diferente do contexto é barrado pela política.
- `audit_log` imutável para a aplicação (UPDATE/DELETE → permission denied).
- Permissões do atendente: celular completo, exportação, chaves, usuários, mapeamento, log de eventos e edição da casa → **403** em todos.
- Celular/e-mail criptografados com AES-256-GCM (chaves derivadas por HKDF), hash HMAC para busca, celular sempre mascarado no card e na ficha.
- Webhook: HMAC com `timingSafeEqual`, janela de ±5 min (timestamp velho → 401), assinatura errada → 401, deduplicação por `event_id`.
- Senhas argon2id com hash fictício válido (sem diferença de tempo entre e-mail existente e inexistente); login limitado a 10/min por IP.
- CSV com marca d'água, neutralização de fórmula e auditoria; segredo da chave mostrado uma vez e nunca listado.
- Sem CORS na API REST; consultas 100% parametrizadas (nenhum `sql.raw`); filtros inválidos → 400.
- Compose: Postgres/Redis em rede `internal`, Redis com senha, `crm_app` criado `NOBYPASSRLS`, imagens sem root, `.env` fora do contexto de build.

## Efeitos colaterais desta avaliação (banco `crm` de desenvolvimento)
- Criados e **desativados** 3 usuários de teste (`*@probe.local`).
- 2 eventos rejeitados de teste no log da casa "Golden Vegas" (`a1-probe-invalid-1`).
- Um `DELETE` em `tenants` dentro de transação revertida (deadlock com o worker; nenhum dado perdido).
