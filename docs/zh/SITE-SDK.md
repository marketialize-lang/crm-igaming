# 站点 SDK：网页通知（Web Push）与弹窗，使用会员令牌

> 本系统运行在**您自己的服务器**上，由卖方直接提供支持。由站点的开发人员按本指南操作。
> 译自 `apps/site-sdk/README.md`（以葡萄牙语原文为准）。

一个轻量脚本（无依赖），由站点开发人员加到站点中，让 CRM 可以**不产生 WhatsApp 费用**地联系会员：**网页通知（Web Push）**和**站内弹窗**。邮件无需在站点上做任何事（只需注册时获得同意）。

运行 `pnpm --filter @crm/site-sdk build`，并发布 `dist/` 中的内容：

| 文件 | 发布位置 |
|---|---|
| `crm-site.js` | 站点任意目录（用 `<script>` 加载） |
| `crm-sw.js` | **站点根目录**（`https://yourbrand.com/crm-sw.js`）：Service Worker 的作用域必须覆盖所有页面 |
| `sign-token.mjs` | 仅放在站点的**服务器**上（如何生成会员令牌的示例） |

## 1. 在 CRM 面板中（安装所有者）
1. 站点的**渠道**：开启**网页通知**和/或**弹窗**（`PUT /brands/:brandId/channels/push` 和 `/popup`，或在页面上操作）。本安装的 VAPID 密钥会自动生成（也可在 `.env` 中设置 `VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY`、`VAPID_SUBJECT`）。
2. 获取站点集成密钥的**公钥**（`X-Brand-Key`）和**密钥**（与发送事件所用的相同）。密钥**绝不能**放到浏览器中。
3. CRM 必须使用 **HTTPS**，并且代理需把 `/api/*`、`/r/*`（追踪链接）和 `/e/*`（退订与邮件打开）转发到 API。
4. 在站点的「允许的链接」中登记站点域名：消息中的链接只会指向允许的域名。

## 2. 在站点服务器上：生成会员令牌
会员登录或注册时，**站点服务器**生成一个用 HMAC-SHA256 签名的短令牌，并交给页面：

```
payload = base64url( JSON{ "p": "<player_id>", "e": <过期时间，Unix 秒> } )
token   = payload + "." + base64url( HMAC_SHA256( 密钥, "site-player.v1:" + 公钥 + ":" + payload ) )
```
- `player_id` = 站点向 CRM 发送事件时使用的**同一个** `player_id`。
- 最长有效期 24 小时（API 默认值 `SITE_TOKEN_TTL_SEC`；每次登录时更新）。吊销：`POST /brands/:id/channels/site-tokens/:playerId/revoke` 返回新的 `version`；用它重新签名（`signPlayerToken({ ..., version })`）。
- 令牌只对该站点的公钥有效。被篡改、已过期或属于其他站点的令牌会收到 `401`。

Node：`import { signPlayerToken } from "./sign-token.mjs"; signPlayerToken({ secret, publicKey, playerId, ttlSeconds: 86400 })`

PHP：
```php
$payload = rtrim(strtr(base64_encode(json_encode(['p' => (string)$playerId, 'e' => time() + 86400])), '+/', '-_'), '=');
$sig = rtrim(strtr(base64_encode(hash_hmac('sha256', "site-player.v1:$publicKey:$payload", $secret, true)), '+/', '-_'), '=');
$token = "$payload.$sig";
```
Python：
```python
import base64, hashlib, hmac, json, time
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
payload = b64(json.dumps({"p": str(player_id), "e": int(time.time()) + 86400}, separators=(",", ":")).encode())
token = payload + "." + b64(hmac.new(secret.encode(), f"site-player.v1:{public_key}:{payload}".encode(), hashlib.sha256).digest())
```

## 3. 在站点上：引入并启动
```html
<script src="/crm-site.js" defer></script>
<script>
  window.addEventListener("load", function () {
    CrmSite.init({
      apiUrl: "https://crm.yourbrand.com/api/v1",
      brandKey: "<站点公钥>",
      playerToken: "<服务器生成的令牌>",   // 或 getPlayerToken: async () => fetch("/my-token-endpoint").then(r => r.text())
      serviceWorkerPath: "/crm-sw.js"      // 默认值
    });
  });
</script>
```
没有已登录会员时，**不要调用** `init`。退出账号时：`CrmSite.setPlayerToken(null)`。

## 4. 在合适的时机请求通知权限
请在**注册完成后立即**调用（或放在「开启提醒」按钮上），不要在打开页面时调用（浏览器会惩罚，会员也会拒绝）：

```js
CrmSite.requestPush().then(function (status) { /* "subscribed" | "denied" | "dismissed" | "unsupported" | "disabled" | "failed" */ });
```
SDK 会请求权限、注册 Service Worker、创建订阅并发送给 CRM。如果注册信息仍在 CRM 队列中（`player_not_found`），会自动重试（2 秒、5 秒、10 秒）。已授权的会员每次访问时都会静默续订。

## 5. 弹窗
渠道开启后，SDK 会在启动时以及标签页重新获得焦点时获取该会员下一条待显示的消息（`popupPollSeconds: 60` 表示每分钟查询一次）。弹窗使用 Shadow DOM（不会破坏站点的 CSS），显示标题、正文和带追踪链接的按钮，并记录**已展示**和**已点击**。如需自定义样式：`onPopup(msg, { shown, clicked })`。

## 6. 会员偏好
`CrmSite.optOut("webpush" | "popup" | "email")`（例如「我的通知」页面）。会员在浏览器中重新订阅后，Web Push 会重新启用。

## 限制与注意事项
- iPhone 上的 Safari 只有在站点**添加到主屏幕**（PWA）后才能接收 Web Push。
- 拒绝过权限的会员，站点无法再次询问（由浏览器决定）。
- 已过期的订阅（推送服务返回 HTTP 404/410）会被 CRM 自动清除。
- 弹窗只发给最近 30 天内在站点上出现过的会员；默认有效期 72 小时（`ttlHours`）。
- 邮件：请为发件域名配置 SPF、DKIM 和 DMARC；「已送达」指被 SMTP 服务器接收（退信取决于服务商），「已打开」依赖图片加载（可能因隐私保护而偏高）。

## SDK 使用的公开 API（不使用脚本时参考）
前缀 `/api/v1/public/site`，CORS 开放，不使用 Cookie。请求头：`X-Brand-Key: <公钥>` 和 `Authorization: Bearer <令牌>`（`config` 和 `track` 除外）。

| 路由 | 请求体 | 响应 |
|---|---|---|
| `GET /config` | 无 | `{ vapidPublicKey, push:{enabled}, popup:{enabled} }` |
| `POST /push/subscribe` | `{ subscription:{endpoint,keys:{p256dh,auth}}, userAgent?, language? }` | `201 { ok }`（`404 player_not_found`：请重试） |
| `POST /push/unsubscribe` | `{ endpoint }` | `{ ok, removed }` |
| `POST /optout` | `{ channel:"email"\|"webpush"\|"popup" }` | `{ ok }` |
| `GET /popup/next` | 无 | `{ message: { id, title, body, url, lang, expiresAt, token } \| null }` |
| `POST /track` | `{ token, event:"shown"\|"clicked" }`（消息令牌） | `{ ok }` |
