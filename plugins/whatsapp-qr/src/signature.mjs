// Assinatura HMAC gateway <-> plugin (mesmo esquema do contrato de eventos v1, reimplementado aqui de proposito:
// o plugin nao importa nada do nucleo do CRM).
//   X-Timestamp: segundos unix   X-Signature: "sha256=" + hex(HMAC_SHA256(segredo, `${ts}.${corpo}`))
import { createHmac, timingSafeEqual } from "node:crypto";

export const TOLERANCE_SECONDS = 300;

export function sign(secret, ts, body) {
  return "sha256=" + createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
}

export function verify(secret, tsHeader, sigHeader, body, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!secret || !tsHeader || !sigHeader) return false;
  const ts = Number(tsHeader);
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > TOLERANCE_SECONDS) return false;
  const a = Buffer.from(sign(secret, ts, body));
  const b = Buffer.from(String(sigHeader));
  return a.length === b.length && timingSafeEqual(a, b);
}
