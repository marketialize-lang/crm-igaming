# 免费诊断(`pnpm diagnostico`)

## 面板中的可视化诊断

打开**报表 → 运营诊断**,导入包含 CSV 的 ZIP、多个 CSV 文件,或包含模板数据表的单个 JSON。分析在浏览器本地运行:文件不会上传到 API,也不会存储在 CAIYUAN 中。每次最多导入 150 MB,ZIP 解压后最多 250 MB。

必须提供 `deposits.csv`。加入 `players.csv`、`withdrawals.csv`、`bonuses.csv`、`bets.csv` 和 `costs.csv` 可扩展分析范围。系统会自动识别常见字段名;如果无法识别导出文件,请下载页面显示的模板并调整列名。如果充值文件未注明币种,导入前请填写三位 ISO 币种代码。如果没有状态列,请明确确认导出文件只包含已确认存款；否则将拒绝导入,空白或未知状态不会被视为已付款。

校验后,选择开始日期、结束日期、IANA 时区,并按**日、周或月**汇总。面板可与紧邻的等长上一期间对比,并导出 CSV 或打印/另存为 PDF。所选日期和时区始终显示在报告中。

指标取决于提供的文件:充值与充值玩家数、平均单笔金额与频率、导出中**观察到的首次充值**及有注册数据时的转化率、观察窗口完整的 D1/D7/D30 留存、距上次充值天数和未活跃区间、已付款/待处理/拒绝提现及付款时间、GGR 和 RTP、彩金,以及按支付方式、来源、国家、活动和供应商的明细。GGR 不等于利润。NGR 是运营估算,仅在必要成本来源齐全时显示;固定成本仍可能未计入。缺失数据显示为不可用,不会当作零。

报告只显示汇总数据,并拒绝看起来包含个人信息的表头或单元格。请使用假名化的 `player_id`。首次充值和回访分析受导出文件中的历史范围限制:较短的导出无法证明生命周期 FTD,也无法显示数据开始之前的未活跃时间。平台本身不能证明已导出所选区间内的每一天；零表示文件中没有匹配行。请确认导出覆盖整个所选期间。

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

可视化导入接受 `YYYY-MM-DD` 日期;时间戳必须带 `Z` 或明确的时差偏移,例如 `2026-10-10T19:57:21-03:00`。不存在的日历日期和不带时区的时间戳会被拒绝,以避免事件被错误地归到其他日期。金额使用小数点 `.` 且保持同一币种。`costs.csv` 支持 `royalty_pct`(key = 供应商)、`creator_provider`(key = 免版税供应商)、`payment_fee_pct` 与 `tax_pct`(key `*`)、`channel_balance`(key = 方式/通道,value = 余额)、`sla_hours` 与 `license_cost_month`(key `*`)。缺少 `bets.csv` 或 `costs.csv` 时,报告会跳过相关章节并提示。

## 报告内容
1. **风险资金**:平均单笔 × 30 天预期充值 × 风险系数(符合节奏为 0,达到间隔 3 倍为 1),上限为该会员在区间内的充值额;大户 = 前 5%。
2. **可能发给「本来就会充值」会员的红利**:红利后的下一笔充值落在该会员自身此前节奏的 1.25 倍内。**这只是迹象,不是证明:证明需要 holdout。**
3. **亏损会员**:每位会员的 GGR − 红利 − 版税 − 手续费 − 税。
4. **版税**:按供应商统计,以及将 X% 的 GGR 迁移到免版税游戏的收益。
5. **提款流动性**:日均与日高峰、待处理、出款时间、各通道余额覆盖天数。
6. **联合决策**:可编辑的带对照组付费试点方案:时长、holdout(10% + 全局 5%)、保守区间,仅对**已证明**的增量利润收费。
