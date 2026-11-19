# Fase 1 — Avaliação de segurança do painel `apps/web` (A1)

> 18/11/2026 · Escopo: XSS (inclusive nomes vindos da casa), CSP e cabeçalhos, cookies, CSRF nas mutações, vazamento em modo mock/produção, rewrites do Next, dependências (`pnpm audit`).
> Método: leitura de `apps/web/src` (30 arquivos), `next.config.mjs`, `infra/docker/web.Dockerfile`, `infra/proxy/Caddyfile`; requisições ao painel (`localhost:3000`) e à API (`localhost:4000`); `pnpm audit` no workspace.

## Veredito: **APROVADO COM RESSALVAS**

Nenhum ALTO no painel. Não há XSS: tudo que vem da casa (nome de jogador, influenciador, UTM, payload do log de eventos) é renderizado como texto pelo React. As ressalvas são de defesa em profundidade (CSP/cabeçalhos e CSRF) e de dependências — corrigir antes da demo online.

| Severidade | Qtde |
|---|---|
| CRÍTICO | 0 |
| ALTO | 0 |
| MÉDIO | 3 |
| BAIXO | 4 |

---

## MÉDIO

### W-1 · Sem CSP e com cabeçalhos de segurança incompletos
- **Onde:** `apps/web/next.config.mjs` (sem `headers()`), `infra/proxy/Caddyfile:10-15`.
- **Reproduzir:** `curl -D - http://localhost:3000/login` → só `X-Powered-By: Next.js`; nenhum `Content-Security-Policy`, `X-Frame-Options`, `Strict-Transport-Security`, `Permissions-Policy`. Em produção o Caddy acrescenta `X-Frame-Options DENY`, `nosniff` e `Referrer-Policy`, mas **nem CSP nem HSTS**.
- **Impacto:** sem CSP, qualquer XSS futuro (o painel vai renderizar cada vez mais dado da casa e, na Fase 2, mensagens de WhatsApp recebidas de jogadores) vira roubo de ações em nome do dono; sem HSTS, rebaixamento para HTTP no primeiro acesso.
- **Correção:** em `next.config.mjs`, `poweredByHeader: false` e `headers()` com
  `Content-Security-Policy: default-src 'self'; script-src 'self' 'nonce-…'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`,
  `Permissions-Policy: camera=(), microphone=(), geolocation=()`. No Caddy: `Strict-Transport-Security "max-age=31536000; includeSubDomains"` quando atrás de HTTPS/Tunnel.

### W-2 · Proteção contra CSRF depende só do `SameSite=Lax`; a API aceita formulário
- **Onde:** API (`bootstrap.ts`: body parser urlencoded ligado) + painel (`lib/data/api.ts:29-35` não manda cabeçalho próprio).
- **Reproduzir:** `PATCH /api/v1/auth/me` com `Content-Type: application/x-www-form-urlencoded` e `name=...` + cookie de sessão → **200** (o mesmo formato que um `<form>` de outro site enviaria). Os esquemas zod aceitam strings de formulário, então `POST /users` com `role=admin&brandIds=all` também passaria.
- **Impacto:** navegadores não mandam cookie `Lax` em POST entre sites diferentes, então o risco hoje é limitado; mas qualquer **subdomínio do mesmo domínio** do cliente (site de marketing, landing de afiliado, blog) conta como "mesmo site" e consegue criar usuário, revogar chave ou mexer em jogador em nome de quem estiver logado.
- **Correção:** na API, recusar mutações que não sejam `application/json` (415) e exigir cabeçalho próprio (`X-CRM-Request: 1`) + conferir `Origin`/`Referer` contra `PUBLIC_BASE_URL`; no painel, mandar o cabeçalho em `req()`. Junta com o achado M-2 (WebSocket) do relatório anterior.

### W-3 · Dependências com vulnerabilidades conhecidas
`pnpm audit` (workspace): 4 altas, 2 moderadas.

