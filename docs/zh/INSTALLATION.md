# 部署安装 —— 分步指南

> **系统如何运作:** 您获得**源代码**,并安装在**自己的服务器**上。数据由您自己掌控,**由卖方直接提供技术支持**(WhatsApp 和 Telegram,在面板中设置)。为了让您尽量少依赖支持,面板内置了首次配置向导、视频与文字教程(「教程」菜单),以及带自动回滚的更新脚本(`infra/update.sh`,见 [`UPDATING.md`](UPDATING.md))。
>
> **评估访问权限**由产品所有者在所有者中心通过专属邀请发放。受邀者自行创建密码，评估期限可单独设置；不提供固定期限的公开注册。托管评估可以使用合成数据，也可以接入真实业务。在此模式下，数据存储在评估服务器的独立租户中；正式运营时，请按照本指南将 CAIYUAN 安装到贵公司的服务器。详见 [`OPERACAO-TRIAL.md`](../OPERACAO-TRIAL.md)。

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
./infra/install.sh --tunnel --host crm.yourbrand.com
# 安装程序会在不回显的情况下提示输入令牌。非交互运行时，请通过环境变量提供 TUNNEL_TOKEN。
```

如需避免令牌进入终端历史记录，可在输入时关闭回显，并且只导出变量名：

```bash
read -r -s -p "Cloudflare Tunnel 令牌：" TUNNEL_TOKEN; printf '\n'
export TUNNEL_TOKEN
./infra/install.sh --tunnel --host crm.yourbrand.com
unset TUNNEL_TOKEN
```

安装脚本会：
1. 引导您选择访问方式、主机名、语言和管理员邮箱。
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
3. 生成 age 密钥对：

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup keygen
```

将私钥保存在服务器之外，并把输出的公钥 `age1...` 记下来。

4. 编辑 `.env`，填入：

```
R2_BUCKET=crm-backups
R2_ENDPOINT=https://<账号ID>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
BACKUP_AGE_RECIPIENT=age1...   (公钥)
```

5. 再执行一次 `./infra/install.sh`（检测到 R2 和 age 公钥配置后会自动开启备份）。

备份每天 UTC 3:00 运行，文件离开服务器前会使用 `age` 加密。服务器只保存公钥（`BACKUP_AGE_RECIPIENT`）；私钥请保存在服务器之外。请在 R2 中配置生命周期规则来保留或删除旧对象；CRM 默认不会删除旧备份。

立即备份一次：

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup once
```

恢复（会覆盖当前数据）：

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup-restore run --build --rm backup-restore restore crm/YYYY-MM-DDTHHMMSSZ.dump.age
```

验证或恢复前，请临时将私钥放到 `infra/backup/keys/age.key`，完成后立即从服务器删除。每月运行 `backup verify` 检查对象能否解密并读取。日常备份容器仍为只读；恢复会在一次性容器中使用 `crm_owner` 角色，并替换对应的数据库对象。请先停止应用并核对备份文件名。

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

---

## 按操作系统进行引导安装

`infra/install.sh` 会引导您选择访问方式（Cloudflare Tunnel、直接 HTTPS 或仅用于测试的本地模式）、域名/主机名、语言和管理员邮箱。启动前会检查 CPU、内存、可用磁盘、Docker、Compose v2、OpenSSL 和端口冲突。最低要求：2 vCPU、4 GB 内存、40 GB 可用空间。首次运行会创建管理员；初始密码只在终端显示一次，首次登录后必须修改。重复运行会保留现有密钥和账号。

请使用提供给客户的源代码包（或获授权的 Git 地址），并在包的根目录运行安装程序。非交互示例：`./infra/install.sh --local --lang zh-CN --admin-email admin@example.com`（本地模式仅供测试）。生产环境请使用 `./infra/install.sh --tunnel --host crm.example.com`（通过环境变量提供 `TUNNEL_TOKEN`）或 `--domain crm.example.com --email it@example.com`。请勿将令牌作为命令行参数传递。

