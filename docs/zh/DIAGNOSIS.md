# 免费诊断(`pnpm diagnostico`)

在**运营商自己的服务器**上运行,基于 30-90 天的导出文件或 CAIYUAN 自身数据库,生成 **pt-BR、en、zh-CN** 三语 HTML 报告(安装了 Chromium/Chrome 时还会生成 PDF)。**数据不出服务器**:代码不使用网络。

```bash
pnpm diagnostico --in ./my-export --lang all --out ./report         # 文件导出
pnpm diagnostico --db --tenant <uuid> --days 60                     # CAIYUAN 数据库(只读)
pnpm diagnostico --in ./my-export --check                           # 仅校验格式和个人信息
pnpm diagnostico --in docs/exemplos/diagnostico                     # 示例导出(由模拟器生成)
```

选项:`--lang pt|en|zh|all`、`--pdf`、`--currency`、`--migrate 10,25,50`(迁移到免版税游戏的 %)、`--sla 24`、`--pilot-days 30`、`--holdout 10`、`--fee 15`。

## 个人信息会被拒绝
导出必须**假名化**:`player_id` 是哈希/UUID,绝不能是手机号、邮箱、姓名或证件号。只要任一文件含有手机、邮箱、姓名、证件、地址或 IP 列,或单元格内容像邮箱、手机号、证件号,命令就会**拒绝**(退出码 2),以三种语言列出问题,且**不写入任何文件**。

## 格式(UTF-8 CSV 带表头;分隔符 `,` `;` 或制表符;或同名键的单个 JSON)
| 文件 | 列(**粗体**为必填) |
|---|---|
| `players.csv` | **player_id**, registered_at, country, source |
| `deposits.csv`(必需) | **player_id**, **at**, **amount**, currency, status(`confirmado`\|`pendente`\|`falhou`,也接受英文同义词), method |
| `withdrawals.csv` | **player_id**, **requested_at**, **amount**, status(`solicitado`\|`pago`\|`recusado`\|`cancelado`), paid_at, method |
| `bonuses.csv` | **player_id**, **at**, **amount**, kind, campaign |
| `bets.csv`(按游戏/供应商) | **game_id**, **stake**, **payout**, player_id, date, provider, bets_count |
| `costs.csv` | **type**, **key**, **value** |

日期用 ISO 8601;小数点用 `.`;所有金额同一币种。`costs.csv` 支持 `royalty_pct`(key = 供应商)、`creator_provider`(key = 免版税供应商)、`payment_fee_pct` 与 `tax_pct`(key `*`)、`channel_balance`(key = 方式/通道,value = 余额)、`sla_hours` 与 `license_cost_month`(key `*`)。缺少 `bets.csv` 或 `costs.csv` 时,报告会跳过相关章节并提示。

## 报告内容
1. **风险资金**:平均单笔 × 30 天预期充值 × 风险系数(符合节奏为 0,达到间隔 3 倍为 1),上限为该会员在区间内的充值额;大户 = 前 5%。
2. **可能发给「本来就会充值」会员的红利**:红利后的下一笔充值落在该会员自身此前节奏的 1.25 倍内。**这只是迹象,不是证明:证明需要 holdout。**
3. **亏损会员**:每位会员的 GGR − 红利 − 版税 − 手续费 − 税。
4. **版税**:按供应商统计,以及将 X% 的 GGR 迁移到免版税游戏的收益。
5. **提款流动性**:日均与日高峰、待处理、出款时间、各通道余额覆盖天数。
6. **联合决策**:可编辑的带对照组付费试点方案:时长、holdout(10% + 全局 5%)、保守区间,仅对**已证明**的增量利润收费。
