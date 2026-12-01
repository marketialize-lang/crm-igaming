/**
 * WhatsApp Cloud API oficial (Meta Graph API).
 *  - Envio: POST /{versao}/{phone_number_id}/messages (template, texto e midia).
 *  - Webhooks: verificacao (GET hub.challenge) e eventos (POST assinado com X-Hub-Signature-256).
 *    O parse fica em parseCloudWebhook (funcao pura); o servidor HTTP do gateway verifica a assinatura.
 *  - Qualidade e tier de limite: refreshInfo (GET /{phone_number_id}) + eventos phone_number_quality_update.
 *  - Templates aprovados: syncTemplates (GET /{waba_id}/message_templates).
 *
 * Apostas: a Meta so permite mensagens de apostas com autorizacao por escrito e em paises permitidos.
 * A aprovacao e do operador; este codigo nao contorna nenhuma restricao.
 */
import type { AccountConfig, AccountStatus, BmPhoneNumber, BmTemplateInfo, OutboundMessage, QualityRating } from "../contract.js";
import { ProviderError, type BmCredentials, type BmSyncResult, type Provider, type ProviderContext, type ProviderEvent, type ProviderSendInput, type ProviderSendResult, type TemplateInfo } from "./types.js";

export const GRAPH_BASE = "https://graph.facebook.com";

type Json = Record<string, unknown>;
type InboundMedia = Extract<ProviderEvent, { type: "inbound" }>["mediaType"];

export function buildCloudPayload(to: string, message: OutboundMessage): Json {
  const base: Json = { messaging_product: "whatsapp", recipient_type: "individual", to: to.replace(/^\+/, "") };
  if (message.kind === "text") return { ...base, type: "text", text: { body: message.text, preview_url: message.previewUrl } };
  if (message.kind === "media") {
    const media: Json = { link: message.link };
    if (message.caption && message.mediaType !== "audio") media.caption = message.caption;
    if (message.filename && message.mediaType === "document") media.filename = message.filename;
    return { ...base, type: message.mediaType, [message.mediaType]: media };
  }
  const param = (p: (typeof message.bodyParams)[number]): Json =>
    p.type === "text"
      ? { type: "text", text: p.text }
      : p.type === "currency"
        ? { type: "currency", currency: { fallback_value: p.fallback, code: p.code, amount_1000: p.amount1000 } }
        : { type: "date_time", date_time: { fallback_value: p.fallback } };
  const components: Json[] = [];
  if (message.header) {
    if (message.header.type === "text") components.push({ type: "header", parameters: message.header.params.map(param) });
    else {
      const m: Json = { link: message.header.link };
      if (message.header.type === "document" && message.header.filename) m.filename = message.header.filename;
      components.push({ type: "header", parameters: [{ type: message.header.type, [message.header.type]: m }] });
    }
  }
  if (message.bodyParams.length) components.push({ type: "body", parameters: message.bodyParams.map(param) });
  for (const b of message.buttons) {
    components.push({
      type: "button",
      sub_type: b.subType,
      index: String(b.index),
      parameters: [b.subType === "url" ? { type: "text", text: b.param } : { type: "payload", payload: b.param }],
    });
  }
  return { ...base, type: "template", template: { name: message.name, language: { code: message.language }, ...(components.length ? { components } : {}) } };
}

/** Classifica erros da Graph API (codigos documentados pela Meta). */
export function classifyCloudError(httpStatus: number, err: { code?: number; error_subcode?: number; message?: string; error_user_msg?: string; error_data?: { details?: string } } | undefined, retryAfterHeader?: string | null): ProviderError {
  const code = err?.code;
  const msg = `${err?.error_user_msg ?? err?.message ?? `HTTP ${httpStatus}`}${err?.error_data?.details ? ` — ${err.error_data.details}` : ""}`;
  const retryAfterMs = retryAfterHeader && Number(retryAfterHeader) > 0 ? Number(retryAfterHeader) * 1000 : undefined;
  const c = String(code ?? httpStatus);
  switch (code) {
    case 131047: // mais de 24h desde a ultima mensagem do usuario: so template
      return new ProviderError(msg, c, false, "request");
    case 131026: // nao entregavel (sem WhatsApp, versao antiga...)
    case 131051: // tipo nao suportado
    case 131021: // remetente = destinatario
    case 131050: // usuario parou de receber marketing deste negocio
      return new ProviderError(msg, c, false, "recipient");
    case 130429: // limite de vazao
    case 131056: // limite por par remetente-destinatario
    case 4: // limite de chamadas da aplicacao
    case 80007: // limite da WABA
      return new ProviderError(msg, c, true, "account", null, retryAfterMs ?? 60_000);
    case 131048: // limite por spam: numero restringido por qualidade
    case 368: // bloqueado temporariamente por violacao de politica
      return new ProviderError(msg, c, false, "account", "restricted");
    case 131031: // conta bloqueada
      return new ProviderError(msg, c, false, "account", "banned");
    case 190: // token expirado/invalido
    case 10: // permissao
    case 200:
    case 131005: // acesso negado
      return new ProviderError(msg, c, false, "account", "disconnected");
    case 132000: // parametros do template
    case 132001: // template nao existe
    case 132005:
    case 132007: // conteudo viola politica
    case 132012:
    case 131008: // parametro obrigatorio faltando
    case 131009:
    case 100: // parametro invalido
      return new ProviderError(msg, c, false, "request");
  }
  if (httpStatus === 429) return new ProviderError(msg, c, true, "account", null, retryAfterMs ?? 60_000);
  if (httpStatus >= 500) return new ProviderError(msg, c, true, "request", null, retryAfterMs);
  return new ProviderError(msg, c, false, "request");
}

