# Avaliação A2 — QA funcional da Fase 1

> 19/11/2026 (UTC) · Avaliador: A2 · Escopo: API (`apps/api`), ingestão, motor de temperatura, Kanban/dashboard, exportação, permissões, simulador.
> **Veredito: APROVADO COM RESSALVAS** — nada bloqueia a demo; 1 defeito ALTO bloqueia uso em produção.

## Ambiente

- Para não atrapalhar quem desenvolve na `:4000`/banco `crm`, o QA rodou isolado: banco **`crm_qa`** (migrações 0001–0003 + seed), Redis **db 5**, API na **`:4100`** (processo único, workers embutidos).
- Código testado: árvore de trabalho atual (com as correções de segurança do B1 em andamento). No primeiro arranque a API **não subia** (Nest não resolvia `SecurityService` no `AuthService`); após recompilar ~1 min depois subiu normalmente — era edição em curso, não um defeito estável. **Rodar este QA de novo quando o B1 fechar a rodada.**
- Credenciais do QA: `scripts/qa/out/qa-credentials.json` (as de `apps/api/.demo-credentials.json` foram preservadas).

### Como reexecutar

```bash
# 1) banco e API isolados
sudo -u postgres psql -c "CREATE DATABASE crm_qa OWNER crm_owner"
cd apps/api && export DATABASE_URL=postgres://crm_app:crm_app_dev@localhost:5432/crm_qa \
  DATABASE_OWNER_URL=postgres://crm_owner:crm_owner_dev@localhost:5432/crm_qa REDIS_URL=redis://localhost:6379/5 API_PORT=4100
node dist/src/scripts/migrate.js && node dist/src/scripts/seed.js   # copie .demo-credentials.json para scripts/qa/out/qa-credentials.json
node dist/src/main.js &
# 2) testes
export QA_API=http://localhost:4100 QA_DB=crm_qa QA_CREDS=scripts/qa/out/qa-credentials.json
node scripts/qa/qa-fase1.mjs                 # 62 casos (ou: moedas tempo lote resumo mapa trava regras clone restrito csv numeros)
node scripts/qa/gabarito.mjs <brandId> <gabarito.json>   # CRM x gabarito do simulador (--check)
node scripts/qa/perf.mjs                     # ~110 mil eventos / 10 mil jogadores
```

`scripts/qa/lib.mjs` agora manda `X-CRM-Request: 1`, aceita `QA_API/QA_DB/QA_CREDS` e troca sozinho a senha temporária no 1º acesso.

## Resultado

