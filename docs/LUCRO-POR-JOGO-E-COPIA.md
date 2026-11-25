# Lucro por jogo, recomendação de jogos e cópia de automação provada (migração 0022)

## Lucro por jogo (`/profit-games`, API `GET /games/overview`)
Jogos e provedores com stake, GGR, royalty, lucro real (GGR − royalty), RTP configurado (Configurações > Custos) e o selo "Jogo do criador do CAIYUAN". O link leva ao cenário "migrar X% para jogos sem royalty" do Lucro real. Por casa (`GET/PUT /games/policy/:brandId`, `profit.manage`): **priorizar jogos sem royalty** (padrão desligado), **tolerância de RTP** (padrão 0,5 p.p., 0–5) e **teto de bônus por oferta** (usado na cópia).

## Recomendação (`apps/api/src/games/reco-math.ts`)
- Afinidade manda: jogos já jogados 0,30, provedor 0,25, categoria 0,20, popularidade na casa 0,15 (`cost_games.category` é novo).
- A margem (criador primeiro, depois menor royalty) **só desempata** com a prioridade ligada, entre jogos com afinidade empatada (≤ 0,05) e RTP equivalente (≤ tolerância).
- **Regra dura**: nunca passa na frente um jogo com RTP menor que o de uma alternativa equivalente. RTP desconhecido nunca entra na margem. O RTP sempre aparece.
- Nunca recomenda a autoexcluído, menor ou com trava de risco/jogo responsável nível 2+.
- Variável de mensagem `{jogo_recomendado}` ("Nome (RTP 96.8%)"), calculada só quando o texto a usa (WhatsApp, e-mail, push, pop-up). Painel: `GET /games/recommend/:playerId`. Site: `GET /public/site/games/recommended` e `CrmSite.recommendedGames()`; não expõe royalty.

## Levar automação provada para outras casas (Prova de lucro)
`POST /uplift/automations/:id/copy/preview` e `/copy` (`profit.manage`), `GET /uplift/copies`, `/uplift/automations/:id/copies`. Só estado "provado lucro" (409 senão); casas do mesmo dono (casa de outro dono = 404, nada é criado). A cópia é **rascunho**, sem prova nem atribuições, com `automation_controls` próprio (holdout novo; re-medição obrigatória).
Adaptações: idioma da casa (tradutor de IA se configurado; senão o texto da origem entra como placeholder marcado para revisão); bônus convertido pelo câmbio do dono (`bonus_catalog.amount`) e limitado pelo teto da casa, criado **inativo**; canais não habilitados no destino removidos; modelos de e-mail/WhatsApp e links da origem removidos; silêncio e jogo responsável do destino valem no envio. Vínculo origem → cópias em `automation_copies` com o estado de cada cópia; auditoria `automation.copy`.
