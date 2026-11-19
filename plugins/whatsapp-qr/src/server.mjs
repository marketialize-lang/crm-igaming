// Servidor do plugin (protocolo v1 com o gateway — ver docs/CONTRATO-WHATSAPP.md, secao "Plugins").
//   GET  /v1/manifest
//   POST /v1/accounts/:id/connect     { account, riskAcceptance }   -> recusa sem aceite de risco
//   POST /v1/accounts/:id/disconnect
//   POST /v1/accounts/:id/logout      -> desconecta e APAGA a sessao criptografada
//   POST /v1/accounts/:id/messages    { requestId, to, text? | media? } -> { providerMessageId }
// Eventos para o gateway: POST {GATEWAY_URL}/plugins/qr/events  { events: [...] }  (assinado)
//
// O que este plugin NAO faz, de proposito (A1): rodizio de numeros, troca automatica de numero caido, "aquecimento",
// variacao de texto para driblar filtro, atrasos aleatorios, envio para grupos/listas. Cada conta envia em fila simples,
// na ordem, com teto diario fixo.
import { createServer } from "node:http";
import { sign, verify } from "./signature.mjs";

export const MANIFEST = {
  name: "qr",
  version: "0.1.0",
  protocol: 1,
  license: "GPL-3.0-or-later",
  requiresRiskAcceptance: true,
  supportsTemplates: false,
  description: "Conexao por QR Code (WhatsApp Web, nao oficial). Viola os termos do WhatsApp; o numero pode ser banido. Uso por conta e risco do operador.",
};

const MAX_BODY = 256 * 1024;
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("corpo grande demais"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function reply(res, status, body) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

const err = (code, message, extra = {}) => ({ error: { code, message, ...extra } });

/**
 * @param {{ secret: string, gatewayUrl: string, connector: { start(account, emit): Promise<{ send(to, payload): Promise<string>, stop(): Promise<void>, logout(): Promise<void> }> },
 *           maxPerDay?: number, fetchImpl?: typeof fetch, log?: (m: string, x?: object) => void }} o
 */
export function createPluginServer(o) {
  const log = o.log ?? (() => {});
  const http = o.fetchImpl ?? fetch;
  const maxPerDay = Math.min(Math.max(1, o.maxPerDay ?? 250), 1000);
  /** @type {Map<string, { session: any, chain: Promise<unknown>, day: string, sent: number }>} */
  const accounts = new Map();

  async function emit(events) {
    const body = JSON.stringify({ events });
    const ts = Math.floor(Date.now() / 1000);
    try {
      const r = await http(`${o.gatewayUrl.replace(/\/+$/, "")}/plugins/qr/events`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-timestamp": String(ts), "x-signature": sign(o.secret, ts, body) },
        body,
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) log("gateway recusou eventos do plugin", { status: r.status });
    } catch (e) {
      log("gateway fora do ar ao enviar eventos", { error: String(e?.message ?? e).slice(0, 200) });
    }
  }
  const emitOne = (e) => emit([{ ...e, at: e.at ?? new Date().toISOString() }]);

  const today = () => new Date().toISOString().slice(0, 10);

  async function handle(method, path, body) {
    if (method === "GET" && path === "/v1/manifest") return [200, MANIFEST];
    const m = /^\/v1\/accounts\/([^/]+)\/(connect|disconnect|logout|messages)$/.exec(path);
    if (!m || method !== "POST") return [404, err("not_found", "rota desconhecida")];
    const id = decodeURIComponent(m[1]);
    if (!ID_RE.test(id)) return [400, err("bad_account", "id de conta invalido")];
    const action = m[2];
    const data = body ? JSON.parse(body) : {};

    if (action === "connect") {
      const ra = data.riskAcceptance;
      if (!ra || !ra.acceptedByUserId || !ra.acceptedAt || !ra.termsVersion) {
        await emitOne({ type: "account", accountId: id, status: "disabled", detail: "risk_acceptance_required" });
        return [403, err("risk_acceptance_required", "aceite de risco nao registrado para esta conta")];
      }
      if (accounts.has(id)) return [200, { ok: true, already: true }];
      const session = await o.connector.start({ id }, (e) => emitOne({ ...e, accountId: id }));
      accounts.set(id, { session, chain: Promise.resolve(), day: today(), sent: 0 });
      return [200, { ok: true }];
    }

    const acc = accounts.get(id);
    if (action === "disconnect") {
      if (acc) await acc.session.stop().catch(() => {});
      accounts.delete(id);
      await emitOne({ type: "account", accountId: id, status: "disconnected", detail: "desconectado pelo painel" });
      return [200, { ok: true }];
    }
    if (action === "logout") {
      if (acc) await acc.session.logout().catch(() => {});
      accounts.delete(id);
      await emitOne({ type: "account", accountId: id, status: "disconnected", detail: "sessao apagada" });
      return [200, { ok: true }];
    }

    // messages
    if (!acc) return [409, err("not_connected", "conta nao conectada neste plugin", { retryable: true })];
    const to = String(data.to ?? "");
    if (!/^\+\d{6,15}$/.test(to)) return [400, err("bad_recipient", "destinatario invalido")];
    const text = typeof data.text === "string" ? data.text.slice(0, 4096) : null;
    const media = data.media && typeof data.media === "object" ? data.media : null;
    if (!text && !media) return [400, err("bad_message", "mensagem vazia")];
    if (media && (!["image", "video", "audio", "document"].includes(media.type) || !/^https:\/\//.test(String(media.link ?? "")))) {
      return [400, err("bad_media", "midia invalida (so https)")];
    }
    if (acc.day !== today()) {
      acc.day = today();
      acc.sent = 0;
    }
    if (acc.sent >= maxPerDay) return [429, err("plugin_daily_cap", `teto diario do plugin atingido (${maxPerDay})`, { retryable: false })];
    acc.sent++;
    // Fila simples por conta: uma mensagem por vez, na ordem, sem atrasos aleatorios.
    const job = acc.chain.then(() => acc.session.send(to, { text, media }));
    acc.chain = job.catch(() => {});
    try {
      const providerMessageId = await job;
      return [200, { providerMessageId }];
    } catch (e) {
      acc.sent--;
      return [502, err("send_failed", String(e?.message ?? e).slice(0, 200), { retryable: true })];
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://plugin.local");
    try {
      const body = req.method === "POST" ? await readBody(req) : "";
      if (!verify(o.secret, req.headers["x-timestamp"], req.headers["x-signature"], body)) return reply(res, 401, err("unauthorized", "assinatura invalida"));
      const [status, payload] = await handle(req.method, url.pathname, body);
      return reply(res, status, payload);
    } catch (e) {
      log("erro no plugin", { path: url.pathname, error: String(e?.message ?? e).slice(0, 200) });
      return reply(res, e?.status ?? 500, err("internal", "erro interno", { retryable: true }));
    }
  });
  server.closeAll = async () => {
    for (const a of accounts.values()) await a.session.stop().catch(() => {});
    accounts.clear();
    await new Promise((r) => server.close(r));
  };
  return server;
}
