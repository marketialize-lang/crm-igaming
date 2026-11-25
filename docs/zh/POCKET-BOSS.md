# 口袋老板

老板用手机操作 CAIYUAN 财源:在 **Telegram**(老板自己的机器人)或 **WhatsApp**(老板自己 BM 上的号码)收到日报、警报和资金队列中最好的 3 个操作,并用简短指令回复。全部可在 **设置 > 口袋老板** 配置。

## 工作方式

- **仅限已绑定用户。** 在后台生成 6 位代码(10 分钟有效,仅限一次),发给机器人/号码即可绑定。未绑定者不会得到任何回复。多位老板和主管可各自绑定,各用各自的角色:每条消息都会重新读取权限。适用于老板、管理员、主管。
- **推送**(按用户):按所选时间和语言(pt/en/zh)发送昨日日报;警报(自动暂停、提款流动性、大户、充值下滑;可选支付与提款);以及资金队列最佳 3 个操作及预期价值。充值下滑 = 最近 6 小时低于前 7 天同一时段平均值的 X%(默认 40%)。
- **固定指令(无需 AI):** `今天`、`昨天`、`警报`、`队列`、`提款`、`帮助`、`语音`(葡语、英语别名同样可用)。自由文本交给 AI「问数据」(若已配置),只使用封闭的查询清单,绝不生成 SQL。
- **资金操作必须输入代码:** `队列` 返回最多 3 个操作;可执行的带 5 位代码(仅限一次、15 分钟有效、仅对发起请求的绑定有效;再次发送 `队列` 会使旧代码失效)。`批准 代码` 按后台同样的规则执行;`拒绝 代码` 放弃。没有权限(`profit.manage`)时不执行,代码也不会消耗。只能打开页面的操作显示「仅限后台」。审计日志记录用户与渠道(`pocket.approve`、`pocket.reject`、`pocket.link` 等)。
- **安全:** Telegram webhook 使用 `secret_token`;WhatsApp webhook 使用 `X-Hub-Signature-256` 签名(App Secret);令牌加密保存且永不返回;每个会话每分钟最多 20 条消息,15 分钟内最多 5 次代码尝试;文本不含玩家姓名、电话、邮箱或 ID。

## Telegram(老板的机器人)

1. 在 Telegram 里找 @BotFather,创建机器人并复制令牌。
2. 在 设置 > 口袋老板 > Telegram 粘贴令牌并保存。后台会自动注册 webhook(API 必须是公网 HTTPS:`PUBLIC_API_URL`,若 API 与面板同源则用 `PUBLIC_BASE_URL`)。
3. 点击「生成代码」,打开 `t.me/<bot>?start=<代码>`(或把 6 位数字发给机器人)。

## WhatsApp(老板的 BM)

1. 在 Meta BM 中准备一个 Cloud API 号码。填写 Phone number ID、永久访问令牌和 App Secret。
2. 在 Meta 应用里,把 webhook 设置为后台显示的 URL 和验证令牌(订阅 `messages` 字段)。
3. 创建并通过审核一个正文含 1 个变量的**实用类模板**(如「您的 CAIYUAN 日报:{{1}}」),并填写名称和语言。24 小时窗口关闭时,用它来开启对话。
4. **24 小时窗口:** 窗口内系统发送自由文本;窗口外只发送模板并暂存文本,老板回复任意消息后送达暂存文本。生成代码并把 6 位数字发到 BM 号码。

## 语音(可选)

未配置语音服务时只发文字。提供方:**无** 和 **通用 HTTP**:CRM 以 JSON `POST` `{"text": "...", "lang": "pt|en|zh", "locale": "pt-BR|en|zh-CN"}`(若设置了令牌则带 `Authorization: Bearer`),期望响应体为音频(`audio/*`)或 `{"audio_base64": "...", "mime": "audio/mpeg"}`。服务器安装了 `ffmpeg`(可选 `FFMPEG_PATH`)时以语音消息(OGG/Opus)发送,否则作为音频文件。用户可用 `语音` 指令或在后台开关。内网地址只接受 `localhost`/`127.0.0.1`。

### 把离线 Kokoro 作为本地服务

Kokoro 是可离线运行的开源 TTS(支持 pt、en、zh、es)。以兼容 OpenAI 的 `Kokoro-FastAPI` 为例:

```bash
docker run -d --name kokoro --restart unless-stopped -p 127.0.0.1:8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
```

它提供 `POST /v1/audio/speech`。CRM 的契约更简单,需要在前面放一个极小的适配器(Node,`kokoro-adapter.mjs`):代码见葡语文档 `docs/CHEFE-NO-BOLSO.md`,监听 `127.0.0.1:8881`,并把 HTTP 提供方设为 `http://127.0.0.1:8881/`。安装 `ffmpeg`(`apt install ffmpeg`)即可发送语音消息。声音名称请以您安装的 Kokoro 版本文档为准。

## 运维

- 调度器(worker)每分钟运行;日报每位用户每天一次,在其时区的所选小时之后发出。
- 解除绑定:在后台点垃圾桶图标,或删除该渠道。
- 迁移 `0026_chefe_no_bolso.sql`。API:`/api/v1/pocket/*`(后台)与 `/api/v1/public/pocket/{telegram|whatsapp}/<hook>`(webhook)。
