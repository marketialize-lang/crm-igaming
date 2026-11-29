# Broadcast via your own BM (official WhatsApp) with cost estimate

> This system runs on **your own server**. The Meta account, the numbers, the templates and the spend are yours; the seller supports you through setup. This guide and the in-app tutorials are the whole manual.
> The Portuguese tutorial in the panel is the source of truth. Screen names below follow the English interface.

## What it is
To broadcast in volume on official WhatsApp you use the **Business Manager (BM)** of your own WhatsApp Business Account, with numbers and templates approved by Meta. The CRM only orchestrates. The access token is stored encrypted on the server and is never shown again.

Menu: **WhatsApp > Broadcast BMs** (Accounts, Templates and BMs).

## Step by step
1. In Meta Business, create or use a BM with a verified WhatsApp Business Account.
2. Connect the BM: pick the brand, name the BM, enter the WABA ID (digits only; found in Business Manager > WhatsApp accounts) and the **system user access token**. The "Demo BM" option is simulated: no real message is sent and no token is needed.
3. Check the numbers: quality (green, yellow, red), tier, sent today / limit. Only **healthy** numbers (connected, green or yellow) can be used in a campaign.
4. Templates: create them in the **Templates** tab (name with lowercase letters, numbers and `_`, up to 120; category Marketing or Utility; language pt-BR, English or Chinese (Simplified)). Use CRM variables in braces, e.g. `{nome}`; Meta receives them as `{{1}}`, `{{2}}`... and requires an example for each variable. The template stays "Pending" until Meta approves or rejects it (the reason shows in the list). Use "Sync status" to refresh.
5. **Price table** (required): price per message by category (Marketing, Utility) and country (`*` applies to countries without their own price), plus the currency (3 letters). Meta's default table (Oct 1, 2026, in USD) is filled in automatically: check it against Meta's official table, adjust and save. Without prices, sending is blocked. Saving the table invalidates the estimates of draft campaigns.
6. **New campaign via BM**: campaign name, BM, healthy numbers, approved template, max speed (1 to 80 msg/s, across all numbers), audience (board columns, optional source), optional bonus and link, and an optional **control group**.
7. Click **Estimate cost**. The estimate shows audience, control, billable messages, capacity today, days needed and minutes at max speed. It is an **upper bound**: messages suppressed at send time are not charged. **Send** unlocks only after the estimate, and any change requires a new estimate.
8. Follow the progress: queued, sent, delivered, read, failed, expired, suppressed, and the expected finish. You can pause and resume. A paused campaign shows the pause reason.

## Tips
- Low-quality numbers lose sending limits; message only people who agreed to receive.
- Set the verify token and the Meta app secret in the server's `.env` file.
- This step is optional: without WhatsApp, use the [free channels](FREE-CHANNELS.md).
- In the Economy view, "Cost" compares estimated, expected and actual (Meta) cost, and shows the savings from free windows and from skipping messages with no expected return.
