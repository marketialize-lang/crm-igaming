/**
 * Envia um lote curto de eventos assinados para a casa 1 do seed (teste rapido / fumaca).
 * Uso: node dist/src/scripts/send-sample.js [apiUrl]
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { signPayload } from "@crm/shared";
import type { SeedOutput } from "./seed.js";

const creds: SeedOutput = JSON.parse(await readFile(fileURLToPath(new URL("../../../.demo-credentials.json", import.meta.url)), "utf8"));
const api = process.argv[2] ?? creds.apiUrl;
const brand = creds.brands[0]!;
const run = Date.now().toString(36);
const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
const hoursAgo = (h: number) => iso(h * 60);

const events = [
  { event_id: `${run}-r1`, type: "cadastro", occurred_at: hoursAgo(24 * 9), player_id: `${run}-u1`, name: "Sofía García", phone: "+573001234501", country: "CO", currency: "COP", ref_id: "INF-0042", marketing_consent: { whatsapp: true } },
  { event_id: `${run}-d1`, type: "deposito", occurred_at: hoursAgo(24 * 9 - 1), player_id: `${run}-u1`, transaction_id: `${run}-t1`, amount: "100.00", currency: "COP", method: "pse" },
  { event_id: `${run}-d2`, type: "deposito", occurred_at: hoursAgo(24 * 5), player_id: `${run}-u1`, transaction_id: `${run}-t2`, amount: "250.00", currency: "COP", method: "pse" },
  { event_id: `${run}-r2`, type: "cadastro", occurred_at: hoursAgo(30), player_id: `${run}-u2`, name: "Mateo Ramírez", phone: "+573104567802", country: "CO", utm_source: "facebook", utm_campaign: "black-friday", ad_id: "120211234567890" },
  { event_id: `${run}-d3`, type: "deposito", occurred_at: hoursAgo(20), player_id: `${run}-u2`, transaction_id: `${run}-t3`, amount: "50.00", currency: "COP" },
  { event_id: `${run}-d4`, type: "deposito", occurred_at: hoursAgo(2), player_id: `${run}-u2`, transaction_id: `${run}-t4`, amount: "500.00", currency: "COP" },
  { event_id: `${run}-r3`, type: "cadastro", occurred_at: iso(15), player_id: `${run}-u3`, name: "Valentina Rodríguez", phone: "+573127654303", country: "CO" },
  { event_id: `${run}-p1`, type: "deposito_iniciado", occurred_at: iso(5), player_id: `${run}-u3`, transaction_id: `${run}-t5`, amount: "30.00", currency: "COP", method: "pse" },
  // deposito antes do cadastro (jogador esqueleto)
  { event_id: `${run}-d5`, type: "deposito", occurred_at: hoursAgo(24 * 40), player_id: `${run}-u4`, transaction_id: `${run}-t6`, amount: "1000.00", currency: "COP" },
  // invalido (valor numerico)
  { event_id: `${run}-bad`, type: "deposito", occurred_at: iso(1), player_id: `${run}-u5`, transaction_id: `${run}-t7`, amount: 10, currency: "COP" },
];

async function send(body: unknown) {
  const raw = JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000);
  const res = await fetch(`${api}/events`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-brand-key": brand.publicKey, "x-timestamp": String(ts), "x-signature": signPayload(brand.secret, ts, raw) },
    body: raw,
  });
  return { status: res.status, body: await res.json() };
}

const r1 = await send({ events });
console.log(JSON.stringify(r1, null, 1));
const r2 = await send(events[0]); // duplicado
console.log("reenvio:", JSON.stringify(r2));
