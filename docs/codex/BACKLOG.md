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

- [ ] (média) Atualizar a duração anunciada na VSL para 2 dias · `docs/venda/VSL-ROTEIRO.md`, `vsl-src/player.html`, capítulo 4 em `vsl-src/` e versões publicadas em `site/vsl/` · o material de vídeo ainda anuncia sete dias · T8, com Claude
- [ ] (média) Atualizar a duração no tutorial de instalação · `scripts/tutorials/scripts/installation.json` e versões publicadas em `apps/web/public/tutorials/installation/` · a narração e as legendas ainda indicam o prazo anterior · T8, com Claude

- [ ] (média) Revisar as 33 divergências de variáveis de ambiente já presentes na `main` · `scripts/check-env.mjs`, `infra/docker-compose.yml` e `.env.example` · valores podem faltar no contêiner e o verificador não passa · T8

- [ ] (média) Corrigir o redirecionamento automático nas páginas de venda localizadas · `site/index.html` e `site/i18n/build.py` · a geração traduz a comparação com `pt-BR`, o que pode redirecionar uma página já localizada para um subdiretório inexistente quando o idioma do navegador difere · T7

- [ ] (baixa) Adicionar um marco semântico de conteúdo principal à página de vendas · `site/index.html` e versões geradas · o Lighthouse sinaliza a ausência de um landmark `main` na base e na T7 · T7

## Feito

- [x] Cache de baleias limitado e fila consultando só as casas dos candidatos · PR #2
