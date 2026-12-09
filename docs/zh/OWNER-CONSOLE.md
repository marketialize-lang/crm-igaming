# 独立的产品所有者管理中心

CAIYUAN 管理中心使用独立域名，例如 `https://owner.example.com`，拥有与客户 CRM 分开的登录和导航。

## 启用

1. 将 `PRODUCT_OWNER_ADMIN_EMAIL` 设置为已获授权的 CAIYUAN `owner` 账户的准确邮箱。
2. 将 `OWNER_CONSOLE_HOST` 设置为纯主机名，例如 `owner.example.com`（不要填写 `https://` 或路径）。
3. 使用 `CRM_PROXY_MODE=tunnel` 时，在现有 Cloudflare Tunnel 中添加 Public Hostname，并将服务指向 `http://proxy:80`。
4. 使用 `CRM_PROXY_MODE=https` 时，Caddy 会服务这个额外主机名；其 DNS 记录必须指向服务器。
5. 运行项目的常规更新程序以重建 API 和 Web 应用并重启相关服务。访问 `https://owner.example.com`；本地开发访问 `http://localhost:8080/owner`。

分发给客户的安装默认将这两个变量留空。设置 `OWNER_CONSOLE_HOST` 后，API 的 CSRF 保护也只会允许该主机的 HTTPS 来源。独立域名不能代替 API 授权。会话 Cookie 仅限当前主机，因此 CRM 和所有者中心在浏览器中使用独立会话。

## 当前范围

中心显示商业指标、国家活动地球、可审计的销售与许可证节点，以及托管试用管理。地球只显示当前数据源中存在的活动，不会生成虚构事件，也不代表系统在处理付款。中心不会导入玩家数据或潜在客户凭据。

无效日期和时区会分别提示。如果指标无法加载，地图仍会显示不可用状态，不会伪造活动数据。