| Área | Casos | OK |
|---|---|---|
| Moedas e fusos (INR/Kolkata, PHP/Manila, BRL/São Paulo, USD/Nova York, USDT/Ho Chi Minh) + fuso inválido | 11 | 11 |
| Tempo (>90 dias histórico, +15 min rejeitado, +5 min aceito, atraso 3h não "fresco", X-Timestamp velho → 401) | 6 | 6 |
| Lotes (500 aceitos em 388 ms, 501 → 413, lote misto 2 aceitos/3 rejeitados com motivo, evento solto, JSON quebrado → 400) | 5 | 5 |
| `resumo_apostas` reenviado substitui; chargeback; autoexclusão liga/desliga | 4 | 4 |
| Autoexclusão fora de ordem | 1 | **0** (D1) |
| Mapeamento (status_map, unix → ISO, centavos → decimal, campo aninhado, maiúsculas), teste de conexão sem gravar, valor inválido rejeitado | 4 | 4 |
| Card travado / destravado / histórico | 3 | 3 |
| Regras de temperatura editadas | 3 | 1 (D2) |
| Clonar casa (config igual, sem chaves nem jogadores) | 3 | 3 |
| Usuário restrito a 1 casa (lista, Kanban, ficha e dashboard da outra casa bloqueados, celular mascarado, sem revelar, sem exportar, sem criar chave) | 8 | 8 |
| CSV (BOM UTF-8, acentos e 中文, injeção de fórmula neutralizada, aspas/vírgula, marca d'água, auditoria) | 8 | 8 |
| Números do dashboard conferidos à mão (funil 10/7/3/1, 2º depósito 3/7, tempo médio até o 1º depósito exato, receita em risco = banco, distribuição de temperatura, somas do Kanban, ritmo pessoal) | 8 | 8 |
| **Total** | **64** | **61** (2 falhas de D2 contam como 1 defeito) |

### CRM × gabarito do simulador

| Casa | Jogadores | Divergências por jogador (depósitos, total, temperatura, autoexclusão, incompleto) | FTD | 2º depósito | Kanban |
|---|---|---|---|---|---|
| Casa Brasil (BRL) | 150 | **0** | 123 = 123 | 71 = 71 | igual |
| Lucky Manila (PHP) | 150 | **0** | 117 = 117 | 53 = 53 | igual |

### Desempenho (processo único, workers embutidos, máquina de desenvolvimento)

| Medida | Resultado |
|---|---|
| Ingestão + processamento de 48.809 eventos (3.200 jogadores, 45 dias) | 311 s de janela total → **~157 eventos/s**; fila zerou 3 min após o fim do envio |
| Total acumulado | **110.552 eventos, 10.100 jogadores, 0 falhas** |
| `/board` de uma casa com 10 mil jogadores | p50 **170 ms** (máx. 180) |
| `/board` todas as casas | p50 290 ms (máx. 359) |
| `/dashboard/summary` (casa / todas) | p50 239 ms / 193 ms |
| Lista de jogadores / busca por nome | p50 76 ms / 56 ms |
| Coluna paginada (`/board/column/frio`) | p50 12 ms |
| Exportação CSV de 10.105 linhas (1,9 MB) | **670 ms** |

### Checagens rápidas de proteção (complementam o A1)

`/auth/me` sem sessão → 401 · mutação sem `X-CRM-Request` → 403 · corpo `form-urlencoded` → 415 · `Origin` de outro site → 403 · corpo de 400 KB → 413.

## Defeitos

### D1 — ALTO · Autoexclusão (e KYC) usa o evento que chegou por último, não o que aconteceu por último
- **Onde:** `apps/api/src/engine/processor.service.ts` (case `autoexclusao` e `kyc`): `update players set self_excluded = ev.active` sem comparar `occurred_at`.
- **Passos:** cadastro → `autoexclusao active=true` (−0,3 h) → `autoexclusao active=false` (−0,1 h) → chega atrasado um `autoexclusao active=true` com `occurred_at` de −5 h.
- **Esperado:** `selfExcluded=false` (vale o `occurred_at` mais recente, como diz o contrato v1).
- **Obtido:** `selfExcluded=true`.
- **Por que é ALTO:** o caso simétrico é perigoso — um `active=false` antigo chegando atrasado **reativa** um jogador que se autoexcluiu depois, e ele volta a receber disparos (jogo responsável/compliance). O mesmo vale para `kyc` (um "pendente" atrasado pode desfazer um "aprovado").
- **Correção sugerida:** guardar `self_excluded_at`/`kyc_at` e só aplicar se `occurred_at` ≥ o guardado; em empate ou dúvida, manter a autoexclusão ativa (lado seguro). Teste de regressão nos dois sentidos.

### D2 — MÉDIO · Regras de temperatura editadas demoram até 5 min para aparecer no Kanban
- **Onde:** `apps/api/src/brands/brands.service.ts` (`update`): ao mudar regras só marca `next_eval_at = agora`; a reavaliação espera a varredura de 5 min.
- **Passos:** jogador com depósito há 5 dias (Morno) → PATCH com `hotMaxDays: 6`.
- **Esperado:** passa a Quente em segundos (ou o painel avisa "reavaliando N jogadores").
- **Obtido:** continua Morno por ~4,5 min; mudou às 00:42:09 após a edição às 00:37:46. Na demo parece que a configuração "não funcionou".
- **Correção sugerida:** enfileirar a reavaliação da casa na hora (em lotes) e devolver/emitir progresso via WebSocket.

### D3 — BAIXO · Chargeback não muda total depositado nem métricas do jogador
- `chargeback` incrementa `chargebacks`, mas `total_deposited`, ticket médio, selo de valor e receita em risco continuam contando o depósito estornado. Pode ser intencional (o contrato usa chargeback para comissão), mas o painel deveria mostrar o valor líquido ou um selo "chargeback" na ficha/card. Decisão de produto.

### D4 — BAIXO · Vazão de ~140–160 eventos/s em processo único
- Com rajadas de 50 mil eventos a fila acumula 3–5 min. Suficiente para a demo e para casas médias; para casas grandes, medir com `dev:split` (worker separado) e tornar a concorrência dos workers configurável/documentada.

## Observações

- **Jogadores estrangeiros na casa BR** (celular +84, +63…) são gerados de propósito pelo simulador — não é defeito.
- **Árvore em edição:** além do arranque instável citado, os testes da API estavam com 3 arquivos falhando (`demo-clock`, `ingest`, `security`) antes desta rodada — trabalho em curso do B1. Não reexecutei para não concorrer no banco `crm_test`.
- **Efeitos colaterais:** banco `crm_qa` e Redis db 5 criados e populados (pode apagar). Ao encerrar a API de QA usei `pkill -f dist/src/main.js`, que também derrubaria uma API de desenvolvimento rodando na `:4000` se houvesse alguma naquele momento (no início do QA não havia).