| Pacote (instalado) | Advisory | Alcance real | Ação |
|---|---|---|---|
| `drizzle-orm` 0.38.4 (API) | CVE-2026-39356 / GHSA-gpj5-g38j-94v9 — injeção SQL via identificador mal escapado (corrigido em ≥ 0.45.2) | Não explorável hoje: a API não usa `sql.identifier`/`sql.raw` (conferido). Mas é a biblioteca de banco do produto vendido | **Atualizar** para ≥ 0.45.2 |
| `zod` 3.25.76 (API/shared) | CVE-2023-54404 / GHSA-mrhx-c7xc-m3w5 — exaustão de memória ao validar coleções grandes (corrigido em ≥ 4.6.6) | Limitado pelo corpo de 5 MB, mas `by_category` em `resumo_apostas` não tem `.max()` | Pôr `.max()` em todos os arrays do contrato (ex.: 20 em `by_category`) e planejar a migração para zod 4 |
| `postcss` 8.4.31 (dentro do `next`) | CVE-2026-41305, -45623, -69153, -73646 — XSS no stringify e leitura de arquivo via `sourceMappingURL` | Só em tempo de build, sobre CSS nosso — não explorável em produção | Atualizar `next` quando sair versão com postcss ≥ 8.5.23, ou `pnpm.overrides` |

---

## BAIXO

| # | Achado | Onde | Correção |
|---|---|---|---|
| W-4 | A fonte de dados **mock** é importada estaticamente e vai junto no build de produção (o texto `demo1234` aparece no chunk do login). Se alguém publicar com `NEXT_PUBLIC_USE_MOCKS=1` por engano, qualquer senha entra num painel de dados falsos — confunde o cliente e mascara problema de conexão | `lib/data/index.ts:2-8`, `app/login/page.tsx:14-15` | `import()` dinâmico do mock só quando a flag estiver ligada e o build falhar se `NODE_ENV=production` + mock |
| W-5 | Casa selecionada lida do `localStorage` (`crm_brand`) e interpolada nos caminhos da API sem validar UUID | `components/providers.tsx:69-78` | Validar UUID antes de usar (a API já recusa, é só robustez) |
| W-6 | `X-Powered-By: Next.js` exposto (o Caddy remove só `Server`) | `next.config.mjs` | `poweredByHeader: false` |
| W-7 | O log de eventos do painel mostra o payload bruto que a API devolve — hoje com celular em claro (achado **A-2** do relatório da API). Corrigindo na API, o painel fica certo; não é preciso mudar o front | `app/(app)/integrations/page.tsx` | Depende da correção A-2 |

---

## O que está bem feito (conferido)

- **XSS:** nenhum `dangerouslySetInnerHTML`, `innerHTML`, `eval` ou `new Function`; nenhum `href`/`src` montado com dado da casa (só rotas internas fixas); estilos inline só com cores da tabela de temperatura; payload do log mostrado como texto. `logoUrl` do white-label ainda não é renderizado (quando for: aceitar só `https:` — ver B-10 do relatório da API).
- **Cookies e sessão:** a sessão é cookie `HttpOnly` definido pela API — o painel nunca lê nem guarda token; nada sensível em `localStorage` no modo real (só a casa selecionada e o idioma).
- **Redirecionamento:** login sempre volta para `/` (sem `?next=`, sem open redirect).
- **Rewrites do Next:** só `/api/*` e `/ws/*` → `API_INTERNAL_URL` fixo por variável de ambiente; sem destino controlado por usuário. Em produção o Caddy já manda `/api` e `/ws` direto para a API.
- **i18n:** o cookie `NEXT_LOCALE` passa por lista fechada antes de virar caminho de `import()` — sem leitura de arquivo arbitrário.
- **Segredos:** segredo da chave mostrado uma vez com aviso; exemplos de código leem o segredo de variável de ambiente (não embutem); celular completo só com permissão, pedido sob demanda e registrado na auditoria pela API; e-mail mascarado na ficha.
- **Imagem Docker do painel:** `NODE_ENV=production`, sem `NEXT_PUBLIC_USE_MOCKS`, sem root.

## Efeitos colaterais
- `PATCH /auth/me` do dono com o **mesmo** nome já existente ("Dono Demo") para provar o CSRF — nenhuma mudança efetiva.
- Uma tentativa `POST /players/:id/notes` com `text/plain` → 400 (nada gravado).
