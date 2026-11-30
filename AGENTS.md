# Como este repositório é trabalhado

O dono do projeto (Rafael) trabalha com **dois agentes de IA ao mesmo tempo**:

| Agente | Papel |
|---|---|
| **Claude** (Anthropic) | Coordenação. Divide o trabalho, escreve as ordens em `docs/codex/TAREFAS.md`, revisa e faz o merge dos Pull Requests. Cuida da VSL, dos tutoriais em vídeo e da copy de venda. |
| **Codex** (OpenAI) | Executa as tarefas que Claude atribui em `docs/codex/TAREFAS.md`, sempre em branch próprio e com Pull Request. |

## Regras para o Codex

1. Antes de começar, leia `docs/codex/TAREFAS.md` e execute **somente** a tarefa pedida.
2. Branch novo saído do `main`: `codex/t<N>-<assunto>`. Abra Pull Request para `main`. Nunca faça push no `main`.
3. O CI (`.github/workflows/ci.yml`) precisa ficar verde. Rode localmente o que a tarefa pedir e cole o resumo no PR.
4. Descrição do PR em português do Brasil. Ao terminar, atualize a linha da tarefa na tabela "Estado" de `TAREFAS.md`.
5. **Pastas reservadas para Claude** (só leitura, salvo quando a tarefa liberar explicitamente): `apps/web/public/tutorials/**`, `scripts/tutorials/**`, `vsl-src/caps/**`, `vsl-src/strings/**`, `vsl-src/timing/**`, `site/vsl/**`.
6. Não invente número, preço, cliente, depoimento nem resultado em texto de produto. Estimativas aparecem como estimativa, com a premissa à vista.
7. Sem segredos no código. Sem contratar serviço pago.
8. Achou algo que precisa ser feito e está fora da sua tarefa? **Não faça**: registre em `docs/codex/BACKLOG.md` (o que é, onde está, por que importa, gravidade).

## Mapa rápido

- `apps/api` — API NestJS + Postgres (RLS por tenant). Testes: `pnpm --filter @crm/api test` (precisa do Postgres com os papéis de `infra/postgres/init/01-roles.sh`).
- `apps/web` — painel Next.js em 4 idiomas (`apps/web/messages/*.json`; checagem: `node apps/web/scripts/check-i18n.mjs`).
- `site/` — página de vendas. **Edite só o mestre em português** (`site/index.html`) e regenere en/zh/es com `python3 site/i18n/build.py`; textos novos traduzidos vão em `site/i18n/extra.py`.
- `vsl-src/` — fonte da VSL (player em `vsl-src/player.html`, motor em `vsl-src/assets/`).
- `docs/` — documentação (pt é a fonte; `docs/en`, `docs/zh`, `docs/es`). Glossário: `docs/GLOSSARIO.md`.
