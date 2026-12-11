# Installation — step by step

> **How the system works:** you receive the **source code** and install it on **your own server**. Your data stays with you and **support comes directly from the seller** (WhatsApp and Telegram, set in the panel). So you rarely need it, the panel ships a first-setup assistant, video and text tutorials (*Tutorials* menu) and an update script with automatic rollback (`infra/update.sh`, see [`UPDATING.md`](UPDATING.md)).
>
> **Evaluation access** is issued by the product owner from the Owner Console through an individual invitation. The invitee sets their own password and receives a custom duration; there is no public signup with a fixed trial period. A hosted evaluation can start with synthetic data or receive a real integration. In that mode, data is stored on the evaluation server in an isolated tenant; for production, install CAIYUAN on your company server using this guide. See [`OPERACAO-TRIAL.md`](../OPERACAO-TRIAL.md).

Estimated time: **30 minutes**. You will need:

- A **Linux server** (VPS) with 2 vCPU, 4 GB RAM and 40 GB disk (Ubuntu 22.04 or 24.04). Any provider works (Hetzner, DigitalOcean, Vultr, AWS Lightsail…). For many brands and high volume: 4 vCPU and 8 GB.
- A **free Cloudflare account** with your domain (e.g. `yourbrand.com`).
- Terminal access to the server (SSH).

The setup looks like this:

```
Player → brand platform ──events──┐
                                   ▼
Internet → Cloudflare (HTTPS, protection) → Tunnel → server: proxy → panel + API → Postgres / Redis
```

**Cloudflare Tunnel** connects your server to Cloudflare **without opening any port**. You get a domain with HTTPS and attack protection, for free.

---

## Step 1 — Install Docker on the server

SSH into the server and run:

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

Log out and back in so the permission takes effect.

## Step 2 — Copy the system to the server

```bash
git clone <your-repository-url> crm
cd crm
```

(Or upload the code folder via SFTP.)

## Step 3 — Create the Tunnel in Cloudflare

1. Go to **dash.cloudflare.com** → **Zero Trust** → **Networks** → **Tunnels** → **Create a tunnel**.
2. Choose **Cloudflared**, give it a name (e.g. `crm`) and continue.
3. On the install screen, **copy only the token** (the long string after `--token`). You don't need to run the command Cloudflare shows.
4. Under **Public Hostname**, add:
   - **Subdomain**: `crm` · **Domain**: `yourbrand.com`
   - **Service**: `HTTP` · **URL**: `proxy:80`
5. Save.

## Step 4 — Install

```bash
./infra/install.sh --tunnel --host crm.yourbrand.com
# The installer prompts for the token without echoing it. For non-interactive runs, provide TUNNEL_TOKEN in the environment.
```

To keep the token out of terminal history, you can also enter it without echo and export only the variable name:

```bash
read -r -s -p "Cloudflare Tunnel token: " TUNNEL_TOKEN; printf '\n'
export TUNNEL_TOKEN
./infra/install.sh --tunnel --host crm.yourbrand.com
unset TUNNEL_TOKEN
```

The installer:
1. Guides you through the access mode, hostname, language, and administrator email.
2. Generates the `.env` file with all passwords and keys **randomly** (keep a copy somewhere safe, off the server).
3. Builds and starts everything: database, queues, API, panel, proxy and Tunnel.
4. Runs the database migrations.
5. Prints the panel address.

To also create a **demo** account and brands:

```bash
./infra/install.sh --seed-demo
```

## Step 5 — First login

1. Open `https://crm.yourbrand.com`.
2. Log in with the admin user printed at the end of the install and **change the password**.
3. Create your brand in **Settings → Brands** (name, currency, time zone, language).
4. In **Integrations → API keys**, create a key and hand it to the platform developer together with the [`EVENT-CONTRACT-V1.md`](EVENT-CONTRACT-V1.md) guide.

---

## Automatic backups to Cloudflare R2 (recommended)

1. In Cloudflare: **R2** → **Create bucket** (e.g. `crm-backups`).
2. **R2** → **Manage R2 API Tokens** → create a token with **Object Read & Write** on that bucket only. Note the **Access Key ID**, **Secret Access Key** and the **endpoint** (`https://<account-id>.r2.cloudflarestorage.com`).
3. Edit `.env` and fill in:

```
R2_BUCKET=crm-backups
R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
```

4. Run `./infra/install.sh` again (it enables backups automatically when R2 is configured).

Backups run every day at 03:00 UTC and are encrypted with `age` before leaving the server. The server stores only the public key (`BACKUP_AGE_RECIPIENT`); keep the private key outside the server. Set an R2 lifecycle rule for retention; the CRM does not delete old objects by default.

Generate the age key pair:

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup keygen
```

Store the private key outside the server, then set `BACKUP_AGE_RECIPIENT` in `.env` to the public `age1...` key, along with the R2 settings above.

Back up now:

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup once
```

