# Backlog — coisas a implementar

Registro do que foi identificado e ainda não foi feito. Claude e Codex escrevem aqui; Claude prioriza e transforma em tarefa em `TAREFAS.md`.

Formato: `- [ ] (gravidade) o que é · onde · por que importa · origem`

## Aberto

- [ ] (média) Medir o custo da prévia pública de comissão em casas grandes · `apps/api/src/influencers/commission.service.ts` · períodos em aberto reutilizam o cálculo por casa por causa dos acordos em árvore, a cada consulta do extrato compartilhado · T12

- [ ] (média) Recalcular o alerta "baleia esfriando" quando só o ranking muda, sem evento do jogador · `apps/api/src/money/money.service.ts` · hoje pode ficar sem alerta até outra mudança · REVISAO-2026-11-30
- [ ] (média) Evitar consultas simultâneas do ranking de uma casa grande logo após o cache vencer · `apps/api/src/money/common.ts` · pico de conexões no banco · REVISAO-2026-11-30
- [ ] (baixa) Confirmar com produto se a fila aceitar ouro/diamante e o alerta exigir o ranking é intencional · `daily-queue.service.ts` × `money.service.ts` · REVISAO-2026-11-30
- [ ] (decisão) Contraste do laranja da marca (#ff6a00) com texto branco/fundo claro abaixo do WCAG · `site/index.html` · aguarda decisão do Rafael
- [ ] (decisão) `hreflang` com URL absoluta · `site/` · falta o domínio definitivo da página

- [ ] (baixa) Adicionar um marco semântico de conteúdo principal à página de vendas · `site/index.html` e versões geradas · o Lighthouse sinaliza a ausência de um landmark `main` na base e na T7 · T7

## Feito

- [x] Redirecionamento de idioma: só a página em português redireciona; testado em 16 combinações · Claude

- [x] Tutorial de instalação regravado com teste de dois dias · Claude

- [x] Tutoriais: WAV em FLOAT, pontuação chinesa ？！, arredondamento do WebVTT · Claude
- [x] VSL v2 anuncia teste de 2 dias; roteiro atualizado em docs/venda/VSL-ROTEIRO.md · Claude
- [x] Ticker de legenda da VSL desligado no modo incorporado (o player já atualiza via seek) · Claude

- [x] Cache de baleias limitado e fila consultando só as casas dos candidatos · PR #2
