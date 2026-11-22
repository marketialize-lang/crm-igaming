# @crm/commission

Motor de comissão de influenciadores (spec fase 3 §3) e de 提成 de equipe (spec fase 4 §10). Funções **puras** (sem banco, sem relógio) e aritmética decimal exata (racional BigInt).

```
pnpm --filter @crm/commission test      # gabarito da spec + regressão do QA (src/test/a2-fase2.test.ts)
```

## Regras que não estão óbvias na spec

### Acordo trocado no meio do mês (C-1)
O **mês** é a unidade de cálculo: uma base por mês.
1. GGR, bônus e chargebacks somam os dias de todas as versões; taxa admin e imposto incidem sobre o **GGR do mês** (se > 0), repartido entre as versões pela proporção do GGR positivo de cada uma.
2. `base = NGR do mês (+ ajustes) + carry anterior`. `base ≤ 0` → comissão 0 (nunca há comissão em mês de NGR ≤ 0).
3. `base > 0` → `peso_v = max(0, NGR_v) / Σ max(0, NGR_w)`; `comissão = Σ peso_v × faixas_v(base)`.
4. Carry novo pela regra da versão vigente no último dia do mês.

Exemplo: v1 30% (01–14/03), v2 40% (desde 15/03), carry −1.000; +6.000 em 10/03 e +2.000 em 20/03 → NGR 8.000, base 7.000, pesos 75%/25% → 0,30 × 5.250 + 0,40 × 1.750 = **2.275,00**. Com +10.000 e −10.000 (qualquer ordem) → **0,00**, carry 0.

### CPA
- Janela de estorno (C-2): conta do **pagamento**; sem pagamento, do **fechamento** do período em que o CPA foi contado; pagamento depois do fim dessa janela não a reabre. `pagoEm` fica no `CarryState`.
- CPA liberado depois do fechamento (fraude descartada tarde) entra com `periodoRef` do período original; "teto" só quando o acordo tem teto (C-6).

### Hierarquia
- `baseOverride` do filho pode ser negativo (só estorno de CPA no mês): o pai recebe **estorno de override**, fora do mínimo garantido (C-5).
- Câmbio do override: taxa do último dia do mês ou a última disponível nos 31 dias anteriores (C-7).

### 提成 de equipe
- Desempate (C-3): contato válido mais recente; empate exato → **menor ID do atendente**.
- "% do líquido" (C-4): saque que chega após o fechamento vira ajuste (`ajusteSaques`) no período aberto, no atendente do período original, limitado à base líquida que aquele período pagou para o jogador; o valor pode ficar negativo.
