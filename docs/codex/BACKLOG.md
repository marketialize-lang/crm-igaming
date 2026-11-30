# Backlog — coisas a implementar

Registro do que foi identificado e ainda não foi feito. Claude e Codex escrevem aqui; Claude prioriza e transforma em tarefa em `TAREFAS.md`.

Formato: `- [ ] (gravidade) o que é · onde · por que importa · origem`

## Aberto

- [ ] (média) Recalcular o alerta "baleia esfriando" quando só o ranking muda, sem evento do jogador · `apps/api/src/money/money.service.ts` · hoje pode ficar sem alerta até outra mudança · REVISAO-2026-11-30
- [ ] (média) Evitar consultas simultâneas do ranking de uma casa grande logo após o cache vencer · `apps/api/src/money/common.ts` · pico de conexões no banco · REVISAO-2026-11-30
- [ ] (baixa) Confirmar com produto se a fila aceitar ouro/diamante e o alerta exigir o ranking é intencional · `daily-queue.service.ts` × `money.service.ts` · REVISAO-2026-11-30
- [ ] (baixa) Tutoriais: WAV intermediário em FLOAT, pontuação chinesa ？！ no segmentador, arredondamento do WebVTT · `scripts/tutorials/render.py` · REVISAO-2026-11-30 (Claude faz depois do lote atual)
- [ ] (decisão) Contraste do laranja da marca (#ff6a00) com texto branco/fundo claro abaixo do WCAG · `site/index.html` · aguarda decisão do Rafael
- [ ] (decisão) `hreflang` com URL absoluta · `site/` · falta o domínio definitivo da página

## Feito

- [x] Cache de baleias limitado e fila consultando só as casas dos candidatos · PR #2
