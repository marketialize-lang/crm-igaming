# @crm/web — Painel do CRM (Fase 1)

Next.js 15 (App Router) + TypeScript + Tailwind + next-intl (pt-BR / en / 中文) + TanStack Query + dnd-kit + Recharts + socket.io-client.

## Rodar

```bash
pnpm install                          # na raiz do monorepo
pnpm --filter @crm/shared build       # tipos e constantes compartilhados

# Com a API real (padrão): API em http://localhost:4000
pnpm --filter @crm/web dev            # http://localhost:3000

# Sem API, com dados simulados no navegador (demo e desenvolvimento)
NEXT_PUBLIC_USE_MOCKS=1 pnpm --filter @crm/web dev
```

`NEXT_PUBLIC_USE_MOCKS` é lido no **build**: para uma demo em produção, rode `NEXT_PUBLIC_USE_MOCKS=1 pnpm --filter @crm/web build`.

| Variável | Padrão | Uso |
|---|---|---|
| `API_INTERNAL_URL` | `http://localhost:4000` | Destino dos rewrites `/api/*` e `/ws/*` (o cookie de sessão fica no mesmo domínio do painel) |
| `NEXT_PUBLIC_USE_MOCKS` | `0` | `1` = painel funciona sem API, com dados e tempo real simulados |

Scripts: `dev`, `build`, `start`, `typecheck`, `lint`. Extras:
- `node scripts/check-i18n.mjs` — confere se os 3 idiomas têm as mesmas chaves e se toda chave usada no código existe.
- `python3 scripts/screenshots.py [url]` — tira screenshots (Playwright) de todas as telas em desktop/celular, pt/中文, em `screenshots/`. Requer o painel rodando em modo mock.

Build de produção: `output: "standalone"` (para o Dockerfile: `node .next/standalone/apps/web/server.js`).

## Estrutura

```
src/app/login                 login
src/app/(app)/page.tsx        Dashboard
src/app/(app)/board           Kanban por temperatura + Lista
src/app/(app)/integrations    Chaves de API, webhook, mapeamento, teste, log de eventos, exemplos de código
src/app/(app)/settings        Regras de temperatura, moeda, fuso, países/licença, white-label, métricas chinesas, clonar/nova casa
src/app/(app)/users           Usuários e papéis
src/components/               shell (menu, topo, seletor de casa e idioma), card, ficha (gaveta), busca Ctrl+K, ao vivo
src/lib/data/                 interface única DataSource: api.ts (API real + socket.io) e mock.ts (simulado)
src/i18n + messages/          next-intl sem rota por idioma: cookie NEXT_LOCALE
```

## Decisões

- **Uma interface de dados** (`DataSource`): o painel inteiro fala com `ds` (`src/lib/data/index.ts`), que é a API real ou o mock.
- **Idioma por cookie** (`NEXT_LOCALE`), trocado no topo; também envia `PATCH /auth/me { locale }`.
- **Modo métricas chinesas** ligado automaticamente no 中文 ou pela opção da casa: números grandes em 万 (`Intl` compact zh-CN) e vermelho = alta (variáveis CSS `--up-color`/`--down-color`).
- **Tipografia**: Bebas Neue (títulos em caixa alta), Inter (corpo), Noto Sans SC 700–900 nos títulos em 中文 (sem caixa alta condensada). Fontes locais via `@fontsource` (sem chamada ao Google Fonts).
- **Tempo real**: mensagens `crm` do socket.io (`WsServerMessage`) viram o evento de janela `crm:player`; o Kanban move o card para a coluna nova com animação e atualiza contador e somas; a ficha aberta recarrega; o dashboard é invalidado a cada 4 s no máximo.
- **Arrastar card**: confirmação com aviso da régua e opção "travar"; também há menu "Mover para…" e "destravar".
- **Celular sempre mascarado**; número completo só com `players.read_full_phone` (botão "ver", auditado na API).
- `@crm/shared` reexporta `signature.ts` (`node:crypto`); no navegador o `next.config.mjs` troca o módulo por vazio (o painel só usa tipos e constantes).
