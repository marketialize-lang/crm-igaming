/**
 * Plugins de provedor de SMS (interface comum). O dono usa a PROPRIA conta: Twilio, Vonage/Nexmo ou um "HTTP generico".
 * Credenciais chegam aqui ja decifradas, so no momento do envio. `smsTransport` e trocavel nos testes.
 */
import { isPrivateHost, resolveSafeIp } from "../../common/net-guard.js";
import { smsLength } from "./segments.js";

export const SMS_PROVIDERS = ["twilio", "vonage", "http"] as const;
export type SmsProviderId = (typeof SMS_PROVIDERS)[number];

export interface SmsSendInput { to: string; text: string; from: string; callbackUrl: string; reference: string }
export interface SmsSendResult { accepted: boolean; id?: string; error?: string }

/** Credenciais ja decifradas. */
export interface SmsCreds {
  twilio?: { accountSid: string; authToken: string; apiBase?: string; messagingServiceSid?: string };
  vonage?: { apiKey: string; apiSecret: string; apiBase?: string };
  http?: { url: string; method: "POST" | "PUT" | "GET"; headers: Record<string, string>; bodyTemplate: string; successPath?: string; successValue?: string; idPath?: string };
}

export interface SmsProvider {
  id: SmsProviderId;
  send(c: SmsCreds, m: SmsSendInput): Promise<SmsSendResult>;
}

export interface HttpReq { url: string; method: string; headers: Record<string, string>; body?: string; timeoutMs?: number }
export interface HttpRes { status: number; text: string; json: any }

export const smsTransport = {
  async request(r: HttpReq): Promise<HttpRes> {
    const u = new URL(r.url);
    const allowPrivate = process.env.SMS_ALLOW_PRIVATE_HOSTS === "1";
    if (u.protocol !== "https:" && !(allowPrivate && u.protocol === "http:")) throw new Error("a URL do provedor precisa ser https");
    if (u.username || u.password) throw new Error("URL sem usuario/senha");
    if (!allowPrivate) {
      if (isPrivateHost(u.hostname)) throw new Error("URL aponta para rede interna");
      await resolveSafeIp(u.hostname);
    }
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), r.timeoutMs ?? 15_000);
    try {
      const res = await fetch(u, { method: r.method, headers: r.headers, body: r.method === "GET" ? undefined : r.body, signal: ctl.signal, redirect: "error" });
      const text = (await res.text()).slice(0, 200_000);
      let json: any = null;
      try { json = JSON.parse(text); } catch { /* nao JSON */ }
      return { status: res.status, text, json };
    } catch (e) {
      throw new Error((e as Error).name === "AbortError" ? "tempo esgotado" : `falha de rede: ${(e as Error).message}`.slice(0, 160));
    } finally {
      clearTimeout(t);
    }
  },
};

const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const providerMsg = (j: any, text: string) => String(j?.message ?? j?.error_message ?? j?.["error-text"] ?? text).slice(0, 160);

export const twilioProvider: SmsProvider = {
  id: "twilio",
  async send(c, m) {
    const t = c.twilio!;
    const base = (t.apiBase ?? "https://api.twilio.com").replace(/\/+$/, "");
    const body: Record<string, string> = { To: m.to, Body: m.text, StatusCallback: m.callbackUrl };
    if (t.messagingServiceSid) body.MessagingServiceSid = t.messagingServiceSid;
    else body.From = m.from;
    const r = await smsTransport.request({
      url: `${base}/2010-04-01/Accounts/${encodeURIComponent(t.accountSid)}/Messages.json`, method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${t.accountSid}:${t.authToken}`).toString("base64")}` }, body: form(body),
    });
    if (r.status >= 200 && r.status < 300 && r.json?.sid) return { accepted: true, id: String(r.json.sid) };
    return { accepted: false, error: `Twilio ${r.status}: ${providerMsg(r.json, r.text)}` };
  },
};

export const vonageProvider: SmsProvider = {
  id: "vonage",
  async send(c, m) {
    const v = c.vonage!;
    const base = (v.apiBase ?? "https://rest.nexmo.com").replace(/\/+$/, "");
    const r = await smsTransport.request({
      url: `${base}/sms/json`, method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ api_key: v.apiKey, api_secret: v.apiSecret, to: m.to.replace(/^\+/, ""), from: m.from, text: m.text, type: smsLength(m.text).encoding === "UCS-2" ? "unicode" : "text", callback: m.callbackUrl }),
    });
    const first = r.json?.messages?.[0];
    if (r.status >= 200 && r.status < 300 && first && String(first.status) === "0") return { accepted: true, id: String(first["message-id"] ?? "") };
    return { accepted: false, error: `Vonage ${r.status}: ${providerMsg(first ?? r.json, r.text)}` };
  },
};

/** Caminho "a.b.0.c" dentro de um JSON. */
export function jsonPath(obj: unknown, path: string): unknown {
  let cur: any = obj;
  for (const k of path.split(".").filter(Boolean)) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[k];
  }
  return cur;
}

/** Substitui {to} {text} {from} {reference} no corpo conforme o tipo (JSON escapa; formulario codifica; texto cru fica como esta). */
export function renderHttpBody(tpl: string, vars: Record<string, string>, contentType: string): string {
  const ct = contentType.toLowerCase();
  return tpl.replace(/\{(to|text|from|reference|callback)\}/g, (_m, k: string) => {
    const v = vars[k] ?? "";
    if (ct.includes("json")) return JSON.stringify(v).slice(1, -1);
    if (ct.includes("x-www-form-urlencoded")) return encodeURIComponent(v);
    return v;
  });
}

export const httpProvider: SmsProvider = {
  id: "http",
  async send(c, m) {
    const h = c.http!;
    const headers = Object.fromEntries(Object.entries(h.headers).map(([k, v]) => [k, v]));
    const ctKey = Object.keys(headers).find((k) => k.toLowerCase() === "content-type");
    const ct = ctKey ? headers[ctKey]! : "application/json";
    if (!ctKey && h.method !== "GET") headers["content-type"] = ct;
    const vars = { to: m.to, text: m.text, from: m.from, reference: m.reference, callback: m.callbackUrl };
    const url = h.method === "GET" ? h.url.replace(/\{(to|text|from|reference|callback)\}/g, (_x, k: string) => encodeURIComponent((vars as any)[k] ?? "")) : h.url;
    const r = await smsTransport.request({ url, method: h.method, headers, body: h.method === "GET" ? undefined : renderHttpBody(h.bodyTemplate, vars, ct) });
    if (r.status < 200 || r.status >= 300) return { accepted: false, error: `HTTP ${r.status}: ${providerMsg(r.json, r.text)}` };
    if (h.successPath) {
      const v = jsonPath(r.json, h.successPath);
      const ok = h.successValue !== undefined && h.successValue !== "" ? String(v) === h.successValue : v !== undefined && v !== null && v !== false && v !== "";
      if (!ok) return { accepted: false, error: `resposta sem sucesso em "${h.successPath}": ${r.text.slice(0, 120)}` };
    }
    const id = h.idPath ? jsonPath(r.json, h.idPath) : undefined;
    return { accepted: true, id: id !== undefined && id !== null ? String(id) : undefined };
  },
};

export const SMS_PROVIDER_REGISTRY: Record<SmsProviderId, SmsProvider> = { twilio: twilioProvider, vonage: vonageProvider, http: httpProvider };