/** Status do numero na Meta -> status do CRM. */
export function mapPhoneStatus(raw: unknown): AccountStatus {
  const st = String(raw ?? "CONNECTED").toUpperCase();
  return st === "BANNED" ? "banned" : st === "RESTRICTED" || st === "FLAGGED" ? "restricted" : st === "DISCONNECTED" || st === "UNPAIRED" || st === "UNVERIFIED" ? "disconnected" : "connected";
}
export function mapQuality(raw: unknown): QualityRating {
  const q = String(raw ?? "UNKNOWN").toUpperCase();
  return (["GREEN", "YELLOW", "RED"].includes(q) ? q : "UNKNOWN") as QualityRating;
}

const QUALITY_EVENTS: Record<string, QualityRating> = { FLAGGED: "YELLOW", DOWNGRADE: "RED", UNFLAGGED: "GREEN", UPGRADE: "GREEN", ONBOARDING: "GREEN" };

/**
 * Converte o corpo de um webhook da Cloud API em eventos internos.
 * `resolveAccount(phoneNumberId)` -> id da conta no CRM. `accountsByWaba(wabaId)` -> contas de uma WABA (eventos de conta).
 */
export function parseCloudWebhook(
  body: unknown,
  resolveAccount: (phoneNumberId: string) => string | null,
  accountsByWaba: (wabaId: string) => string[] = () => [],
  resolveByDisplayPhone: (displayPhone: string) => string | null = () => null,
): ProviderEvent[] {
  const out: ProviderEvent[] = [];
  const b = body as { object?: string; entry?: { id?: string; changes?: { field?: string; value?: Json }[] }[] };
  if (b?.object !== "whatsapp_business_account" || !Array.isArray(b.entry)) return out;
  for (const entry of b.entry) {
    for (const ch of entry.changes ?? []) {
      const v = (ch.value ?? {}) as Json;
      if (ch.field === "messages") {
        const meta = v.metadata as { phone_number_id?: string } | undefined;
        const accountId = meta?.phone_number_id ? resolveAccount(meta.phone_number_id) : null;
        if (!accountId) continue;
        for (const s of (v.statuses as Json[] | undefined) ?? []) {
          const status = String(s.status);
          if (!["sent", "delivered", "read", "failed"].includes(status)) continue;
          const err = ((s.errors as Json[] | undefined) ?? [])[0] as { code?: number; title?: string; message?: string; error_data?: { details?: string } } | undefined;
          const pr = s.pricing as { billable?: unknown; category?: unknown; pricing_model?: unknown } | undefined;
          const pricing = pr && typeof pr.category === "string"
            ? { billable: pr.billable === true, category: pr.category.toLowerCase(), model: typeof pr.pricing_model === "string" ? pr.pricing_model : null }
            : undefined;
          out.push({
            type: "status",
            accountId,
            providerMessageId: String(s.id),
            status: status as "sent" | "delivered" | "read" | "failed",
            at: new Date(Number(s.timestamp) * 1000 || Date.now()),
            ...(err ? { errorCode: String(err.code ?? ""), errorDetail: [err.title ?? err.message, err.error_data?.details].filter(Boolean).join(" — ") } : {}),
            ...(pricing ? { pricing } : {}),
          });
        }
        for (const m of (v.messages as Json[] | undefined) ?? []) {
          const type = String(m.type);
          let text: string | null = null;
          let mediaType: InboundMedia = null;
          if (type === "text") text = String((m.text as Json)?.body ?? "");
          else if (type === "button") {
            text = String((m.button as Json)?.text ?? (m.button as Json)?.payload ?? "");
            mediaType = "button";
          } else if (type === "interactive") {
            const i = m.interactive as { button_reply?: { title?: string }; list_reply?: { title?: string } };
            text = i?.button_reply?.title ?? i?.list_reply?.title ?? null;
            mediaType = "interactive";
          } else if (["image", "video", "audio", "document", "sticker", "location"].includes(type)) {
            mediaType = type as InboundMedia;
            text = ((m[type] as Json)?.caption as string | undefined) ?? null;
          }
          const rf = m.referral as { ctwa_clid?: unknown; source_id?: unknown; source_type?: unknown; headline?: unknown } | undefined;
          const str = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 300) : null);
          const referral = rf && typeof rf === "object" ? { ctwaClid: str(rf.ctwa_clid), sourceId: str(rf.source_id), sourceType: str(rf.source_type), headline: str(rf.headline) } : undefined;
          out.push({
            type: "inbound",
            accountId,
            providerMessageId: String(m.id),
            fromPhone: "+" + String(m.from).replace(/^\+/, ""),
            text,
            mediaType,
            replyToProviderMessageId: ((m.context as Json | undefined)?.id as string | undefined) ?? null,
            at: new Date(Number(m.timestamp) * 1000 || Date.now()),
            ...(referral && (referral.ctwaClid || referral.sourceId) ? { referral } : {}),
          });
        }
      } else if (ch.field === "phone_number_quality_update") {
        const display = String(v.display_phone_number ?? "");
        const accountId = resolveByDisplayPhone(display.startsWith("+") ? display : "+" + display.replace(/\D/g, ""));
        if (!accountId) continue;
        const q = QUALITY_EVENTS[String(v.event)] ?? "UNKNOWN";
        out.push({ type: "account", accountId, quality: q, messagingTier: (v.current_limit as string | undefined) ?? null, detail: `quality_update:${String(v.event)}` });
      } else if (ch.field === "message_template_status_update") {
        // entry.id = WABA. Um evento por modelo; accountId so identifica a casa e o app que assinou (W-1).
        const waba = String(entry.id ?? "");
        const accountId = accountsByWaba(waba)[0];
        const name = String(v.message_template_name ?? "");
        if (!accountId || !name) continue;
        const reason = (v.reason as string | undefined) ?? ((v.other_info as Json | undefined)?.description as string | undefined) ?? null;
        out.push({
          type: "template", accountId, wabaId: waba, name, language: String(v.message_template_language ?? ""),
          metaTemplateId: v.message_template_id !== undefined ? String(v.message_template_id) : null,
          status: String(v.event ?? "PENDING"), reason: reason && reason !== "NONE" ? reason : null,
        });
      } else if (ch.field === "account_update") {
        const ev = String(v.event ?? "");
        let status: AccountStatus | null = null;
        if (["DISABLED_UPDATE", "ACCOUNT_DELETED"].includes(ev)) status = "banned";
        else if (["ACCOUNT_RESTRICTION", "ACCOUNT_VIOLATION"].includes(ev)) status = "restricted";
        if (!status) continue;
        for (const accountId of accountsByWaba(String(entry.id ?? ""))) out.push({ type: "account", accountId, status, detail: `account_update:${ev}` });
      }
    }
  }
  return out;
}

