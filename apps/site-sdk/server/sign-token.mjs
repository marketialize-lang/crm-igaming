/**
 * Gera o token do jogador (rode no SERVIDOR da casa, nunca no navegador).
 *   token = base64url(JSON{p: playerId, e: expiraEmSegundos}) + "." + base64url(HMAC_SHA256(segredo, "site-player.v1:" + chavePublica + ":" + payload))
 * `playerId` e o mesmo player_id enviado nos eventos para o CRM. Validade maxima: 7 dias (recomendado: 1 a 24 horas, renovado no login).
 */
import { createHmac } from "node:crypto";

export function signPlayerToken({ secret, publicKey, playerId, ttlSeconds = 24 * 3600 }) {
  const payload = Buffer.from(JSON.stringify({ p: String(playerId), e: Math.floor(Date.now() / 1000) + ttlSeconds })).toString("base64url");
  const sig = createHmac("sha256", secret).update(`site-player.v1:${publicKey}:${payload}`).digest("base64url");
  return `${payload}.${sig}`;
}