Restore (replaces current data):

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup-restore run --build --rm backup-restore restore crm/YYYY-MM-DDTHHMMSSZ.dump.age
```

Before verifying or restoring, temporarily place the private key at `infra/backup/keys/age.key`, then remove it from the server immediately after use. Run `backup verify` monthly to check that a stored object can be decrypted and inspected. The daily backup container remains read-only; restore runs in a one-shot container with the `crm_owner` role. It replaces matching database objects, so keep the application stopped and verify the object name first.

---

## Everyday commands

```bash
# Check that everything is up
docker compose -f infra/docker-compose.yml --env-file .env ps

# Follow the API logs
docker compose -f infra/docker-compose.yml --env-file .env logs -f api

# Update to a new version (automatic backup, migration, health check, rolls back by itself on failure)
./infra/update.sh package.tar.gz        # or: ./infra/update.sh --git   (guide: docs/en/UPDATING.md)

# Stop everything (data is kept)
docker compose -f infra/docker-compose.yml --env-file .env down
```

## Without Cloudflare (testing only)

Without the Tunnel, the panel runs on `http://<server-ip>:8080`, **without HTTPS**. Use it for testing only. To restrict it to the server itself, set `HTTP_BIND=127.0.0.1` in `.env`.

## High volume

To run queue processing separately from the API:

1. In `.env`, set `RUN_WORKERS=0`.
2. Start with the `scale` profile:

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile scale up -d
```

## Demo with the simulator

The simulator is a fake betting brand that sends registrations and deposits to the CRM. Create an API key for a test brand, put `SIM_BRAND_KEY` and `SIM_SECRET` in `.env` and run:

```bash
# 300 players with 60 days of history
docker compose -f infra/docker-compose.yml --env-file .env --profile demo run --rm simulator --players 300 --seed-days 60

# Live: new sign-ups and deposits arriving (1 simulated day per minute) for 30 minutes
docker compose -f infra/docker-compose.yml --env-file .env --profile demo run --rm simulator --live --players 120 --speed 60 --duration 1800
```

## Security — what's already configured

- Postgres and Redis are **not exposed** to the internet (internal network with no egress).
- The API uses a database user **without owner privileges**, subject to per-brand isolation (Row-Level Security).
- All passwords and keys are generated randomly by the installer; `.env` is readable only by its owner.
- Containers run as non-`root`.
- Backups leave the server encrypted.

---

## Guided installation by operating system

`infra/install.sh` guides you through access mode (Cloudflare Tunnel, direct HTTPS, or local testing), domain/hostname, language, and administrator email. Before starting it checks CPU, memory, free disk, Docker, Compose v2, OpenSSL, and port conflicts. Minimum: 2 vCPU, 4 GB RAM, and 40 GB free. The first run creates the administrator; the initial password appears once in the terminal and must be changed at first login. Reruns preserve secrets and existing accounts.

Use the source package supplied to the customer (or the authorized Git URL). Run the installer from the package root. Noninteractive example: `./infra/install.sh --local --lang en --admin-email admin@example.com` (local is testing only). For production use `./infra/install.sh --tunnel --host crm.example.com` (provide `TUNNEL_TOKEN` in the environment) or `--domain crm.example.com --email it@example.com`. Never pass the token as a command-line argument.

### Ubuntu Server 22.04/24.04 and Debian 12

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
# log out and reconnect over SSH; extract the package and enter its folder
cd crm
./infra/install.sh --lang en --admin-email admin@example.com
```

Choose Tunnel to avoid opening ports, or direct HTTPS after pointing DNS and allowing TCP 80/443. Expected screen: `Preflight: 2 vCPU · 4 GB RAM · 40 GB free`, `✔ Docker, Compose v2 and OpenSSL found`, `✔ System is up`, `✔ Ready!`, then URL, admin email and initial password. Errors: `permission denied ... /var/run/docker.sock` → reconnect after `usermod`; `docker: 'compose' is not a docker command` → install/update Docker Engine and Compose v2 plugin; `port 80/443 is already in use` → choose Tunnel or free the port; `at least 4 GB RAM` → resize the VPS.

### Rocky Linux 9 and AlmaLinux 9

```bash
sudo dnf install -y dnf-plugins-core curl git openssl
sudo dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
# reconnect over SSH, extract the package and enter it
cd crm
./infra/install.sh --lang en --admin-email admin@example.com
```

On the provider/server firewall allow SSH and, for direct HTTPS only, TCP 80/443. Expected screen is the same passing preflight and `Ready!` message as Ubuntu. Errors: `No match for argument: docker-ce` → verify the RHEL repo and run `sudo dnf makecache`; `Unit docker.service not found` → install `docker-ce` and `containerd.io`; `permission denied` → reconnect after `usermod` or use a Docker-group user.

### Amazon Linux 2023

```bash
sudo dnf update -y
sudo dnf install -y docker git openssl
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
# reconnect over SSH, extract the package and enter it
cd crm
./infra/install.sh --lang en --admin-email admin@example.com
```

