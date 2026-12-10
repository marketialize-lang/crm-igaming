# Invitation-based evaluations — operations

## Model

Open registration and fixed-length public trials have been removed. Only the authenticated product owner in the Owner Console can create and manage evaluations.

1. Under **Trials and invitations**, create an invitation with e-mail, company, country, language, a duration of 1–60 days and a starting mode.
2. If SMTP is available, CAIYUAN emails the personal link. Otherwise, the Owner Console shows a link to copy and send directly to the intended recipient. It expires after 7 days and can be used once.
3. The invitee opens the link, enters a name and creates their own password. The password is never sent to the owner.
4. **Sample data** provisions synthetic events to explore the dashboard. **Connect an operation** provisions an integration key, shown once, for the invitee to connect their own platform.

## Data and privacy

In a hosted evaluation, data is stored on this installation's server in a tenant isolated by RLS. The Owner Console shows the invitation e-mail and aggregate status/counts only; it does not show players, conversations, events or integration credentials. The product owner still administers the server infrastructure. For production, the customer should install the system on their own server.

## Configuration

Set `PRODUCT_OWNER_ADMIN_EMAIL`, `OWNER_CONSOLE_HOST` and `PUBLIC_BASE_URL` in `.env`. `PUBLIC_BASE_URL` must be the HTTPS address where the invitee will activate the account. For automatic e-mail delivery, also configure `MAIL_TRANSPORT=smtp`, `SMTP_URL` and `MAIL_FROM`. Without SMTP, the Owner Console lets you copy the link and send it through a private channel. The token is not stored in logs, the database or the invitation list.

`owner-trial-janitor` starts with Compose. It sends reminders, blocks the tenant when its duration ends and deletes it after the configured retention period (`TRIAL_GRACE_DAYS`, default seven days). It filters for tenants created by invitation and does not delete evaluations from customer installations.

## Tracking and extensions

The Owner Console separates pending invitations, expired invitations, active evaluations and ended evaluations. The owner can resend a pending invitation (invalidating its previous link) or extend an active/ended evaluation by 1–60 days. Extensions are audited. There is no lead CSV export or public signup button.

After activation, the invitee can change their password under **Settings > Security**. This requires the current password and is not account recovery for a forgotten password.

## Operational check

```bash
docker compose -f infra/docker-compose.yml --env-file .env ps owner-trial-janitor api web
docker compose -f infra/docker-compose.yml --env-file .env logs --since 1h owner-trial-janitor
```

The service should be running without migration errors. The activation link is shown to the owner once after creation or resend. Share it only with the specified recipient; do not save it in CRM notes or post it publicly. Passwords and integration secrets must not be recorded in the Owner Console either.
