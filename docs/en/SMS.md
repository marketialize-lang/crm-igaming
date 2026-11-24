# SMS with your own provider

> The system runs on **your server**. SMS goes out through your provider account; you pay the cost.

Menu: **Channels**, **SMS** tab.

## Step by step
1. Pick Twilio, Vonage/Nexmo or custom HTTP and fill in the credentials (stored encrypted).
2. Custom HTTP: URL, method, headers, body with `{to}` and `{text}`, and the success field path.
3. Fill in the per-country cost table (currency and price per segment).
4. Register the signed delivery-receipt webhook with the provider (JSON; HMAC with `x-timestamp` and `x-signature`).
5. Include SMS in campaigns and flows. Paid campaigns require the estimate and your confirmation.

## Rules
- Segments: GSM-7 160/153 characters; UCS-2 (non-GSM accents, emojis) 70/67.
- STOP and similar words add the number to the block list. You can also block manually.
- Quiet hours and the daily cap apply to SMS and add up with other channels.
- Limitation: the webhook accepts JSON only. For providers that post forms (Twilio), use a relay or the HTTP mode.