Use a security group that restricts SSH to the technician IP. For direct HTTPS, add TCP 80/443; Tunnel requires no published inbound ports. Expected screen: Docker active, preflight passed, and final URL. Errors: `docker: command not found` → `sudo dnf install -y docker`; `permission denied` → reconnect after `usermod`; missing `docker compose` → update Amazon Linux 2023 Docker packages and check `docker compose version`.

### 宝塔面板 (aaPanel / BT Panel)

The recommended setup leaves aaPanel Nginx running and uses Tunnel to avoid port 80/443 conflicts. In the panel open **App Store → Docker Manager**, install/enable Docker Engine, and confirm `docker compose version` from an SSH terminal as root. Extract the package to `/opt/crm`, then run:

```bash
cd /opt/crm
chmod +x infra/install.sh scripts/doctor.sh
./infra/install.sh --lang en --admin-email admin@example.com
```

Choose Cloudflare Tunnel, create a public hostname, and route it to `HTTP proxy:80` in the Compose `cloudflared` service. Do not configure aaPanel reverse proxy for the CRM's 80/443 ports and do not stop panel Nginx. Expected screen: detected system, passing preflight, and `https://crm.example.com`. `address already in use` → choose Tunnel; Compose v2 unavailable → update Docker Manager and check `docker compose version`; Tunnel hostname returns 502 → check that Tunnel is healthy and its destination is `proxy:80`.

### Windows 11 with WSL2 and Docker Desktop

In PowerShell as Administrator:

```powershell
wsl --install -d Ubuntu-24.04
```

Restart if requested, finish creating the Ubuntu user, and install Docker Desktop. Under **Settings → Resources → WSL Integration**, enable Ubuntu-24.04. Open Ubuntu (WSL), put/extract the package in the Linux filesystem (for example `~/crm`), then run in Linux, not PowerShell:

```bash
cd ~/crm
./infra/install.sh --local --lang en --admin-email admin@example.com
./scripts/doctor.sh
```

Open `http://localhost:8080` in Windows. This mode is for testing; do not use real data. `docker: command not found` → enable WSL Integration and restart Docker Desktop; `Cannot connect to the Docker daemon` → start Docker Desktop and wait until ready; `wsl --install` fails → update Windows and enable Virtual Machine Platform.

### Windows Server 2022 with WSL2

Docker Desktop is not officially supported on Windows Server. Install an Ubuntu distribution under WSL2 and install Docker Engine **inside that distribution**. In elevated PowerShell, enable WSL2 according to company policy and install the distribution. In Ubuntu WSL:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl openssl
curl -fsSL https://get.docker.com | sudo sh
sudo service docker start
sudo usermod -aG docker "$USER"
# close and reopen Ubuntu WSL; extract the package into ~/crm
cd ~/crm
./infra/install.sh --local --lang en --admin-email admin@example.com
./scripts/doctor.sh
```

Open `http://localhost:8080` in the Windows browser; this is a test environment. `wsl --status` does not show version 2 → set WSL2 as default and convert the distribution; `Cannot connect to Docker daemon` → run `sudo service docker start` in WSL; missing `docker compose` → update Docker Engine with the official script. For production, use a supported Linux Server.

### macOS (testing only)

Install and open Docker Desktop for Mac, wait for **Engine running**, and extract the package locally. In Terminal:

```bash
cd crm
./infra/install.sh --local --lang en --admin-email admin@example.com
./scripts/doctor.sh
```

Open `http://localhost:8080`. macOS is for local evaluation, not production hosting. `Cannot connect to Docker daemon` → open Docker Desktop; `no space left on device` → free at least 40 GB and remove unused images; `port is already allocated` → stop the process using 8080 and retry.

### Post-install diagnosis

On Linux, macOS, and WSL2 run `./scripts/doctor.sh`; in PowerShell run `./scripts/doctor.ps1` from the package folder. Example screen:

```text
PASS  PostgreSQL accepts connections
PASS  Redis responds PONG
PASS  API and proxy health check succeeded
PASS  Event endpoint received the test probe and validated the request
PASS  HTTPS is valid and public service is reachable
Summary: PASS / WARN / FAIL counts
Secret-free report: /tmp/crm-doctor-....txt
```

The unsigned event probe must be rejected (401/403); this confirms the endpoint was reached and its protection is active. To verify a real test event, follow [`EVENT-CONTRACT-V1.md`](EVENT-CONTRACT-V1.md) and use Integrations → validate integration. The report excludes `.env`, passwords, tokens, and keys; send only the report to support. If PostgreSQL or Redis fails, check `docker compose -f infra/docker-compose.yml --env-file .env ps` and the affected service logs. If HTTPS fails, check DNS, Tunnel/certificate, and firewall. If the license is inactive, upload it in **Settings → License**.

Tutorials: `install-ubuntu`, `install-baota`, `install-windows`, `install-cloud`, `connect-platform`, and `update-and-backup` in **Tutorials** (video files and captions are published separately; scripts are available now).
