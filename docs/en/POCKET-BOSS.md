# Pocket boss

The owner runs CAIYUAN 财源 from a phone: receives the daily report (日报), alerts and the 3 best money-queue actions on **Telegram** (the owner's own bot) or **WhatsApp** (a number on the owner's BM), and replies with short commands. Everything is configurable under **Settings > Pocket boss**.

## How it works

- **Linked users only.** In the panel the user generates a 6-digit code (valid 10 min, single use) and sends it to the bot/number. Anyone not linked gets no reply at all. Several owners and managers can link, each with their own role: permissions are re-read on every message. For owner, admin and manager roles.
- **Deliveries** (per user): yesterday's daily report at the chosen time and language (pt/en/zh), alerts (auto-pause, withdrawal liquidity, whale, deposit drop; optionally payments and withdrawals) and the 3 best money-queue actions with expected value. Deposit drop = last 6 h below X% (default 40%) of the average of the same 6 h over the previous 7 days.
- **Fixed commands (no AI):** `today`, `yesterday`, `alerts`, `queue`, `withdrawals`, `help`, `voice` (Portuguese and Chinese aliases work too). Free text goes to the AI "ask your data" (if configured), which only uses the closed list of queries, never SQL.
- **Money actions need a code:** `queue` returns up to 3 actions; executable ones carry a 5-character code (single use, valid 15 min, only for the link that asked; a new `queue` invalidates earlier codes). `approve CODE` runs it with the same rules as the panel; `reject CODE` discards it. Without permission (`profit.manage`) nothing runs and the code is not spent. Actions that only open a screen say "panel only". The audit log records user and channel (`pocket.approve`, `pocket.reject`, `pocket.link`...).
- **Security:** Telegram webhook with `secret_token`; WhatsApp webhook with `X-Hub-Signature-256` (app secret); tokens encrypted and never returned; 20 messages/min per chat and 5 code attempts/15 min; texts carry no player name, phone, e-mail or ID.

## Telegram (owner's bot)

1. In Telegram talk to @BotFather, create a bot and copy the token.
2. Under Settings > Pocket boss > Telegram paste the token and save. The panel registers the webhook (the API must be on public HTTPS: `PUBLIC_API_URL`, or `PUBLIC_BASE_URL` if the API shares the origin).
3. Click "Generate code" and open `t.me/<bot>?start=<code>` (or send the 6 digits to the bot).

## WhatsApp (owner's BM)

1. In your Meta BM have a Cloud API number. Provide the Phone number ID, a permanent access token and the App Secret.
2. In the Meta app, set the webhook to the URL and verify token shown in the panel (`messages` field).
3. Create and get approved a **utility template** with 1 body variable (e.g. "Your CAIYUAN report: {{1}}") and enter its name and language. It opens the conversation when the 24 h window is closed.
4. **24 h window:** inside it the system sends free text. Outside it sends only the template and keeps the text; when the owner replies with any message, the stored text is delivered. Generate the code and send the 6 digits to the BM number.

## Voice (optional)

With no voice service only text is sent. Providers: **none** and **generic HTTP**: the CRM `POST`s JSON `{"text": "...", "lang": "pt|en|zh", "locale": "pt-BR|en|zh-CN"}` (with `Authorization: Bearer` if a token is set) and expects audio in the body (`audio/*`) or `{"audio_base64": "...", "mime": "audio/mpeg"}`. Audio goes out as a voice note (OGG/Opus) when `ffmpeg` is installed on the server (optional `FFMPEG_PATH`); without it, as an audio file. Users toggle voice with the `voice` command or in the panel. A local-network URL is accepted only for `localhost`/`127.0.0.1`.

### Offline Kokoro as a local service

Kokoro is an open TTS that runs offline (voices in pt, en, zh, es). Example with the OpenAI-compatible `Kokoro-FastAPI` server:

```bash
docker run -d --name kokoro --restart unless-stopped -p 127.0.0.1:8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
```

It exposes `POST /v1/audio/speech`. The CRM contract is simpler, so put a tiny adapter in front (Node, `kokoro-adapter.mjs`): see the same snippet in the Portuguese doc (`docs/CHEFE-NO-BOLSO.md`), run it on `127.0.0.1:8881` and set the HTTP provider to `http://127.0.0.1:8881/`. Install `ffmpeg` (`apt install ffmpeg`) for voice notes. Check voice names against the Kokoro version you installed.

## Operations

- The scheduler (worker) runs every minute; the report goes out once a day per user after the chosen hour in their time zone.
- Unlink in the panel (trash icon) or by removing the channel.
- Migration `0026_chefe_no_bolso.sql`. API: `/api/v1/pocket/*` (panel) and `/api/v1/public/pocket/{telegram|whatsapp}/<hook>` (webhooks).
