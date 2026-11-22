/**
 * Ponto de extensao para PLUGINS EXTERNOS.
 * Um plugin e um SERVICO SEPARADO (outro processo/conteiner) que fala com o gateway por HTTP assinado.
 * Nada de codigo do plugin e carregado dentro do gateway: isso mantem licencas incompativeis (ex.: GPL do
 * conector por QR Code) fora do nucleo vendido.
 *
 * Protocolo v1 (detalhes em docs/CONTRATO-WHATSAPP.md, secao "Plugins"):
 *   gateway -> plugin   GET  /v1/manifest
 *                       POST /v1/accounts/:id/connect   { account, riskAcceptance }
 *                       POST /v1/accounts/:id/disconnect
 *                       POST /v1/accounts/:id/logout
 *                       POST /v1/accounts/:id/messages  { requestId, to, text?, media? }  -> { providerMessageId }
 *   plugin -> gateway   POST /plugins/:nome/events       { events: [...] }
 * Autenticacao nos dois sentidos: X-Timestamp + X-Signature = sha256=HMAC(segredo, `${ts}.${corpo}`) (mesmo esquema do contrato v1).
 */
import { signPayload, verifySignature } from "@crm/shared";
import type { AccountConfig } from "../contract.js";
import { ProviderError, type Provider, type ProviderContext, type ProviderEvent, type ProviderSendInput, type ProviderSendResult } from "./types.js";

export interface PluginManifest {
  name: string;
  version: string;
  protocol: 1;
  license: string;
  requiresRiskAcceptance: boolean;
  supportsTemplates: boolean;
  description?: string;
}

export interface PluginRegistration {
  /** nome curto: o provider das contas fica "plugin:<nome>" */
  name: string;
  baseUrl: string;
  secret: string;
}

