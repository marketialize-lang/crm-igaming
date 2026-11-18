# Simulador de casa de apostas (`@crm/simulator`)

Casa de apostas falsa que gera jogadores e eventos do **contrato v1** e envia assinados para o CRM.
Serve para testes automáticos (gabarito) e para a demonstração ao vivo.

```bash
pnpm --filter @crm/shared build && pnpm --filter @crm/simulator build
node apps/simulator/dist/cli.js --help
```

| Uso | Comando |
|---|---|
| Histórico de 60 dias, 300 jogadores, com gabarito | `node dist/cli.js --brand-key brk_live_x --secret y --players 300 --seed-days 60 --check gabarito.json` |
| Demo ao vivo (1 dia simulado por minuto, 10 min) | `node dist/cli.js --brand-key brk_live_x --secret y --live --players 80 --speed 60 --duration 600` |
| Só gerar, sem enviar | `node dist/cli.js --players 50 --out eventos.jsonl --check gabarito.json` |
| Testar idempotência | acrescente `--duplicates 0.1 --out-of-order` |
| Outro país/moeda | `--country PH`, `--country IN`, `--currency USDT` |

**Perfis**: casual, recorrente, baleia, caçador de bônus, some após o 1º depósito, nunca deposita, depósito pendente que não paga, recusado pelo gateway, autoexcluído e fraude de influenciador (mesmo aparelho e IP). Influenciadores `INF-0001…0005` legítimos e `INF-0666` fraudulento.

**Países**: BR, PH, IN, US, MX, ID, VN, TH, NG (nomes, celulares fictícios, moeda e fuso de cada um).

**Gabarito** (`--check`): totais (cadastros, FTD, 2º depósito, depósitos, soma, pendentes, autoexcluídos), contagem por temperatura, números por influenciador e, para cada jogador, nº de depósitos, total, temperatura esperada e se está perto de uma fronteira de temperatura (`borderline`).

**Relógio**: o simulador gera as datas a partir do "agora" da API (`GET /api/v1/clock`). Com a API em **modo demonstração** (`DEMO_MODE=1`, `DEMO_CLOCK_SPEED=1440`), o modo `--live` segue o relógio acelerado dela e os cards entram, esquentam **e esfriam** ao vivo. Sem modo demonstração, o `--live` comprime só o ritmo de chegada (`--speed`) e os eventos saem com o horário atual; Morno/Frio/Congelado vêm do histórico. O gabarito (`--check`) vale para a API em relógio normal.

Os celulares gerados são fictícios (EUA usam a faixa 555-01xx reservada para ficção) e não devem ser usados para envio real.