### Ubuntu Server 22.04/24.04 与 Debian 12

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
# 退出 SSH 并重新登录；解压源代码包并进入目录
cd crm
./infra/install.sh --lang zh-CN --admin-email admin@example.com
```

推荐选择 Tunnel，避免开放端口；直接 HTTPS 则需先配置 DNS 并允许 TCP 80/443。预期屏幕显示 `Preflight: 2 vCPU · 4 GB RAM · 40 GB free`、Docker/Compose 检查通过、系统运行，以及最终 URL。错误处理：`permission denied ... /var/run/docker.sock` → 执行 `usermod` 后重新连接 SSH；`docker: 'compose' is not a docker command` → 安装/更新 Docker Engine 和 Compose v2 插件；`port 80/443 is already in use` → 选择 Tunnel 或释放端口；内存不足 → 升级 VPS。

### Rocky Linux 9 与 AlmaLinux 9

```bash
sudo dnf install -y dnf-plugins-core curl git openssl
sudo dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
# 重新连接 SSH，解压源代码包并进入目录
cd crm
./infra/install.sh --lang zh-CN --admin-email admin@example.com
```

在云服务商/服务器防火墙中允许 SSH；直接 HTTPS 还需允许 TCP 80/443。预期结果是预检通过并显示 `Pronto!`。错误处理：`No match for argument: docker-ce` → 检查 RHEL 仓库并运行 `sudo dnf makecache`；`Unit docker.service not found` → 安装 `docker-ce` 和 `containerd.io`；`permission denied` → 执行 `usermod` 后重新连接，或使用 Docker 用户组账号。

### Amazon Linux 2023

```bash
sudo dnf update -y
sudo dnf install -y docker git openssl
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
# 重新连接 SSH，解压源代码包并进入目录
cd crm
./infra/install.sh --lang zh-CN --admin-email admin@example.com
```

在 Security Group 中将 SSH 限制为技术人员 IP。直接 HTTPS 需要添加 TCP 80/443；Tunnel 不需要公开入站端口。错误处理：`docker: command not found` → `sudo dnf install -y docker`；`permission denied` → 执行 `usermod` 后重新连接 SSH；缺少 `docker compose` → 更新 Amazon Linux 2023 Docker 软件包并确认 `docker compose version`。

### 宝塔面板 (aaPanel / BT Panel)

推荐保留 aaPanel 的 Nginx 正常运行，并使用 Tunnel 避免 80/443 端口冲突。在面板中打开 **软件商店 → Docker 管理器**，安装/启用 Docker Engine，并在 SSH root 终端确认 `docker compose version`。将源代码包解压到 `/opt/crm`，运行：

```bash
cd /opt/crm
chmod +x infra/install.sh scripts/doctor.sh
./infra/install.sh --lang zh-CN --admin-email admin@example.com
```

选择 Cloudflare Tunnel，创建公共主机名，并在 Compose 的 `cloudflared` 服务中将其路由到 `HTTP proxy:80`。不要在 aaPanel 中将 CRM 反向代理到 80/443，也不要停止面板 Nginx。错误处理：`address already in use` → 选择 Tunnel；Compose v2 不可用 → 更新 Docker Manager 并检查 `docker compose version`；Tunnel 主机名返回 502 → 检查 Tunnel 状态和目标 `proxy:80`。

### Windows 11 + WSL2 + Docker Desktop

以管理员身份打开 PowerShell：

```powershell
wsl --install -d Ubuntu-24.04
```

按提示重启，完成 Ubuntu 用户创建并安装 Docker Desktop。在 **Settings → Resources → WSL Integration** 中启用 Ubuntu-24.04。打开 Ubuntu (WSL)，将源代码包放入 Linux 文件系统（例如 `~/crm`），然后在 Linux 终端中执行，不要在 PowerShell 中运行：

```bash
cd ~/crm
./infra/install.sh --local --lang zh-CN --admin-email admin@example.com
./scripts/doctor.sh
```

在 Windows 浏览器打开 `http://localhost:8080`。此模式仅用于测试，请勿使用真实数据。错误处理：`docker: command not found` → 启用 WSL Integration 并重启 Docker Desktop；`Cannot connect to the Docker daemon` → 打开 Docker Desktop 并等待就绪；`wsl --install` 失败 → 更新 Windows 并启用 Virtual Machine Platform。

### Windows Server 2022 + WSL2

Docker Desktop 官方不支持 Windows Server。请在 WSL2 中安装 Ubuntu，并在该发行版**内部安装 Docker Engine**。在管理员 PowerShell 中根据公司策略启用 WSL2 并安装 Ubuntu。在 Ubuntu WSL 中：

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl openssl
curl -fsSL https://get.docker.com | sudo sh
sudo service docker start
sudo usermod -aG docker "$USER"
# 关闭并重新打开 Ubuntu WSL；将源代码包解压到 ~/crm
cd ~/crm
./infra/install.sh --local --lang zh-CN --admin-email admin@example.com
./scripts/doctor.sh
```

在 Windows 浏览器打开 `http://localhost:8080`，仅用于测试。`wsl --status` 未显示版本 2 → 将 WSL2 设为默认并转换发行版；Docker daemon 无法连接 → 在 WSL 中执行 `sudo service docker start`；缺少 Compose → 用官方脚本更新 Docker Engine。生产环境请使用受支持的 Linux Server。

### macOS（仅供测试）

安装并打开 Mac 版 Docker Desktop，等待显示 **Engine running**，然后在本机解压源代码包。在 Terminal 中：

```bash
cd crm
./infra/install.sh --local --lang zh-CN --admin-email admin@example.com
./scripts/doctor.sh
```

打开 `http://localhost:8080`。macOS 仅用于本地评估，不用于生产托管。`Cannot connect to Docker daemon` → 打开 Docker Desktop；`no space left on device` → 至少释放 40 GB 并清理未使用的镜像；`port is already allocated` → 关闭占用 8080 的进程后重试。

### 安装后诊断

在 Linux、macOS 和 WSL2 中运行 `./scripts/doctor.sh`；在 PowerShell 中，从代码包目录运行 `./scripts/doctor.ps1`。示例：

```text
PASS  PostgreSQL accepts connections
PASS  Redis responds PONG
PASS  API and proxy health check succeeded
PASS  Event endpoint received the test probe and validated the request
PASS  HTTPS is valid and public service is reachable
Summary: PASS / WARN / FAIL counts
Secret-free report: /tmp/crm-doctor-....txt
```

无签名的事件探测应被拒绝（401/403），这表示已到达事件接口且签名保护正在生效。要确认真实测试事件，请按照 [`EVENT-CONTRACT-V1.md`](EVENT-CONTRACT-V1.md) 操作，并使用“集成 → 验证集成”。报告不包含 `.env`、密码、token 或密钥；只将报告发送给支持人员。PostgreSQL 或 Redis 检查失败时，查看 `docker compose -f infra/docker-compose.yml --env-file .env ps` 和对应服务日志。HTTPS 失败时，检查 DNS、Tunnel/证书和防火墙。授权未激活时，在 **设置 → 授权** 中上传授权文件。

教程：**教程**菜单中的 `install-ubuntu`、`install-baota`、`install-windows`、`install-cloud`、`connect-platform` 和 `update-and-backup`（视频与字幕文件另行发布；脚本已提供）。
