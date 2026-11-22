# QA final v1.0 (ramo wip/fase-1)

Ambiente: build de producao do painel (`next start` :3000), API :4000 com DEMO_MODE=1 e DEMO_CLOCK_SPEED=1440, gateway WhatsApp simulado (:4100), meta-capi simulado (:4300). Banco novo `crm_qa_v1` e Redis db 5 (o banco `crm` estava com migracao defeituosa, ver D1). Simulador: 300 jogadores / 30 dias (4035 eventos aceitos, 0 rejeitados) para a Casa Brasil + fluxo ao vivo (80 jogadores). Dono do seed logou sem pedir troca de senha. Script: `scripts/qa/v1-ui.py`. Screenshots: `apps/web/screenshots/v1/` (36 imagens: 27 pt-BR, 9 zh-CN).

## Testes automatizados

| Pacote | Passou | Falhou |
|---|---|---|
| @crm/shared | 13 | 0 |
| @crm/api | 114 | 0 |
| @crm/whatsapp-gateway | 46 | 0 |
| @crm/meta-capi | 25 | 0 |
| @crm/commission | 55 | 0 |
| @crm/simulator | 15 | 0 |

`pnpm -r build` sem erro. `check-i18n.mjs`: ok (mas ver D5).

## Telas (Casa Brasil, console sem erro e sem HTTP >= 400 em todas)

| Tela | Resultado |
|---|---|
| Dashboard | defeito (D4, D6) |
| Kanban | ok (zh ok) |
| Lista | ok |
| Ficha do jogador | ok |
| Integracoes | defeito (D5) |
| Configuracoes | ok |
| Usuarios | ok |
| WhatsApp | ok, vazio (seed sem numero) |
| Modelos | ok, vazio |
| Bonus | ok, vazio |
| Reguas | ok, vazio (nenhuma criada) |
| Campanhas | ok, vazio |
| Conversas | ok, vazio |
| Equipes | ok, vazio |
| Influenciadores | ok, vazio (5 ref_id sem cadastro) |
| Extratos | ok, vazio |
| Pixel | ok |
| Fila do dia | defeito (D3) |
| Dinheiro: Concentracao | defeito (D2); zh igual |
| Dinheiro: Bonus, Pagamentos, Saques, Cohort, Jogo responsavel | ok (pt e zh) |
| Dinheiro: Alertas | defeito menor (D7) |
| Relatorio diario | defeito menor (D8) |
| Comissao da equipe | defeito (D9) |

Nota: so olhei de perto ~16 das 36 imagens; as demais foram julgadas por texto, console e rede.

## Defeitos

- **D1 (Alta) Migracao 0011 editada depois de aplicada.** O `crm` local tinha `0011_fase4.sql` registrada, mas sem as tabelas/colunas atuais (ex.: `users.timezone`, `money_alerts`). O seed "migrou" sem aviso e a API deu 500 em Fila, Dinheiro, Relatorio e Comissao, e eventos falharam ao gravar `transactions` (bonus_id). Passos: subir API+seed no banco `crm`, abrir /queue. Corrigir: nova migracao 0013 e checksum no migrate.
- **D2 (Alta) Concentracao errada.** "Top 10 / 50 / 100 = 0%" com US$0,8 de deposito, apesar de jogadores com US$9 mil; eixo X da curva mostra 600%...10000%. Dinheiro > Concentracao.
- **D3 (Media) Fila do dia vazia** (0 itens nas 7 secoes) com baleias esfriando e Receita em risco de US$ 181 mil no Dashboard. Pode ser so "Minha fila" do dono sem atendente; confirmar.
- **D4 (Media) "Melhores origens" fora de ordem de dinheiro** (US$ 893 acima de US$ 5,7 mil).
- **D5 (Baixa) Chave `integrations.st.pending` sem traducao** (MISSING_MESSAGE no console quando ha evento pendente); o check-i18n nao pega chave dinamica.
- **D6 (Baixa) "Ao vivo" mostra "Depositou - total R$ 0"** para jogador sem deposito pago.
- **D7 (Baixa) Alertas exibem detalhe tecnico cru** (`escopo: pais`, `populacao`, `transactionId`, `hours`).
- **D8 (Baixa) Relatorio diario:** NGR "-1770%", texto diz "todas as casas" com Casa Brasil selecionada, data `mm/dd/yyyy` em pt-BR.
- **D9 (Media) Comissao da equipe:** pagina de ~10 mil px, lista de atribuicoes sem paginacao; tabela de membros vazia.
- **D10 (Baixa) zh-CN:** titulo grande encosta no subtitulo (Dashboard, Dinheiro).
