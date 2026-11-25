import { Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { MANDATORY_OPT_OUT_KEYWORDS, normalizePhone, verifySignature } from "@crm/shared";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows, type Row, type Tx } from "../../db/db.service.js";
import { CryptoService } from "../../common/crypto.service.js";
import { AuditService } from "../../audit/audit.service.js";
import { BrandsService } from "../../brands/brands.service.js";
import { ApiException, badRequest, forbidden } from "../../common/http.js";
import { can } from "../../auth/permissions.js";
import { sharedFirstSeen } from "../../common/shared-counter.js";
import { config } from "../../config.js";
import { SMS_PROVIDERS, SMS_PROVIDER_REGISTRY, type SmsCreds, type SmsProviderId } from "./providers.js";
import { estimateSms, type SmsRateTable } from "./cost.js";
import { smsLength } from "./segments.js";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const country = z.string().trim().toUpperCase().regex(/^([A-Z]{2}|\*)$/, "pais ISO-2 ou *");
const optUrl = z.string().trim().max(500).optional();

export const smsConfigSchema = z.object({
  enabled: z.boolean(),
  provider: z.enum(SMS_PROVIDERS),
  senderId: z.string().trim().min(1).max(40),
  twilio: z.object({ accountSid: z.string().trim().min(3).max(80), authToken: z.string().max(200).optional(), messagingServiceSid: z.string().trim().max(80).optional(), apiBase: optUrl }).optional(),
  vonage: z.object({ apiKey: z.string().trim().min(3).max(80), apiSecret: z.string().max(200).optional(), apiBase: optUrl }).optional(),
  http: z.object({
    url: z.string().trim().url().max(500),
    method: z.enum(["POST", "PUT", "GET"]).default("POST"),
    /** So escrita: nomes e valores (ex.: Authorization). Omitido mantem os atuais. */
    headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,60}$/), z.string().max(500)).optional(),
    bodyTemplate: z.string().max(4000).default(""),
    successPath: z.string().trim().max(120).optional(),
    successValue: z.string().trim().max(120).optional(),
    idPath: z.string().trim().max(120).optional(),
  }).optional(),
});
export const smsCostsSchema = z.object({
  rows: z.array(z.object({ country, currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/), pricePerSegment: z.number().min(0).max(1000) })).max(300),
});
export const smsEstimateSchema = z.object({
  texts: z.record(z.string(), z.string().max(2000)).refine((o) => Object.values(o).some((t) => t.trim()), "informe o texto"),
  recipients: z.array(z.object({ country: z.string().trim().toUpperCase().max(2).nullable(), n: z.number().int().min(0).max(10_000_000) })).min(1).max(100),
});

export interface SmsCfg {
  enabled?: boolean; provider?: SmsProviderId; senderId?: string;
  twilio?: { accountSid?: string; authTokenEnc?: string; messagingServiceSid?: string; apiBase?: string };
  vonage?: { apiKey?: string; apiSecretEnc?: string; apiBase?: string };
  http?: { url?: string; method?: "POST" | "PUT" | "GET"; headersEnc?: string; headerNames?: string[]; bodyTemplate?: string; successPath?: string; successValue?: string; idPath?: string };
  webhookSecretEnc?: string; webhookSecretLast4?: string;
}

