# Prints finais v1.0 (casa de demonstracao)

Ambiente: banco `crm_demo`, Redis db 6, API :4000 (DEMO_MODE=1, 1440x), gateway WhatsApp simulado, meta-capi simulado, painel em build de producao :3000. Casa Brasil: simulador com 300 jogadores / 30 dias (3743 eventos aceitos, 0 rejeitados) + fluxo ao vivo (80 jogadores). Imagens: `apps/web/screenshots/v1-final/` (37 arquivos: 28 pt-BR, 9 zh-CN). Console sem erro e sem HTTP >= 400 em todas as telas. Script: copia ajustada de `scripts/qa/v1-ui.py` (em /tmp, o original nao foi alterado).

Obs.: vi cada tela pt-BR; no zh-CN olhei so Concentracao e Influenciadores como imagem (as demais conferidas por texto extraido).

| Tela | Mostra dados? | Problema visivel |
|---|---|---|
| 01 Dashboard | sim | nenhum |
| 02 Kanban | sim | colunas Frio/Congelado cortadas a direita (rolagem horizontal, normal em 1440px) |
| 03 Lista / 04 Ficha | sim (texto) | nao inspecionadas visualmente em detalhe |
| 05-07 Integracoes, Config., Usuarios | sim (texto) | idem |
| 08 WhatsApp | sim (1 numero simulado, 24/250 hoje, 92% entregues) | nenhum |
| 09 Modelos | sim (3 modelos, 3 idiomas) | todos "So interno" |
| 10 Bonus | sim (3 bonus) | so 1 bonus com uso (11 oferecidos); topo diz 1 depositou depois, mas Dinheiro > Saude do bonus mostra "0 de 661 depositos com bonus" |
| 11 Reguas | sim (3 reguas ativas com metricas) | nenhum |
| 12 Campanhas | sim (1 concluida) | ENVIADAS = 0 e Entregues/Lidas = 0, mas 9 depositaram: incoerente |
| 13 Conversas | sim | nenhum relevante |
| 14 Equipes | sim (2 equipes, 3 atendentes) | "Na fila" e "Convertidos hoje" mostram "-" |
| 15 Influenciadores | sim (4 + 1 sem cadastro) | valores misturam R$ e US$; ROI 4102% |
| 16 Extratos | sim (4 extratos 2026-10) | NGR R$ 0 e FTD 0/0, porem total R$ 800/1500; abre no periodo fechado 2026-10 |
| 17 Pixel | sim (texto) | nao inspecionada em detalhe |
| 18 Fila do dia | sim: 11 itens (1 baleia, 10 atrasados) | secoes 3 a 7 vazias; Tratados 0 |
| 19.1 Concentracao | sim; percentuais 75/88/94/56% e eixos 0-100% (ok) | curva termina em ~38% do eixo X (so quem depositou); "Baleias esfriando" mostra IDs e corta a 5a linha |
| 19.2 Saude do bonus | sim | 3 de 4 campanhas em "Emergencia" (36% bonus/GGR) |
| 19.3 Pagamentos | sim (tabelas) | graficos "Aprovacao por hora" e "Depositos x saques" praticamente vazios; eixo X com timestamp ISO cru |
| 19.4 Saques | sim | nenhum |
| 19.5 Cohort | sim (2 coortes) | nenhum |
| 19.6 Jogo responsavel | parcial: contadores 0, lista vazia | sem jogador em risco |
| 19.7 Alertas | sim | nenhum |
| 20 Relatorio diario | sim | data 26/11/2026 (relogio acelerado) |
| 21 Comissao da equipe | parcial | "Sem atendentes no periodo", comissoes US$ 0; so lista de depositos "Organico" (591 organicos) |
| zh Dashboard/Kanban/Dinheiro 1-7 | sim | traduzidos |
| zh Influenciadores | sim | ROI positivo em vermelho (no pt e verde) |
| Geral | - | datas "November 2026" em ingles no pt e zh (campo de mes nativo); faixa "Sem licenca" em todas as telas |
