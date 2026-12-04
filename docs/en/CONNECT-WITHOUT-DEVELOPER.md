# Connect a brand without a developer

The signed webhook remains the most complete integration. Under **Integrations**, a brand can also import spreadsheets or use the CAIYUAN pixel. New sources that produce registrations or transactions go through the existing v1 event normalizer.

## Spreadsheets and the connection thermometer

Import separate CSV or Excel reports for players, deposits, withdrawals, bets/GGR by game, bonuses, or payment transactions (including method, fee, and status). Each report has its own mapping. Column names in Portuguese, English, Spanish, and Chinese receive suggestions; the setup agent can use the AI tokens configured for the brand. Only headers are sent for mapping suggestions. Without AI, review the manual suggestions.

The preview masks phone numbers and email addresses. Check the brand, report type, currency, time zone, and columns before confirming. Stable external IDs let the system skip items already received from another source. The result lists accepted, duplicate, and rejected rows. Scheduled URLs must be public HTTPS; redirects are not followed and resolved addresses are checked before download. The URL is stored encrypted.

The Integrations thermometer marks each of the six reports as received or missing and explains the limitations. Without confirmed deposits, real profit and money automations are incomplete; without withdrawals, the withdrawal radar is incomplete; without bets/GGR, game results are incomplete; without bonuses, bonus costs are incomplete; without payment transactions, actual fees and settlement times are incomplete.

## CAIYUAN pixel

Set the allowed HTTPS origins and copy the one-line script to the brand site. It tracks visits and can send signups/logins when the site explicitly marks elements with `data-caiyuan-event` and the matching ID attributes. Deposits observed in the browser are stored only in `pixel_visits` as **unconfirmed**. They do not count toward real profit, money automations, or the withdrawal radar until a spreadsheet, postback, or trusted connector confirms the same transaction.

Record mode lasts up to 60 minutes. It records only the form tag, marker, and permitted field names, never typed values. Password inputs and field names suggesting passwords, contact details, tokens, cards, or documents are dropped. Avoid recording pages with real data. A pixel visit is not a v1 event. Marked signups/logins and confirmed financial sources use the existing v1 processing and additive external keys for cross-source deduplication; the existing webhook is unchanged.

## Screenshot setup assistant

An owner or administrator can send a screenshot of the platform admin screen to the setup assistant to locate report export or postback settings. CAIYUAN processes the image without storing it. Do not send screens containing passwords, secrets, or personal data; the assistant does not need them.

## S2S postback and database connector

Under **Integrations → Postback**, save the parameter mapping and copy the URL for each event. The platform sends registrations, deposits, withdrawals, bets, or bonuses to the brand URL. A transaction ID is required to deduplicate deposits and withdrawals across webhook, spreadsheet, postback, and database sources. Optional signing uses HMAC-SHA256 over query parameters sorted alphabetically, with `x-timestamp` and `x-signature` headers; the allowed IP list is also optional. Store the secret shown when signing is enabled. Accepted events use the existing v1 normalizer.

Under **Database connector**, enter a read-only account and select a table, cursor column, and field mapping. The connector issues `SELECT` only, with a 20-row preview (up to 500 rows per sync), a five-second timeout, and incremental sync every minute or at the selected interval. Passwords are encrypted. Enable TLS when required by the database and use a database principal that has read-only permissions. Test the connection and mapping before activation. Valid rows use the same v1 normalizer and external deduplication keys.
