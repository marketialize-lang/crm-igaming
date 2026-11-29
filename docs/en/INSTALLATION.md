# Installation — step by step

> **How the system works:** you receive the **source code** and install it on **your own server**. Your data stays with you and **support comes directly from the seller** (WhatsApp and Telegram, set in the panel). So you rarely need it, the panel ships a first-setup assistant, video and text tutorials (*Tutorials* menu) and an update script with automatic rollback (`infra/update.sh`, see [`UPDATING.md`](UPDATING.md)).
>
> **The 7-day trial** = a **trial license installed on your own server**, following the same steps below; when you receive the final license you load it under *Settings > License and updates*, with no reinstall. The "hosted free trial" mode (`install.sh --trial`, see [`../OPERACAO-TRIAL.md`](../OPERACAO-TRIAL.md)) is **optional and not the main model**: it only serves a vendor who wants to offer a demo on their own infrastructure. Buyers do not need it.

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
./infra/install.sh --tunnel PASTE_THE_TOKEN_HERE
```

The installer:
1. Asks for the public address (e.g. `https://crm.yourbrand.com`) and the panel's base currency.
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

Backups run every day at 03:00 UTC, leave the server **already encrypted** with the `BACKUP_PASSPHRASE` from `.env`, and copies older than 30 days are deleted. **Keep `BACKUP_PASSPHRASE` off the server: without it, nothing can be restored.**

Back up now:

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup once
```

Restore (replaces current data):

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup restore crm/2026-11-18T030000Z.dump.enc
```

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
