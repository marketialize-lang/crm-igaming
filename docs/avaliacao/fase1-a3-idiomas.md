# Fase 1 — A3: revisão dos textos do painel (中文 e English)

> Arquivos revisados: `apps/web/messages/zh-CN.json` e `en.json` (comparados chave a chave com `pt-BR.json`). Nenhum arquivo do painel foi editado.

## Veredito

**APROVADO COM AJUSTES.** As 3 línguas têm as mesmas chaves (nenhuma faltando). O chinês está natural, com os termos de back-office que um operador usa (站点, 会员, 首充, 二充, 待支付订单, 接口对接, API密钥, IP 白名单, 吊销, 自我排除, 营销授权). O inglês está correto e direto. Os ajustes abaixo são de terminologia (glossário da rodada 2) e de texto que não deve aparecer num produto vendido.

## Correções — 中文 (zh-CN)

| Chave | Atual | Sugerido | Motivo |
|---|---|---|---|
| `integrations.tf.cents_to_decimal` | 分 → 元 | 最小单位 → 标准金额 | "元" é só RMB; o sistema é multimoeda (INR, PHP, BRL, USD…) |
| `player.totalWithdrawn` | 累计提款 | 累计出款 | Na visão do operador o termo é 出款 (glossário rodada 2) |
| `listCols.source` · `player.source` | 来源 | 渠道 | Operadores chamam a origem do tráfego de 渠道 |
| `board.allSources` | 全部来源 | 全部渠道 | Idem |
| `dashboard.topSources` | 最佳来源 | 渠道排行 | Idem; "排行" é o padrão desses painéis |
| `dashboard.topSourcesDesc` | 带来最多充值的主播和广告 | 充值金额最高的主播和广告渠道 | Mais preciso |
| `roles.owner` | 老板 | 所有者（老板） | "老板" sozinho é coloquial demais para um papel de sistema; manter entre parênteses ajuda a reconhecer |
| `player.whatsappSoon` | WhatsApp 对话与群发将在第二阶段显示在这里。 | WhatsApp 对话与群发记录将显示在这里。 | Não citar "fase" para o cliente (ver nota geral) |
| `dashboard.revenueAtRisk` · `board.atRisk` · `player.revenueAtRisk` | 风险收入 | 风险金额 | "风险收入" é entendido, mas "风险金额" é mais claro para "dinheiro que pode ir embora"; manter igual nas 3 chaves |
| `card.daysWithout` | {days}天未充值 | {days} 天未充值 | Espaço entre número e unidade, igual ao resto da interface (`{days} 天`) |
| `card.overdue` | 已超期 {days}天 | 已超期 {days} 天 | Idem |

Termos verificados e mantidos: 注册未充值 (Novo), 火爆 / 热 / 温 / 冷 / 沉睡, 首充时长, 二充, 三充及以上, 待支付订单, 主播（KOL）, 回调地址, 事件推送地址, 中式指标模式, 克隆站点, 营销活动.

## Correções — English

| Chave | Atual | Sugerido | Motivo |
|---|---|---|---|
| `player.whatsappSoon` | WhatsApp conversations and broadcasts will appear here in Phase 2. | WhatsApp conversations and broadcasts will appear here. | Não citar "Phase 2" para o cliente |
| `listCols.deposits` | Dep. | Deposits | Abreviação desnecessária no cabeçalho da lista (há espaço) |
| `player.deposits730` | Dep. 7 / 30 days | Deposits (7d / 30d) | Mais legível |
| `listCols.daysWithout` | Days w/o dep. | Days since deposit | "w/o" soa informal |
| `dashboard.secondRate` | of first depositors came back | of first-time depositors made a 2nd deposit | Diz exatamente o que a taxa mede |

## Nota geral (pt, en, zh)

- **Não mostrar "Fase 2" / "第二阶段" na interface.** O cliente compra um produto; a palavra "fase" sugere coisa inacabada. Quando a função não existir, esconder o bloco ou usar "em breve" / "coming soon" / "即将上线". O mesmo vale para `pt-BR.json` (`player.whatsappSoon`).
- `board.dragWarn` diz "(once automation flows are active)" / "（流程启用后）": ok enquanto a régua não existe; remover quando a Fase 2 entrar.
- Glossário do projeto: alinhar `docs/GLOSSARIO.md` com as escolhas acima (渠道, 出款, 风险金额) para que painel, documentação e material de venda usem os mesmos termos.

## Documentação traduzida nesta rodada

- `docs/en/EVENT-CONTRACT-V1.md`, `docs/en/INSTALLATION.md`
- `docs/zh/EVENT-CONTRACT-V1.md`, `docs/zh/INSTALLATION.md`
- Os nomes de menu usados nos documentos seguem o painel: en "Integrations → API keys"; zh "接口对接 → API密钥", "站点设置".
- Os nomes de evento e valores de enum (`cadastro`, `deposito`, `esporte`, `recusado`…) ficaram em português de propósito (fazem parte do formato) e isso está avisado no topo das duas traduções.
