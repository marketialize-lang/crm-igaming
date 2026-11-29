# 部署安装 —— 分步指南

> **系统如何运作:** 您获得**源代码**,并安装在**自己的服务器**上。数据由您自己掌控,**由卖方直接提供技术支持**(WhatsApp 和 Telegram,在面板中设置)。为了让您尽量少依赖支持,面板内置了首次配置向导、视频与文字教程(「教程」菜单),以及带自动回滚的更新脚本(`infra/update.sh`,见 [`UPDATING.md`](UPDATING.md))。
>
> **7 天试用** = **安装在您自己服务器上的试用授权**,安装步骤与下文完全相同;收到正式授权后,在 *设置 > 授权与更新* 中上传即可,无需重装。「托管免费试用」模式(`install.sh --trial`,见 [`../OPERACAO-TRIAL.md`](../OPERACAO-TRIAL.md))是**可选项,并非主要模式**:仅供希望在自有基础设施上提供演示的卖方使用,买家无需关注。

预计用时：**30 分钟**。需要准备：

- 一台 **Linux 服务器**（VPS）：2 核 CPU、4 GB 内存、40 GB 硬盘（Ubuntu 22.04 或 24.04）。任意云厂商都可以（Hetzner、DigitalOcean、Vultr、AWS Lightsail……）。站点多、量大时建议 4 核 8 GB。
- 一个**免费的 Cloudflare 账号**，并已接入你的域名（例如 `yourbrand.com`）。
- 能用 SSH 登录服务器。

整体架构：

```
会员 → 站点平台 ──事件──┐
                        ▼
互联网 → Cloudflare（HTTPS、防护）→ Tunnel → 服务器：反向代理 → 后台 + API → Postgres / Redis
```

**Cloudflare Tunnel** 让服务器和 Cloudflare 打通，**不需要开放任何端口**。免费获得 HTTPS 域名和攻击防护。

---

## 第 1 步 —— 在服务器上安装 Docker

SSH 登录服务器后执行：

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

退出 SSH 再重新登录，让权限生效。

## 第 2 步 —— 把系统代码放到服务器

```bash
git clone <你的仓库地址> crm
cd crm
```

（也可以用 SFTP 上传代码目录。）

## 第 3 步 —— 在 Cloudflare 创建 Tunnel

1. 打开 **dash.cloudflare.com** → **Zero Trust** → **Networks** → **Tunnels** → **Create a tunnel**。
2. 选择 **Cloudflared**，起个名字（例如 `crm`），下一步。
3. 在安装页面**只复制 token**（`--token` 后面那串长字符）。Cloudflare 给出的安装命令不用执行。
4. 在 **Public Hostname** 里添加：
   - **Subdomain**：`crm` · **Domain**：`yourbrand.com`
   - **Service**：`HTTP` · **URL**：`proxy:80`
5. 保存。

## 第 4 步 —— 安装

```bash
./infra/install.sh --tunnel 在这里粘贴TOKEN
```

安装脚本会：
1. 询问对外访问地址（例如 `https://crm.yourbrand.com`）和后台的基准币种。
2. 生成 `.env` 文件，所有密码和密钥都**随机生成**（请另存一份到服务器以外的安全位置）。
3. 构建并启动全部服务：数据库、队列、API、后台、反向代理和 Tunnel。
4. 执行数据库迁移。
5. 显示后台访问地址。

如果还想创建**演示**账号和演示站点：

```bash
./infra/install.sh --seed-demo
```

## 第 5 步 —— 首次登录

1. 打开 `https://crm.yourbrand.com`。
2. 用安装结束时显示的管理员账号登录，并**立即修改密码**。
3. 在 **站点设置 → 站点** 里创建你的站点（名称、币种、时区、语言）。
4. 在 **接口对接 → API密钥** 生成密钥，连同 [`EVENT-CONTRACT-V1.md`](EVENT-CONTRACT-V1.md) 对接文档一起交给平台技术。

---

## 自动备份到 Cloudflare R2（推荐）

1. 在 Cloudflare：**R2** → **Create bucket**（例如 `crm-backups`）。
2. **R2** → **Manage R2 API Tokens** → 创建一个只对这个 bucket 有 **Object Read & Write** 权限的 token。记下 **Access Key ID**、**Secret Access Key** 和 **endpoint**（`https://<账号ID>.r2.cloudflarestorage.com`）。
3. 编辑 `.env`，填入：

```
R2_BUCKET=crm-backups
R2_ENDPOINT=https://<账号ID>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
```

4. 再执行一次 `./infra/install.sh`（检测到 R2 配置后会自动开启备份）。

每天 UTC 3:00 自动备份，备份文件用 `.env` 里的 `BACKUP_PASSPHRASE` **加密后**才离开服务器，超过 30 天的自动删除。**`BACKUP_PASSPHRASE` 一定要另存到服务器以外：丢了就无法恢复。**

立即备份一次：

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup once
```

恢复（会覆盖当前数据）：

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup restore crm/2026-11-18T030000Z.dump.enc
```

---

## 日常运维命令

```bash
# 查看服务是否都在运行
docker compose -f infra/docker-compose.yml --env-file .env ps

# 查看 API 日志
docker compose -f infra/docker-compose.yml --env-file .env logs -f api

# 升级到新版本
./infra/update.sh package.tar.gz        # 或:./infra/update.sh --git(更新指南:docs/zh/UPDATING.md;失败时自动回滚)

# 停止所有服务（数据会保留）
docker compose -f infra/docker-compose.yml --env-file .env down
```

## 不用 Cloudflare（仅限测试）

不配置 Tunnel 时，后台地址是 `http://<服务器IP>:8080`，**没有 HTTPS**，只能用于测试。如果只想让服务器本机访问，在 `.env` 里设置 `HTTP_BIND=127.0.0.1`。

## 大流量部署

把队列处理和 API 拆开：

1. 在 `.env` 里设置 `RUN_WORKERS=0`。
2. 用 `scale` 配置启动：

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile scale up -d
```

## 用模拟器做演示

模拟器是一个"假站点"，会向 CRM 推送注册和充值事件。先给测试站点生成一个 API 密钥，把 `SIM_BRAND_KEY` 和 `SIM_SECRET` 写进 `.env`，然后执行：

```bash
# 300 个会员，带 60 天历史数据
docker compose -f infra/docker-compose.yml --env-file .env --profile demo run --rm simulator --players 300 --seed-days 60

# 实时模式：新注册和充值不断进来（每分钟模拟 1 天），持续 30 分钟
docker compose -f infra/docker-compose.yml --env-file .env --profile demo run --rm simulator --live --players 120 --speed 60 --duration 1800
```

## 安全 —— 默认已配置

- Postgres 和 Redis **不对公网开放**（内部网络，不能出网）。
- API 使用**没有表所有者权限**的数据库账号，并受站点间隔离（行级安全 RLS）约束。
- 所有密码和密钥由安装脚本随机生成；`.env` 只有文件所有者可读。
- 容器以非 `root` 用户运行。
- 备份加密后才离开服务器。
