#!/usr/bin/env node
// Servidor local que confere assinatura + contrato v1 EXATAMENTE como o CRM (usa @crm/shared).
// Serve para o dev da casa testar a integracao sem o CRM no ar.
//   node scripts/verificador-assinatura.mjs            (porta 4100, chave brk_teste, segredo segredo-teste)
//   PORT=4100 VERIF_KEY=brk_teste VERIF_SECRET=segredo-teste node scripts/verificador-assinatura.mjs
// Requer: pnpm --filter @crm/shared build
import { createServer } from "node:http";
import { verifySignature, crmEventSchema, HEADERS, MAX_BATCH_SIZE } from "../packages/shared/dist/index.js";

const PORT = Number(process.env.PORT ?? 4100);
const KEY = process.env.VERIF_KEY ?? "brk_teste";
const SECRET = process.env.VERIF_SECRET ?? "segredo-teste";
const seen = new Set();

createServer((req, res) => {
  if (req.method !== "POST" || req.url !== "/api/v1/events") {
    res.writeHead(404).end();
    return;
  }
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    const reply = (status, obj) => {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(obj));
      console.log(`${new Date().toISOString()} ${status} ${JSON.stringify(obj).slice(0, 300)}`);
    };
    if (req.headers[HEADERS.brandKey] !== KEY) return reply(401, { error: { code: "invalid_key", message: "X-Brand-Key desconhecida" } });
    const sig = verifySignature(SECRET, req.headers[HEADERS.timestamp], req.headers[HEADERS.signature], raw);
    if (!sig.ok) return reply(401, { error: { code: sig.reason, message: "assinatura invalida" } });
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply(400, { error: { code: "invalid_json", message: "corpo nao e JSON" } });
    }
    const events = Array.isArray(body.events) ? body.events : [body];
    if (events.length > MAX_BATCH_SIZE) return reply(413, { error: { code: "batch_too_large", message: `maximo ${MAX_BATCH_SIZE}` } });
    const results = events.map((e) => {
      const r = crmEventSchema.safeParse(e);
      if (!r.success) {
        const i = r.error.issues[0];
        return { event_id: e?.event_id ?? null, status: "rejected", reason: `${i.path.join(".")}: ${i.message}` };
      }
      if (seen.has(e.event_id)) return { event_id: e.event_id, status: "duplicate" };
      seen.add(e.event_id);
      return { event_id: e.event_id, status: "accepted" };
    });
    reply(202, { results });
  });
}).listen(PORT, () => console.log(`verificador ouvindo em http://localhost:${PORT}/api/v1/events (chave ${KEY})`));
