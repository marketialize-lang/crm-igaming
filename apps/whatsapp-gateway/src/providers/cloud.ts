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
import type { AccountConfig, AccountStatus, OutboundMessage, QualityRating } from "../contract.js";
import { ProviderError, type Provider, type ProviderContext, type ProviderEvent, type ProviderSendInput, type ProviderSendResult, type TemplateInfo } from "./types.js";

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
export function classifyCloudError(httpStatus: number, err: { code?: number; error_subcode?: number; message?: string; error_data?: { details?: string } } | undefined, retryAfterHeader?: string | null): ProviderError {
  const code = err?.code;
  const msg = `${err?.message ?? `HTTP ${httpStatus}`}${err?.error_data?.details ? ` — ${err.error_data.details}` : ""}`;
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
          out.push({
            type: "status",
            accountId,
            providerMessageId: String(s.id),
            status: status as "sent" | "delivered" | "read" | "failed",
            at: new Date(Number(s.timestamp) * 1000 || Date.now()),
            ...(err ? { errorCode: String(err.code ?? ""), errorDetail: [err.title ?? err.message, err.error_data?.details].filter(Boolean).join(" — ") } : {}),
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
          out.push({
            type: "inbound",
            accountId,
            providerMessageId: String(m.id),
            fromPhone: "+" + String(m.from).replace(/^\+/, ""),
            text,
            mediaType,
            replyToProviderMessageId: ((m.context as Json | undefined)?.id as string | undefined) ?? null,
            at: new Date(Number(m.timestamp) * 1000 || Date.now()),
          });
        }
      } else if (ch.field === "phone_number_quality_update") {
        const display = String(v.display_phone_number ?? "");
        const accountId = resolveByDisplayPhone(display.startsWith("+") ? display : "+" + display.replace(/\D/g, ""));
        if (!accountId) continue;
        const q = QUALITY_EVENTS[String(v.event)] ?? "UNKNOWN";
        out.push({ type: "account", accountId, quality: q, messagingTier: (v.current_limit as string | undefined) ?? null, detail: `quality_update:${String(v.event)}` });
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

  constructor(private readonly ctx: ProviderContext, private readonly graphBase = GRAPH_BASE) {
    this.http = ctx.fetch ?? fetch;
  }

  private cloud(account: AccountConfig) {
    if (!account.cloud) throw new ProviderError("conta sem configuracao da Cloud API", "config", false, "account", "disconnected");
    return account.cloud;
  }

  private async call(account: AccountConfig, path: string, init: { method: string; body?: Json }): Promise<Json> {
    const c = this.cloud(account);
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
    const q = String(j.quality_rating ?? "UNKNOWN").toUpperCase();
    const st = String(j.status ?? "CONNECTED").toUpperCase();
    return {
      quality: (["GREEN", "YELLOW", "RED"].includes(q) ? q : "UNKNOWN") as QualityRating,
      messagingTier: (j.messaging_limit_tier as string | undefined) ?? null,
      status: st === "BANNED" ? "banned" : st === "RESTRICTED" || st === "FLAGGED" ? "restricted" : st === "DISCONNECTED" ? "disconnected" : "connected",
    };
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

  async close(): Promise<void> {}
}
