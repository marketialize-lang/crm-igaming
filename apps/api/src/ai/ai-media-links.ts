import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { ApiException, badRequest, notFound } from "../common/http.js";
import { isPrivateHost } from "../common/net-guard.js";
import { one, type Tx } from "../db/db.service.js";
import { config } from "../config.js";

export const MEDIA_LINK_TTL_SECONDS = 600;
export type MediaChannel = "whatsapp" | "bm";
export type MediaLinkClaims = { tenantId: string; brandId: string; assetId: string; channel: MediaChannel; exp: number };
export const isPngBytes = (value: unknown): value is Buffer => Buffer.isBuffer(value)
  && value.length >= 8 && value.length <= 550_000 && value.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
const b64u = (value: Buffer | string) => Buffer.from(value).toString("base64url");
const mediaMac = (payload: string) => createHmac("sha256", config.sessionSecret).update(`ai-media.v1:${payload}`).digest("base64url");
function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
export function signMediaLink(claims: MediaLinkClaims, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const payload = b64u(JSON.stringify({ ...claims, exp: Math.min(claims.exp, nowSeconds + MEDIA_LINK_TTL_SECONDS) }));
  return `${payload}.${mediaMac(payload)}`;
}
export function publicMediaUrl(claims: Omit<MediaLinkClaims, "exp">, nowSeconds = Math.floor(Date.now() / 1000)): string {
  let base: URL;
  try { base = new URL(config.publicBaseUrl); } catch { throw new ApiException(409, "media_public_url_required", "configure uma URL pública HTTPS antes de usar mídia no WhatsApp"); }
  if (base.protocol !== "https:" || base.username || base.password || isPrivateHost(base.hostname)) {
    throw new ApiException(409, "media_public_url_required", "configure uma URL pública HTTPS antes de usar mídia no WhatsApp");
  }
  const token = signMediaLink({ ...claims, exp: nowSeconds + MEDIA_LINK_TTL_SECONDS }, nowSeconds);
  return `${base.origin}/api/v1/public/whatsapp/media/${claims.assetId}?token=${encodeURIComponent(token)}`;
}
export function verifyMediaLink(token: string | undefined, nowSeconds = Math.floor(Date.now() / 1000)): MediaLinkClaims | null {
  if (!token || token.length > 1200) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined || !safeEqual(signature, mediaMac(payload))) return null;
  let claim: Partial<MediaLinkClaims>;
  try { claim = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return null; }
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(String(claim.tenantId ?? "")) || !uuid.test(String(claim.brandId ?? "")) || !uuid.test(String(claim.assetId ?? ""))
    || !["whatsapp", "bm"].includes(String(claim.channel)) || !Number.isInteger(claim.exp) || Number(claim.exp) <= nowSeconds || Number(claim.exp) > nowSeconds + MEDIA_LINK_TTL_SECONDS) return null;
  return claim as MediaLinkClaims;
}

/** Selects an approved PNG asset under tenant/brand/channel scope; client URLs are never accepted here. */
export async function approvedMediaAsset(tx: Tx, tenantId: string, brandId: string, assetId: string, channel: MediaChannel) {
  const asset = await one(tx, sql`select id, tenant_id, brand_id, png, format, channels, status, version
    from ai_media_assets where id = ${assetId} and tenant_id = ${tenantId} and brand_id = ${brandId} for share`);
  if (!asset) throw notFound("imagem");
  if (asset.status !== "approved") throw new ApiException(409, "media_not_approved", "selecione uma versão aprovada da biblioteca");
  if (asset.format !== "image/png" || !isPngBytes(asset.png)) throw badRequest("a imagem precisa ser PNG válido da biblioteca");
  if (!(asset.channels as string[]).includes(channel)) throw new ApiException(409, "media_channel_mismatch", "imagem aprovada para outro canal");
  return asset;
}
