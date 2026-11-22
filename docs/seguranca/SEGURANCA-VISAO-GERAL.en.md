# Security — overview

> For owners and partners of betting operations evaluating the CRM. Languages: [Português](SEGURANCA-VISAO-GERAL.md) · **English** · [中文](SEGURANCA-VISAO-GERAL.zh-CN.md)
> Legend: ✅ available today · 🗓️ planned (upcoming releases)

## In one sentence

**Your player base stays on your server, encrypted, separated by brand — and not even we (the vendor) can access it.**

---

## 1. Your data stays with you ✅

- The CRM is installed **on your own server** (your VPS or cloud). It is not a service hosted by us.
- You receive the **full source code**: your technical team can review every line.
- The system **sends no data to the vendor**: no telemetry, no tracking, no "phone home". The panel runs with Next.js telemetry disabled.
- **No vendor access:** there is no hidden user, master password or backdoor. Only the people you register can log in.

## 2. Encryption ✅

- Players' **phone numbers and e-mails** are stored **encrypted** (AES-256-GCM, the standard used by banks). Even someone who copies the database cannot read these fields without your server's key.
- **Integration secrets** (your platform's API keys, WhatsApp and Meta tokens) are also encrypted and never written to logs.
- User **passwords**: argon2id (resistant to GPU brute-force attacks).
- **Search without exposure:** finding a player by phone uses a fingerprint (HMAC), never the plain number.
- The encryption key is **generated on your server** at install time — we never see it.

## 3. Every brand and every owner isolated ✅

- Isolation is enforced **twice**: by the application and **inside the database itself** (PostgreSQL Row-Level Security). Even if a programming error ever happens, the database still refuses to return another owner's data.
- Users can be limited to **specific brands**: the manager of Brand A does not see Brand B.
- Automated tests check this isolation in every release.

## 4. Your staff cannot walk away with your base ✅

- Support agents see **masked** numbers (e.g. `+55 ••••••8888`) and chat through the CRM itself.
- Seeing the full number requires a specific permission and is **logged** (who, when, which player).
- **Exporting the list** is restricted to Owner/Admin. Every file carries a watermark (who exported and when) and the owner gets an **instant alert**.
- **Canary contacts:** every export includes unique fake players, recorded by the system. If your list shows up for sale, you will know **which file leaked and who exported it**. You can use canary numbers you own and monitor, so you are warned when someone calls or messages them.
- **Reveal limit:** each user can see only a limited number of full phone numbers (default: 30 per hour, 150 per day, adjustable). When the limit is hit, access is blocked and the owner is notified.
- **One-click offboarding:** deactivating a user immediately ends all of their sessions and connections.

## 5. An audit trail nobody can erase ✅

- Logins, API key creation/revocation, exports, phone reveals, rule changes, manual card moves, user creation and brand cloning are all recorded.
- The application itself **cannot modify or delete** this log (blocked at database permission level).

## 6. Connection to your platform ✅

- You generate **API keys in the panel**; the secret is shown **only once**.
- Every request from your platform is **signed** (HMAC-SHA256) and valid for 5 minutes: an attacker cannot forge or replay an old request.
- You can **restrict a key to your servers' IPs** and **revoke** it at any time.

## 7. Cloudflare in front ✅

- The installer is ready for **Cloudflare Tunnel**: HTTPS domain, DDoS protection and Cloudflare firewall, **without opening any port** on your server.
- The database and queue live on an internal network **with no internet access**.

## 8. Encrypted backups ✅

- Optional daily backup to **Cloudflare R2**, encrypted (`age`, authenticated encryption) **before** leaving the server.
- The server holds only the **public key**: it can write backups but **cannot read them**. The private key stays with you, off the server — an intruder who takes over the server cannot open the backups.
- The installation guide has you create the R2 token **without delete permission** (and recommends enabling bucket object lock): an intruder cannot destroy the backups. Configurable retention (default: 30 days) and a backup **verify** command that does not touch live data.

## 9. Responsible gaming is also protection ✅

- Self-excluded players, minors and anyone who opted out **never receive automated messages** — this reduces complaints, reports and chargebacks, which are what get WhatsApp numbers and ad accounts banned.

## 10. Accounts and access ✅

- **Brute-force lockout** on login (per account and per IP) and a **forced password change** on first login.
- **New-IP login alert** and **API key used from a new IP** alert, sent straight to the owner.
- Panel actions protected against cross-site attacks (CSRF) and browser security headers (CSP, HSTS).

## 11. Coming next 🗓️

- Mandatory **two-factor authentication (2FA)** for Owner and Admin.
- **IP allowlist** for panel login.
- Device-bound sessions and new country/device alerts.
- Master encryption key rotation without downtime.

---

**Transparency:** this document lists only what the system actually does. Items still in development are marked 🗓️. Your technical team can verify everything in the source code and in the [Hardening Guide](GUIA-DE-ENDURECIMENTO.md).
