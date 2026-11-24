# AI agent (your own key)

> The system runs on **your server**. AI uses **your key** (BYOK): you pay the provider directly.

Menu: **Settings > AI**.

## Setup
1. Provider: Anthropic, OpenAI or OpenAI-compatible (set the base URL). Free-text model with suggestions.
2. Paste the key. It is stored encrypted; only the last 4 characters are shown.
3. Estimated monthly cap: once reached, AI stops until next month.
4. Autonomy: `suggest` (nothing is sent), `approve` (default: you approve each send) or `pilot` (sends on its own up to the daily cap).
5. Click **Test**.

## Features
- **Daily manager**: summary and up to 5 actions, in your language (top of the dashboard).
- **Ask your data**: the AI only picks from a closed list of safe queries with validated parameters. It never writes SQL.
- **Write with AI**: multi-language copy in the message editor.
- **Translate**: button in conversations.

## Guarantees
- Responsible gaming always: no false urgency, no win promises, no targeting losing players.
- No phone or email goes to the provider, only anonymous codes.
- Every output is validated and audited; usage and estimated cost are tracked.
- With no key, "I want to buy AI credits" opens the seller's support contact.

## Seller support
Set at install (`SUPPORT_WHATSAPP`, `SUPPORT_TELEGRAM`, `SUPPORT_EMAIL` or `install.sh --support-whatsapp ...`) and editable by the admin. Shown as "Talk to support" in the menu.