/** Le WA_PLUGINS="qr" + WA_PLUGIN_QR_URL + WA_PLUGIN_QR_SECRET. */
export function pluginsFromEnv(env: NodeJS.ProcessEnv = process.env): PluginRegistration[] {
  const names = (env.WA_PLUGINS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return names.map((name) => {
    const key = name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
    const baseUrl = env[`WA_PLUGIN_${key}_URL`];
    const secret = env[`WA_PLUGIN_${key}_SECRET`];
    if (!baseUrl || !secret) throw new Error(`plugin ${name}: defina WA_PLUGIN_${key}_URL e WA_PLUGIN_${key}_SECRET`);
    if (secret.length < 32) throw new Error(`plugin ${name}: segredo muito curto (minimo 32 caracteres)`);
    return { name, baseUrl: baseUrl.replace(/\/+$/, ""), secret };
  });
}

type WireEvent =
  | { type: "status"; accountId: string; providerMessageId: string; status: "sent" | "delivered" | "read" | "failed"; at: string; errorCode?: string; errorDetail?: string }
  | { type: "inbound"; accountId: string; providerMessageId: string; fromPhone: string; text: string | null; mediaType: string | null; replyToProviderMessageId: string | null; at: string }
  | { type: "account"; accountId: string; status?: string; detail?: string | null }
  | { type: "qr"; accountId: string; qr: string; expiresAt: string };

const ACCOUNT_STATUSES = new Set(["connected", "connecting", "qr_required", "disconnected", "restricted", "banned", "disabled"]);
const INBOUND_MEDIA = new Set(["image", "video", "audio", "document", "sticker", "location", "button", "interactive"]);

/** Valida e converte eventos vindos do plugin (nunca confiar cegamente: e outro processo). */
export function parsePluginEvents(body: unknown, knownAccount: (id: string) => boolean): ProviderEvent[] {
  const events = (body as { events?: unknown[] })?.events;
  if (!Array.isArray(events) || events.length > 500) throw new Error("corpo invalido: esperado { events: [...] } com ate 500");
  const out: ProviderEvent[] = [];
  for (const raw of events as WireEvent[]) {
    if (!raw || typeof raw !== "object" || !knownAccount(String(raw.accountId))) continue;
    if (raw.type === "status" && ["sent", "delivered", "read", "failed"].includes(raw.status)) {
      out.push({ type: "status", accountId: raw.accountId, providerMessageId: String(raw.providerMessageId), status: raw.status, at: new Date(raw.at), errorCode: raw.errorCode, errorDetail: raw.errorDetail });
    } else if (raw.type === "inbound" && /^\+\d{6,15}$/.test(String(raw.fromPhone))) {
      out.push({
        type: "inbound",
        accountId: raw.accountId,
        providerMessageId: String(raw.providerMessageId),
        fromPhone: raw.fromPhone,
        text: typeof raw.text === "string" ? raw.text.slice(0, 4096) : null,
        mediaType: raw.mediaType && INBOUND_MEDIA.has(raw.mediaType) ? (raw.mediaType as "image") : null,
        replyToProviderMessageId: raw.replyToProviderMessageId ? String(raw.replyToProviderMessageId) : null,
        at: new Date(raw.at),
      });
    } else if (raw.type === "account" && raw.status && ACCOUNT_STATUSES.has(raw.status)) {
      out.push({ type: "account", accountId: raw.accountId, status: raw.status as "connected", detail: raw.detail ?? null });
    } else if (raw.type === "qr" && typeof raw.qr === "string" && raw.qr.length < 4096) {
      out.push({ type: "qr", accountId: raw.accountId, qr: raw.qr, expiresAt: new Date(raw.expiresAt) });
    }
  }
  return out;
}

export class PluginProvider implements Provider {
  readonly kind: string;
  supportsTemplates = false;
  /** Ate ler o manifesto, assume o mais restritivo. */
  requiresRiskAcceptance = true;
  manifest: PluginManifest | null = null;
  private readonly http: typeof fetch;

  constructor(private readonly reg: PluginRegistration, private readonly ctx: ProviderContext) {
    this.kind = `plugin:${reg.name}`;
    this.http = ctx.fetch ?? fetch;
  }

  private async call(method: string, path: string, body?: unknown): Promise<unknown> {
    const raw = body === undefined ? "" : JSON.stringify(body);
    const ts = Math.floor(Date.now() / 1000);
    let res: Response;
    try {
      res = await this.http(`${this.reg.baseUrl}${path}`, {
        method,
        headers: { "content-type": "application/json", "x-timestamp": String(ts), "x-signature": signPayload(this.reg.secret, ts, raw) },
        body: body === undefined ? undefined : raw,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      throw new ProviderError(`plugin ${this.reg.name} fora do ar: ${(e as Error).message}`, "plugin_unreachable", true, "account");
    }
    const text = await res.text();
    const json = text ? (JSON.parse(text) as { error?: { code?: string; message?: string; retryable?: boolean; accountEffect?: "restricted" | "banned" | "disconnected" } }) : {};
    if (!res.ok) {
      const e = json.error ?? {};
      throw new ProviderError(e.message ?? `plugin HTTP ${res.status}`, e.code ?? `plugin_${res.status}`, e.retryable ?? res.status >= 500, e.accountEffect ? "account" : "request", e.accountEffect ?? null);
    }
    return json;
  }

  async loadManifest(): Promise<PluginManifest> {
    const m = (await this.call("GET", "/v1/manifest")) as PluginManifest;
    if (m.protocol !== 1) throw new Error(`plugin ${this.reg.name}: protocolo ${m.protocol} nao suportado`);
    this.manifest = m;
    // O plugin pode exigir MAIS (aceite de risco), nunca menos do que o gateway exige para plugins sem manifesto.
    this.requiresRiskAcceptance = m.requiresRiskAcceptance !== false;
    this.supportsTemplates = Boolean(m.supportsTemplates);
    this.ctx.log(`plugin ${m.name} ${m.version} carregado (licenca ${m.license}, aceite de risco: ${this.requiresRiskAcceptance ? "obrigatorio" : "nao"})`);
    return m;
  }

  /** Verifica a assinatura de eventos recebidos do plugin. */
  verifyIncoming(rawBody: string, ts: string | undefined, sig: string | undefined): boolean {
    return verifySignature(this.reg.secret, ts, sig, rawBody).ok;
  }

  private publicAccount(a: AccountConfig) {
    return { id: a.id, tenantId: a.tenantId, brandId: a.brandId, label: a.label, phoneNumber: a.phoneNumber };
  }

  async connect(account: AccountConfig): Promise<void> {
    if (this.requiresRiskAcceptance && !account.riskAcceptance) {
      this.ctx.emit({ type: "account", accountId: account.id, status: "disabled", detail: "risk_acceptance_required" });
      return;
    }
    await this.call("POST", `/v1/accounts/${encodeURIComponent(account.id)}/connect`, { account: this.publicAccount(account), riskAcceptance: account.riskAcceptance ?? null });
  }

  async disconnect(accountId: string): Promise<void> {
    await this.call("POST", `/v1/accounts/${encodeURIComponent(accountId)}/disconnect`, {});
  }

  async logout(accountId: string): Promise<void> {
    await this.call("POST", `/v1/accounts/${encodeURIComponent(accountId)}/logout`, {});
  }

  async send(input: ProviderSendInput): Promise<ProviderSendResult> {
    const { message } = input;
    let payload: Record<string, unknown>;
    if (message.kind === "text") payload = { text: message.text };
    else if (message.kind === "media") payload = { media: { type: message.mediaType, link: message.link, caption: message.caption, filename: message.filename } };
    else {
      if (!input.fallbackText) throw new ProviderError("plugin sem templates da Meta: envie fallbackText", "template_required", false, "request");
      payload = { text: input.fallbackText };
    }
    const r = (await this.call("POST", `/v1/accounts/${encodeURIComponent(input.account.id)}/messages`, { requestId: input.requestId, to: input.to, ...payload })) as { providerMessageId?: string };
    if (!r.providerMessageId) throw new ProviderError("plugin nao devolveu providerMessageId", "plugin_bad_response", true, "request");
    return { providerMessageId: r.providerMessageId };
  }

  async close(): Promise<void> {}
}
