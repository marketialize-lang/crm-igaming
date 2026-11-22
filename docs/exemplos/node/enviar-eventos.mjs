// Exemplo Node.js (18+), sem dependencias.  Rodar:  node enviar-eventos.mjs
// Variaveis: CRM_URL (ex.: https://crm.suacasa.com), CRM_BRAND_KEY, CRM_SECRET
import { createHmac, randomUUID } from "node:crypto";

const CRM_URL = process.env.CRM_URL ?? "http://localhost:4000";
const BRAND_KEY = process.env.CRM_BRAND_KEY;
const SECRET = process.env.CRM_SECRET;

/** Assina: "sha256=" + HMAC-SHA256(segredo, `${timestamp}.${corpo}`) */
function sign(secret, timestamp, rawBody) {
  return "sha256=" + createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
}

/** Envia ate 500 eventos. Reenvia so em 5xx, 429 ou erro de rede, com espera crescente. */
export async function sendEvents(events, { maxRetries = 5 } = {}) {
  const body = JSON.stringify({ events }); // assine EXATAMENTE este texto
  for (let attempt = 0; ; attempt++) {
    const ts = Math.floor(Date.now() / 1000);
    try {
      const res = await fetch(`${CRM_URL}/api/v1/events`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Brand-Key": BRAND_KEY,
          "X-Timestamp": String(ts),
          "X-Signature": sign(SECRET, ts, body),
        },
        body,
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}: ${await res.text()}`), { fatal: true });
      return await res.json(); // { results: [{ event_id, status, reason? }] }
    } catch (err) {
      if (err.fatal || attempt >= maxRetries) throw err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

// Data ISO com fuso (o CRM exige o fuso). Aqui: horario de Sao Paulo (-03:00).
function nowIso(offset = "-03:00") {
  const sign = offset.startsWith("-") ? -1 : 1;
  const [h, m] = offset.slice(1).split(":").map(Number);
  const local = new Date(Date.now() + sign * (h * 60 + m) * 60000);
  return local.toISOString().slice(0, 19) + offset;
}

const playerId = "u_" + randomUUID().slice(0, 8);
const result = await sendEvents([
  {
    event_id: `reg-${playerId}`,
    type: "cadastro",
    occurred_at: nowIso(),
    player_id: playerId,
    name: "Jogador Exemplo",
    phone: "+5511999998888",
    country: "BR",
    currency: "BRL",
    ref_id: "INF-0001",
    marketing_consent: { whatsapp: true },
  },
  {
    event_id: `dep-${playerId}-1`,
    type: "deposito",
    occurred_at: nowIso(),
    player_id: playerId,
    transaction_id: `tx-${playerId}-1`,
    amount: "50.00",
    currency: "BRL",
    method: "pix",
  },
]);
console.log(JSON.stringify(result));
