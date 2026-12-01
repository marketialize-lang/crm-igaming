/**
 * Gera o token do jogador (rode no SERVIDOR da casa, nunca no navegador).
 *   token = base64url(JSON{p: playerId, e: expiraEmSegundos}) + "." + base64url(HMAC_SHA256(segredo, "site-player.v1:" + chavePublica + ":" + payload))
 * `playerId` e o mesmo player_id enviado nos eventos para o CRM. Validade maxima: 24 horas (padrao da API; recomendado: renovar no login). `version`: versao de revogacao do jogador (a API devolve a nova ao revogar os tokens; omitida = 0).
 */
import { createHmac } from "node:crypto";

export function signPlayerToken({ secret, publicKey, playerId, ttlSeconds = 24 * 3600, version = 0, missionClaims = [] }) {
  const allowed = new Set(["secure_account", "email_verified", "phone_verified"]);
  const claims = [...new Set(missionClaims)].filter((x) => allowed.has(x));
  const payload = Buffer.from(JSON.stringify({ p: String(playerId), e: Math.floor(Date.now() / 1000) + ttlSeconds, ...(version ? { v: version } : {}), ...(claims.length ? { m: claims } : {}) })).toString("base64url");
  const sig = createHmac("sha256", secret).update(`site-player.v1:${publicKey}:${payload}`).digest("base64url");
  return `${payload}.${sig}`;
}
