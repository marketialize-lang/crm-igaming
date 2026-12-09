# Separate product owner console

The CAIYUAN administrative console uses its own hostname, for example `https://owner.example.com`, with a separate login and navigation from each customer's CRM.

## Enable it

1. Set `PRODUCT_OWNER_ADMIN_EMAIL` to the exact email of the authorized CAIYUAN `owner` account.
2. Set `OWNER_CONSOLE_HOST` to the hostname only, such as `owner.example.com` (no `https://` or path).
3. With `CRM_PROXY_MODE=tunnel`, add a Public Hostname in the existing Cloudflare Tunnel and point it to `http://proxy:80`.
4. With `CRM_PROXY_MODE=https`, Caddy serves the additional hostname. Its DNS record must point to the server.
5. Run the normal project updater to rebuild the API and web app and restart the services. Open `https://owner.example.com`; locally, open `http://localhost:8080/owner`.

Distributed installations keep both variables empty by default. When set, `OWNER_CONSOLE_HOST` also allows only that host's HTTPS origin through the API's CSRF protection. The hostname does not replace API authorization. The session cookie is host-only, so the CRM and owner console have separate browser sessions.

## Current scope

The console shows commercial metrics, a country globe, audited sale and license milestones, and hosted-trial management. The globe uses only activity available from current data sources; it does not invent events or imply payment processing. Player data and lead credentials are not imported into the console.

Invalid dates and time zones are reported separately. If metrics cannot load, the map remains visible with an unavailable status and no fabricated activity.