/** Texto -> palavra normalizada para comparar com PARAR/STOP (maiusculas, sem acento e sem pontuacao nas pontas). */
export function normalizeKeyword(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().replace(/^[\s.!,;:?"'`¡¿]+|[\s.!,;:?"'`]+$/g, "").replace(/\s+/g, " ").toUpperCase();
}
const OPT_OUT_SET = new Set(MANDATORY_OPT_OUT_KEYWORDS.map((k) => normalizeKeyword(k)));
export const isSmsOptOutText = (text: string) => OPT_OUT_SET.has(normalizeKeyword(text));

/** Recibo ou resposta, normalizado de varios formatos (nosso, Twilio, Vonage). */
export type SmsEvent =
  | { kind: "receipt"; id: string; status: "delivered" | "failed" | "sent"; error?: string }
  | { kind: "inbound"; from: string; text: string };

export function normalizeSmsEvents(body: any): SmsEvent[] {
  const list: any[] = Array.isArray(body) ? body : Array.isArray(body?.events) ? body.events : Array.isArray(body?.receipts) ? body.receipts : [body];
  const out: SmsEvent[] = [];
  for (const e of list) {
    if (!e || typeof e !== "object") continue;
    const text = e.text ?? e.Body ?? e.body;
    const from = e.from ?? e.From ?? e.msisdn;
    if ((e.type === "inbound" || e.direction === "inbound") && from && typeof text === "string") { out.push({ kind: "inbound", from: String(from), text }); continue; }
    const id = e.id ?? e.messageId ?? e["message-id"] ?? e.MessageSid ?? e.SmsSid ?? e.reference;
    const st = String(e.status ?? e.MessageStatus ?? e.SmsStatus ?? "").toLowerCase();
    if (!id || !st) continue;
    const status = /^(delivered|delivrd|success)$/.test(st) ? "delivered" : /(fail|undeliver|reject|expired|error|undeliv|blocked)/.test(st) ? "failed" : /^(sent|accepted|queued|submitted|sending)$/.test(st) ? "sent" : null;
    if (status) out.push({ kind: "receipt", id: String(id), status, error: e.error ?? e.ErrorMessage ?? e.err_code ? String(e.error ?? e.ErrorMessage ?? e.err_code).slice(0, 200) : undefined });
  }
  return out;
}

/** X-Twilio-Signature: base64(HMAC-SHA1(authToken, url + chaves ordenadas com valores)), comparacao em tempo constante. */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}
export function verifyTwilioSignature(authToken: string, url: string, params: Record<string, string>, header: string | undefined): boolean {
  if (!authToken || !header) return false;
  const a = Buffer.from(twilioSignature(authToken, url, params));
  const b = Buffer.from(header);
  return a.length === b.length && timingSafeEqual(a, b);
}

@Injectable()
export class SmsService {
  private readonly log = new Logger("Sms");
  constructor(private readonly db: DbService, private readonly crypto: CryptoService, private readonly audit: AuditService, private readonly brands: BrandsService) {}

  // ---------------------------------------------------------------- configuracao

  usable(c: SmsCfg): boolean {
    if (!c.enabled || !c.provider || !c.senderId) return false;
    if (c.provider === "twilio") return !!(c.twilio?.accountSid && c.twilio.authTokenEnc);
    if (c.provider === "vonage") return !!(c.vonage?.apiKey && c.vonage.apiSecretEnc);
    return !!c.http?.url;
  }

  view(c: SmsCfg) {
    return {
      enabled: !!c.enabled, provider: c.provider ?? "twilio", senderId: c.senderId ?? "", usable: this.usable(c),
      twilio: { accountSid: c.twilio?.accountSid ?? "", hasAuthToken: !!c.twilio?.authTokenEnc, messagingServiceSid: c.twilio?.messagingServiceSid ?? "", apiBase: c.twilio?.apiBase ?? "" },
      vonage: { apiKey: c.vonage?.apiKey ?? "", hasApiSecret: !!c.vonage?.apiSecretEnc, apiBase: c.vonage?.apiBase ?? "" },
      http: {
        url: c.http?.url ?? "", method: c.http?.method ?? "POST", headerNames: c.http?.headerNames ?? [], bodyTemplate: c.http?.bodyTemplate ?? "",
        successPath: c.http?.successPath ?? "", successValue: c.http?.successValue ?? "", idPath: c.http?.idPath ?? "",
      },
      webhook: { hasSecret: !!c.webhookSecretEnc, secretLast4: c.webhookSecretLast4 ?? null, path: "/api/v1/public/sms/{brandId}/receipt" },
    };
  }

  /** Mescla o que veio com o que ja esta gravado (segredos omitidos sao mantidos; vazio apaga). */
  buildConfig(b: z.infer<typeof smsConfigSchema>, cur: SmsCfg, user?: SessionUser): { next: SmsCfg; destinationChanged: boolean } {
    const next = this.buildConfigRaw(b, cur);
    // V15-2: trocar o destino (apiBase/url/metodo) com segredo guardado exige dono/admin E reenviar o segredo (ou apaga-lo).
    const norm = (u: string | undefined, d = "") => (u || d).trim().replace(/\/+$/, "").toLowerCase();
    let destinationChanged = false;
    const need = (what: string) => {
      destinationChanged = true;
      if (!user || !can(user, "users.manage")) throw forbidden(`so dono/admin troca o destino do SMS (${what}) com credencial guardada`);
    };
    if (b.provider === "twilio" && cur.twilio?.authTokenEnc && norm(cur.twilio.apiBase, "https://api.twilio.com") !== norm(next.twilio?.apiBase, "https://api.twilio.com")) {
      need("Twilio apiBase");
      if (b.twilio?.authToken === undefined) throw new ApiException(400, "credential_required", "ao trocar a apiBase reenvie o authToken (ou apague o atual)");
    }
    if (b.provider === "vonage" && cur.vonage?.apiSecretEnc && norm(cur.vonage.apiBase, "https://rest.nexmo.com") !== norm(next.vonage?.apiBase, "https://rest.nexmo.com")) {
      need("Vonage apiBase");
      if (b.vonage?.apiSecret === undefined) throw new ApiException(400, "credential_required", "ao trocar a apiBase reenvie o apiSecret (ou apague o atual)");
    }
    if (b.provider === "http" && cur.http?.headersEnc && (norm(cur.http.url) !== norm(next.http?.url) || (cur.http.method ?? "POST") !== next.http?.method)) {
      need("URL/metodo HTTP");
      if (b.http?.headers === undefined) throw new ApiException(400, "credential_required", "ao trocar a URL/metodo reenvie os cabecalhos (ou envie {} para apagar)");
    }
    return { next, destinationChanged };
  }

  private buildConfigRaw(b: z.infer<typeof smsConfigSchema>, cur: SmsCfg): SmsCfg {
    const secret = (given: string | undefined, enc: string | undefined) => (given === undefined ? enc : given === "" ? undefined : this.crypto.encrypt(given));
    const next: SmsCfg = { enabled: b.enabled, provider: b.provider, senderId: b.senderId, webhookSecretEnc: cur.webhookSecretEnc, webhookSecretLast4: cur.webhookSecretLast4 };
    if (b.provider === "twilio") {
      if (!b.twilio) throw badRequest("dados do Twilio ausentes");
      next.twilio = { accountSid: b.twilio.accountSid, messagingServiceSid: b.twilio.messagingServiceSid || undefined, apiBase: b.twilio.apiBase || undefined, authTokenEnc: secret(b.twilio.authToken, cur.twilio?.authTokenEnc) };
    } else if (b.provider === "vonage") {
      if (!b.vonage) throw badRequest("dados da Vonage ausentes");
      next.vonage = { apiKey: b.vonage.apiKey, apiBase: b.vonage.apiBase || undefined, apiSecretEnc: secret(b.vonage.apiSecret, cur.vonage?.apiSecretEnc) };
    } else {
      const h = b.http;
      if (!h) throw badRequest("dados do HTTP generico ausentes");
      if (!h.bodyTemplate.trim() && h.method !== "GET") throw badRequest("informe o corpo da requisicao (variaveis {to} e {text})");
      const hasVars = /\{text\}/.test(h.bodyTemplate) || /\{text\}/.test(h.url);
      if (!hasVars) throw badRequest("o corpo (ou a URL) precisa conter {text}");
      next.http = {
        url: h.url, method: h.method, bodyTemplate: h.bodyTemplate, successPath: h.successPath || undefined, successValue: h.successValue || undefined, idPath: h.idPath || undefined,
        headersEnc: h.headers ? this.crypto.encrypt(JSON.stringify(h.headers)) : cur.http?.headersEnc, headerNames: h.headers ? Object.keys(h.headers) : cur.http?.headerNames ?? [],
      };
    }
    for (const u of [next.twilio?.apiBase, next.vonage?.apiBase, next.http?.url]) {
      if (!u) continue;
      try {
        const x = new URL(u);
        if (x.protocol !== "https:" && !(process.env.SMS_ALLOW_PRIVATE_HOSTS === "1" && x.protocol === "http:")) throw new Error("https");
      } catch { throw badRequest("URL do provedor invalida (use https)"); }
    }
    return next;
  }

  credsOf(c: SmsCfg): SmsCreds {
    const d = (e?: string) => (e ? this.crypto.decrypt(e) : "");
    if (c.provider === "twilio") return { twilio: { accountSid: c.twilio!.accountSid!, authToken: d(c.twilio!.authTokenEnc), messagingServiceSid: c.twilio!.messagingServiceSid, apiBase: c.twilio!.apiBase } };
    if (c.provider === "vonage") return { vonage: { apiKey: c.vonage!.apiKey!, apiSecret: d(c.vonage!.apiSecretEnc), apiBase: c.vonage!.apiBase } };
    const h = c.http!;
    return { http: { url: h.url!, method: h.method ?? "POST", headers: h.headersEnc ? JSON.parse(d(h.headersEnc)) : {}, bodyTemplate: h.bodyTemplate ?? "", successPath: h.successPath, successValue: h.successValue, idPath: h.idPath } };
  }

  /** Gira o segredo do webhook de recibos. O valor completo so aparece nesta resposta. */
  async rotateWebhookSecret(user: SessionUser, brandId: string, ip?: string) {
    const secret = `smswh_${randomBytes(24).toString("base64url")}`;
    await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      await tx.execute(sql`
        insert into brand_channels (brand_id, tenant_id, sms) values (${brandId}, ${user.tenantId}, ${JSON.stringify({ webhookSecretEnc: this.crypto.encrypt(secret), webhookSecretLast4: secret.slice(-4) })}::jsonb)
        on conflict (brand_id) do update set sms = brand_channels.sms || ${JSON.stringify({ webhookSecretEnc: this.crypto.encrypt(secret), webhookSecretLast4: secret.slice(-4) })}::jsonb, updated_at = now()`);
      await tx.execute(sql`insert into sms_webhook_routes (brand_id, tenant_id) values (${brandId}, ${user.tenantId}) on conflict (brand_id) do nothing`);
      await this.audit.log(tx, user.tenantId, user, "channels.sms_webhook_secret", { type: "brand", id: brandId }, {}, ip);
    });
    return { secret, header: { timestamp: "x-timestamp", signature: "x-signature" }, algorithm: "sha256=HMAC(secret, `${timestamp}.${rawBody}`)", path: `/api/v1/public/sms/${brandId}/receipt` };
  }

  // ---------------------------------------------------------------- tabela de custo, opt-out

  async rates(tx: Tx, brandId: string): Promise<SmsRateTable> {
    const t: SmsRateTable = {};
    for (const r of await rows(tx, sql`select country, currency, price_per_segment::float8 as p from sms_country_costs where brand_id = ${brandId}`)) t[r.country] = { currency: r.currency, pricePerSegment: r.p };
    return t;
  }

  async getCosts(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await this.rates(tx, brandId);
      return { rows: Object.entries(r).map(([c, v]) => ({ country: c, currency: v.currency, pricePerSegment: v.pricePerSegment })).sort((a, b) => a.country.localeCompare(b.country)) };
    });
  }

  async putCosts(user: SessionUser, brandId: string, b: z.infer<typeof smsCostsSchema>, ip?: string) {
    if (new Set(b.rows.map((r) => r.country)).size !== b.rows.length) throw badRequest("pais repetido na tabela");
    await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      await tx.execute(sql`delete from sms_country_costs where brand_id = ${brandId}`);
      for (const r of b.rows) {
        await tx.execute(sql`insert into sms_country_costs (tenant_id, brand_id, country, currency, price_per_segment) values (${user.tenantId}, ${brandId}, ${r.country}, ${r.currency}, ${r.pricePerSegment})`);
      }
      await this.audit.log(tx, user.tenantId, user, "channels.sms_costs", { type: "brand", id: brandId }, { rows: b.rows.length }, ip);
    });
    return this.getCosts(user, brandId);
  }

  async estimate(user: SessionUser, brandId: string, b: z.infer<typeof smsEstimateSchema>) {
    const rates = await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return this.rates(tx, brandId);
    });
    const segs = Object.fromEntries(Object.entries(b.texts).filter(([, t]) => t.trim()).map(([l, t]) => [l, smsLength(t)]));
    return { ...estimateSms({ texts: b.texts, recipients: b.recipients, rates }), perLanguage: segs };
  }

  async listOptOuts(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const list = await rows(tx, sql`select phone_hash, source, at from sms_blocklist where brand_id = ${brandId} order by at desc limit 200`);
      const players = await one(tx, sql`select count(*)::int as n from channel_opt_outs where brand_id = ${brandId} and channel = 'sms'`);
      return { players: players?.n ?? 0, list: list.map((r) => ({ id: r.phone_hash, ref: String(r.phone_hash).slice(0, 8), source: r.source, at: r.at })) };
    });
  }

  async addOptOut(user: SessionUser, brandId: string, phone: string, ip?: string) {
    const e164 = normalizePhone(phone, null) ?? (/^\+\d{8,15}$/.test(phone.trim()) ? phone.trim() : null);
    if (!e164) throw badRequest("numero invalido (use o formato internacional, ex.: +5511999999999)");
    await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      await this.blockPhone(tx, user.tenantId, brandId, e164, "manual");
      await this.audit.log(tx, user.tenantId, user, "channels.sms_optout_add", { type: "brand", id: brandId }, {}, ip);
    });
    return this.listOptOuts(user, brandId);
  }

  async removeOptOut(user: SessionUser, brandId: string, id: string, ip?: string) {
    // V15-15: apagar um bloqueio (STOP do cliente) reabre envio para quem pediu para sair: so dono/admin, e fica na auditoria com a origem.
    if (!can(user, "users.manage")) throw forbidden("so dono/admin remove um bloqueio de SMS (opt-out)");
    await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const cur = await one(tx, sql`select source from sms_blocklist where brand_id = ${brandId} and phone_hash = ${id}`);
      await tx.execute(sql`delete from sms_blocklist where brand_id = ${brandId} and phone_hash = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "channels.sms_optout_remove", { type: "brand", id: brandId }, { ref: id.slice(0, 8), source: cur?.source ?? null }, ip);
    });
    return this.listOptOuts(user, brandId);
  }

  /** Bloqueia o numero na marca e marca como opt-out de SMS os jogadores com esse celular. */
  async blockPhone(tx: Tx, tenantId: string, brandId: string, e164: string, source: string): Promise<number> {
    const hash = this.crypto.lookupHash(e164);
    await tx.execute(sql`insert into sms_blocklist (tenant_id, brand_id, phone_hash, source) values (${tenantId}, ${brandId}, ${hash}, ${source}) on conflict (brand_id, phone_hash) do nothing`);
    const ps = await rows(tx, sql`select id from players where brand_id = ${brandId} and phone_hash = ${hash}`);
    for (const p of ps) {
      await tx.execute(sql`insert into channel_opt_outs (tenant_id, brand_id, player_id, channel, source) values (${tenantId}, ${brandId}, ${p.id}, 'sms', ${source}) on conflict (player_id, channel) do nothing`);
    }
    return ps.length;
  }

  async isBlocked(tx: Tx, brandId: string, phoneHash: string | null): Promise<boolean> {
    if (!phoneHash) return false;
    return !!(await one(tx, sql`select 1 from sms_blocklist where brand_id = ${brandId} and phone_hash = ${phoneHash}`));
  }

  // ---------------------------------------------------------------- envio

  async send(c: SmsCfg, brandId: string, m: { id: string; to: string; text: string }): Promise<{ accepted: boolean; id?: string; error?: string }> {
    const provider = SMS_PROVIDER_REGISTRY[c.provider!];
    const base = config.publicBaseUrl.replace(/\/$/, "");
    try {
      return await provider.send(this.credsOf(c), { to: m.to, text: m.text, from: c.senderId!, callbackUrl: `${base}/api/v1/public/sms/${brandId}/receipt`, reference: m.id });
    } catch (e) {
      return { accepted: false, error: String((e as Error).message).slice(0, 200) };
    }
  }

  // ---------------------------------------------------------------- webhook (recibos de entrega e respostas), assinado

  async handleWebhook(brandId: string, headers: Record<string, string | string[] | undefined>, rawBody: Buffer | undefined, body: unknown) {
    if (!/^[0-9a-f-]{36}$/i.test(brandId)) throw new ApiException(404, "not_found", "casa nao encontrada");
    const b = await this.db.rawRows(sql`select tenant_id from sms_webhook_brand(${brandId})`).catch(() => [] as Row[]);
    const info = b[0];
    if (!info) throw new ApiException(404, "not_found", "casa nao encontrada");
    return this.db.withTenant(info.tenant_id, async (tx) => {
      const r = await one(tx, sql`select sms from brand_channels where brand_id = ${brandId}`);
      const cfg = (r?.sms ?? {}) as SmsCfg;
      if (!cfg.webhookSecretEnc) throw new ApiException(401, "webhook_not_configured", "webhook sem segredo: gere em Canais > SMS");
      const h = (k: string) => { const v = headers[k]; return Array.isArray(v) ? v[0] : v; };
      if (/^application\/x-www-form-urlencoded/i.test(h("content-type") ?? "")) {
        // Twilio: assinatura propria com o auth token do provedor (nao usa o segredo HMAC do webhook).
        const token = cfg.provider === "twilio" && cfg.twilio?.authTokenEnc ? this.crypto.decrypt(cfg.twilio.authTokenEnc) : "";
        const params: Record<string, string> = {};
        for (const [k, v] of Object.entries((body ?? {}) as Record<string, unknown>)) params[k] = Array.isArray(v) ? String(v[0] ?? "") : String(v ?? "");
        const url = `${config.publicBaseUrl.replace(/\/$/, "")}/api/v1/public/sms/${brandId}/receipt`;
        if (!verifyTwilioSignature(token, url, params, h("x-twilio-signature"))) throw new ApiException(401, "signature_invalid", "assinatura invalida");
      } else {
        const check = verifySignature(this.crypto.decrypt(cfg.webhookSecretEnc), h("x-timestamp"), h("x-signature"), rawBody ? rawBody.toString("utf8") : "");
        if (!check.ok) throw new ApiException(401, `signature_${check.reason}`, "assinatura invalida");
      }
      // V15-13: mesma requisicao assinada (replay dentro da janela de tolerancia) nao e processada duas vezes.
      const sig = h("x-twilio-signature") ?? h("x-signature") ?? "";
      if (sig && !(await sharedFirstSeen(`smswh:${brandId}:${createHmac("sha256", "smswh").update(`${sig}|${rawBody?.length ?? 0}`).digest("hex")}`, 900))) return { ok: true, receipts: 0, optOuts: 0, duplicate: true };
      const events = normalizeSmsEvents(body);
      const out = { receipts: 0, optOuts: 0 };
      for (const e of events) {
        if (e.kind === "receipt") {
          const m = await one(tx, sql`
            select id, status from channel_messages where brand_id = ${brandId} and channel = 'sms' and (external_id = ${e.id} or id::text = ${e.id}) limit 1`);
          if (!m) continue;
          if (e.status === "delivered") await tx.execute(sql`update channel_messages set status = 'entregue', delivered_at = coalesce(delivered_at, now()) where id = ${m.id}`);
          else if (e.status === "failed") await tx.execute(sql`update channel_messages set status = 'falhou', failed_reason = ${e.error ?? "falha informada pelo provedor"} where id = ${m.id} and status <> 'entregue'`);
          else await tx.execute(sql`update channel_messages set status = 'enviada' where id = ${m.id} and status = 'na_fila'`);
          out.receipts++;
        } else if (isSmsOptOutText(e.text)) {
          const e164 = normalizePhone(e.from, null) ?? (e.from.startsWith("+") ? e.from : `+${e.from.replace(/\D/g, "")}`);
          await this.blockPhone(tx, info.tenant_id, brandId, e164, "sms_keyword");
          out.optOuts++;
        }
      }
      return { ok: true, ...out };
    });
  }
}

