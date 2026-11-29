# Free channels: email, web push and pop-up

> This system runs on **your own server**, with support straight from the seller. Your developer installs the site script (see [SITE-SDK.md](SITE-SDK.md)).

Email, browser notifications (web push) and the on-site pop-up have **no per-message cost**. Use them for what does not need WhatsApp, and as an alternative when a paid window is not worth it.

Menu: **Channels**. Pick the brand and set up each channel.

## Step by step
1. **Email**: use the installation's SMTP or the brand's own SMTP, fill in the sender and save. Send a test.
2. **Push (web notification)**: turn the channel on; the system generates the installation's VAPID keys. The player must accept notifications on the site.
3. **Pop-up**: turn the channel on and set for how many hours the message stays available.
4. **Site SDK** (pop-up and push): follow the instructions in Channels and in [SITE-SDK.md](SITE-SDK.md), and ask your developer to add it to the brand's pages.
5. In flows and campaigns, choose the channel order. Tick **free only** to never spend on WhatsApp (at least one of email, web notification or pop-up must be included, with its text).

## Tips
- The pop-up only appears when the player returns to the site; push requires prior acceptance.
- Write the email subject and body in your players' languages.
- Use an email domain with SPF, DKIM and DMARC set up to stay out of spam.
- "Delivered" for email means accepted by the SMTP server; "opened" depends on images and can be inflated by privacy protections.