export class CloudApiProvider implements Provider {
  readonly kind = "cloud";
  readonly supportsTemplates = true;
  readonly requiresRiskAcceptance = false;
  private readonly http: typeof fetch;

  constructor(private readonly ctx: ProviderContext, private readonly graphBase = GRAPH_BASE, private readonly appId = process.env.META_APP_ID ?? "") {
    this.http = ctx.fetch ?? fetch;
  }

  private cloud(account: AccountConfig) {
    if (!account.cloud) throw new ProviderError("conta sem configuracao da Cloud API", "config", false, "account", "disconnected");
    return account.cloud;
  }

  private call(account: AccountConfig, path: string, init: { method: string; body?: Json }): Promise<Json> {
    return this.callWith(this.cloud(account), path, init);
  }

  private async callWith(c: { accessTokenEnc: string; apiVersion: string }, path: string, init: { method: string; body?: Json }): Promise<Json> {
    const token = this.ctx.decrypt(c.accessTokenEnc);
    let res: Response;
    try {
      res = await this.http(`${this.graphBase}/${c.apiVersion}/${path}`, {
        method: init.method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new ProviderError(`erro de rede com a Meta: ${(e as Error).message}`, "network", true, "request");
    }
    const text = await res.text();
    let json: Json = {};
    try {
      json = text ? (JSON.parse(text) as Json) : {};
    } catch {
      /* corpo nao JSON */
    }
    if (!res.ok) throw classifyCloudError(res.status, json.error as never, res.headers.get("retry-after"));
    return json;
  }

  private async uploadBmTemplateSample(bm: BmCredentials, png: Buffer): Promise<string> {
    if (!/^\d{5,30}$/.test(this.appId)) throw new ProviderError("Configure META_APP_ID para enviar o exemplo de imagem à Meta", "meta_app_id_missing", false, "request");
    if (!png.length || png.length > 550_000 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new ProviderError("exemplo de imagem PNG inválido", "invalid_media_sample", false, "request");
    const init = await this.callWith(bm, `${this.appId}/uploads?file_length=${png.length}&file_type=image%2Fpng`, { method: "POST" });
    const uploadId = typeof init.id === "string" ? init.id : "";
    if (!uploadId || uploadId.length > 512) throw new ProviderError("Meta não retornou sessão de upload", "media_upload_session_missing", true, "request");
    const token = this.ctx.decrypt(bm.accessTokenEnc);
    let response: Response;
    try {
      response = await this.http(`${this.graphBase}/${bm.apiVersion}/${uploadId}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream", file_offset: "0", file_size: String(png.length) },
        body: png as unknown as BodyInit,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new ProviderError(`erro de rede no upload de amostra à Meta: ${(e as Error).message}`, "media_upload_network", true, "request");
    }
    const text = await response.text();
    let json: Json = {};
    try { json = text ? JSON.parse(text) as Json : {}; } catch { /* resposta não JSON */ }
    if (!response.ok) throw classifyCloudError(response.status, json.error as never, response.headers.get("retry-after"));
    const handle = typeof json.h === "string" ? json.h : "";
    if (!handle || handle.length > 10_000) throw new ProviderError("Meta não retornou handle da imagem", "media_handle_missing", true, "request");
    return handle;
  }

  async connect(account: AccountConfig): Promise<void> {
    // Valida o token/numero com uma leitura simples; o status vem de refreshInfo.
    try {
      const info = await this.refreshInfo(account);
      this.ctx.emit({ type: "account", accountId: account.id, status: info.status ?? "connected", quality: info.quality, messagingTier: info.messagingTier ?? null, detail: null });
    } catch (e) {
      const pe = e as ProviderError;
      this.ctx.emit({ type: "account", accountId: account.id, status: pe.accountEffect ?? "disconnected", detail: pe.message });
    }
  }

  async disconnect(accountId: string): Promise<void> {
    this.ctx.emit({ type: "account", accountId, status: "disabled", detail: null });
  }

  async refreshInfo(account: AccountConfig): Promise<{ quality?: QualityRating; messagingTier?: string | null; status?: AccountStatus }> {
    const c = this.cloud(account);
    const j = await this.call(account, `${c.phoneNumberId}?fields=quality_rating,messaging_limit_tier,status,name_status`, { method: "GET" });
    return { quality: mapQuality(j.quality_rating), messagingTier: (j.messaging_limit_tier as string | undefined) ?? null, status: mapPhoneStatus(j.status) };
  }

  async send(input: ProviderSendInput): Promise<ProviderSendResult> {
    const c = this.cloud(input.account);
    const j = await this.call(input.account, `${c.phoneNumberId}/messages`, { method: "POST", body: buildCloudPayload(input.to, input.message) });
    const id = ((j.messages as { id?: string }[] | undefined) ?? [])[0]?.id;
    if (!id) throw new ProviderError("resposta da Meta sem id da mensagem", "no_message_id", true, "request");
    return { providerMessageId: id };
  }

  async syncTemplates(account: AccountConfig): Promise<TemplateInfo[]> {
    const c = this.cloud(account);
    const out: TemplateInfo[] = [];
    let path: string | null = `${c.wabaId}/message_templates?fields=name,language,status,category,components&limit=200`;
    for (let page = 0; path && page < 50; page++) {
      const j = await this.call(account, path, { method: "GET" });
      for (const t of (j.data as Json[] | undefined) ?? []) {
        out.push({ name: String(t.name), language: String(t.language), status: String(t.status), category: String(t.category), components: t.components ?? [] });
      }
      const after = ((j.paging as Json | undefined)?.cursors as Json | undefined)?.after as string | undefined;
      path = (j.paging as Json | undefined)?.next && after ? `${c.wabaId}/message_templates?fields=name,language,status,category,components&limit=200&after=${encodeURIComponent(after)}` : null;
    }
    return out;
  }

  // ------------------------------------------------------------------ BM de disparo (WABA do proprio dono)

  /** Valida o token (leitura da WABA), lista os numeros e os modelos. Falha de token/permissao sobe como ProviderError (nao ha numeros sem token valido). */
  async bmSync(bm: BmCredentials): Promise<BmSyncResult> {
    const waba = await this.callWith(bm, `${bm.wabaId}?fields=id,name`, { method: "GET" });
    if (String(waba.id ?? bm.wabaId) !== bm.wabaId) throw new ProviderError("a Meta devolveu outra WABA para este token", "waba_mismatch", false, "account", "disconnected");
    const phoneNumbers: BmPhoneNumber[] = [];
    let path: string | null = `${bm.wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating,messaging_limit_tier,status&limit=100`;
    for (let page = 0; path && page < 20; page++) {
      const j = await this.callWith(bm, path, { method: "GET" });
      for (const n of (j.data as Json[] | undefined) ?? []) {
        const digits = String(n.display_phone_number ?? "").replace(/\D/g, "");
        if (!/^\d{5,30}$/.test(String(n.id)) || digits.length < 6 || digits.length > 15) continue;
        phoneNumbers.push({
          phoneNumberId: String(n.id), phoneNumber: `+${digits}`, verifiedName: (n.verified_name as string | undefined) ?? null,
          quality: mapQuality(n.quality_rating), messagingTier: (n.messaging_limit_tier as string | undefined) ?? null, status: mapPhoneStatus(n.status),
        });
      }
      const after = ((j.paging as Json | undefined)?.cursors as Json | undefined)?.after as string | undefined;
      path = (j.paging as Json | undefined)?.next && after ? `${bm.wabaId}/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating,messaging_limit_tier,status&limit=100&after=${encodeURIComponent(after)}` : null;
    }
    let templates: BmTemplateInfo[] | null = [];
    try {
      let tp: string | null = `${bm.wabaId}/message_templates?fields=id,name,language,status,category,components,rejected_reason&limit=200`;
      for (let page = 0; tp && page < 50; page++) {
        const j = await this.callWith(bm, tp, { method: "GET" });
        for (const t of (j.data as Json[] | undefined) ?? []) {
          const reason = t.rejected_reason as string | undefined;
          templates.push({
            id: t.id !== undefined ? String(t.id) : null, name: String(t.name), language: String(t.language), status: String(t.status),
            category: String(t.category), components: t.components ?? [], reason: reason && reason !== "NONE" ? reason : null,
          });
        }
        const after = ((j.paging as Json | undefined)?.cursors as Json | undefined)?.after as string | undefined;
        tp = (j.paging as Json | undefined)?.next && after ? `${bm.wabaId}/message_templates?fields=id,name,language,status,category,components,rejected_reason&limit=200&after=${encodeURIComponent(after)}` : null;
      }
    } catch {
      templates = null; // numeros valem mesmo sem a lista de modelos
    }
    return { name: (waba.name as string | undefined) ?? null, phoneNumbers, templates };
  }

  /** POST /{waba}/message_templates: o modelo nasce PENDING; aprovacao/recusa chega por sync e pelo webhook message_template_status_update. */
  async bmCreateTemplate(bm: BmCredentials, t: { name: string; language: string; category: string; components: unknown[]; mediaAsset?: { assetId: string; pngBase64: string } }): Promise<{ metaTemplateId: string; status: string }> {
    let components = t.components;
    if (t.mediaAsset) {
      let png: Buffer;
      try { png = Buffer.from(t.mediaAsset.pngBase64, "base64"); } catch { throw new ProviderError("exemplo de imagem inválido", "invalid_media_sample", false, "request"); }
      if (png.toString("base64") !== t.mediaAsset.pngBase64) throw new ProviderError("exemplo de imagem inválido", "invalid_media_sample", false, "request");
      const imageHeaders = components.filter((c) => (c as Json).type === "HEADER" && (c as Json).format === "IMAGE");
      if (imageHeaders.length !== 1) throw new ProviderError("header IMAGE inválido para o modelo", "invalid_media_header", false, "request");
      const handle = await this.uploadBmTemplateSample(bm, png);
      components = components.map((c) => (c as Json).type === "HEADER" && (c as Json).format === "IMAGE"
        ? { ...(c as Json), example: { header_handle: [handle] } } : c);
    }
    const j = await this.callWith(bm, `${bm.wabaId}/message_templates`, { method: "POST", body: { name: t.name, language: t.language, category: t.category, components } });
    if (!j.id) throw new ProviderError("resposta da Meta sem id do modelo", "no_template_id", true, "request");
    return { metaTemplateId: String(j.id), status: String(j.status ?? "PENDING") };
  }

  async close(): Promise<void> {}
}
