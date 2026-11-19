/**
 * Servidor HTTP do gateway (node:http, sem framework).
 *
 *   GET  /health                         saude do processo (publico, sem dados)
 *   GET  /webhooks/meta                  verificacao do webhook (hub.challenge) — token comparado em tempo constante
 *   POST /webhooks/meta                  eventos da Cloud API — assinatura X-Hub-Signature-256 conferida no CORPO BRUTO,
 *                                        antes de qualquer parse; sem segredo configurado => recusa tudo (falha fechado)
 *   POST /plugins/:nome/events           eventos de plugins (HMAC com timestamp, mesmo esquema do contrato v1)
 *   GET  /internal/health                saude dos numeros (Authorization: Bearer GATEWAY_INTERNAL_TOKEN) — so rede interna
 *
 * Privacidade: nunca registra em log o celular, o texto das mensagens nem o corpo dos webhooks.
 * Os eventos verificados vao para uma fila interna e a resposta 200 sai na hora (a Meta reenvia se demorarmos).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AccountConfig } from "./contract.js";
import { safeEqual, verifyMetaSignature } from "./crypto.js";
import { parseCloudWebhook } from "./providers/cloud.js";
import { parsePluginEvents, type PluginProvider } from "./providers/plugin.js";
import type { ProviderEvent } from "./providers/types.js";

export const MAX_BODY_BYTES = 1024 * 1024;

export interface HttpDeps {
  /** Segredo global do app da Meta (META_APP_SECRET). */
  metaAppSecret?: string;
  /** Token de verificacao do webhook (META_VERIFY_TOKEN). */
  metaVerifyToken?: string;
  /** Token para /internal/* (GATEWAY_INTERNAL_TOKEN). */
  internalToken?: string;
  listAccounts: () => Promise<AccountConfig[]>;
  decrypt: (enc: string) => string;
  plugins: Map<string, PluginProvider>;
  /** Recebe os eventos ja verificados (producao: fila interna; testes: direto no gateway). */
  onProviderEvents: (events: ProviderEvent[]) => Promise<void>;
  healthAll: () => Promise<unknown>;
  ready?: () => Promise<boolean>;
  log: (msg: string, extra?: Record<string, unknown>) => void;
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function readBody(req: IncomingMessage, limit = MAX_BODY_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > limit) {
      reject(new HttpError(413, "corpo grande demais"));
      req.resume();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, "corpo grande demais"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown, contentType = "application/json") {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": contentType, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(payload);
}

/** Segredos candidatos para conferir a assinatura da Meta: o global + os segredos por conta (Cloud). */
async function metaSecrets(d: HttpDeps): Promise<string[]> {
  const out = new Set<string>();
  if (d.metaAppSecret) out.add(d.metaAppSecret);
  for (const a of await d.listAccounts()) {
    if (a.provider === "cloud" && a.cloud?.appSecretEnc) {
      try {
        out.add(d.decrypt(a.cloud.appSecretEnc));
      } catch {
        /* segredo ilegivel: ignora */
      }
    }
  }
  return [...out];
}

export function createHttpHandler(d: HttpDeps) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://gateway.local");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (req.method === "GET" && path === "/health") {
        const ok = d.ready ? await d.ready() : true;
        return send(res, ok ? 200 : 503, { ok });
      }

      if (path === "/webhooks/meta") {
        if (req.method === "GET") {
          const mode = url.searchParams.get("hub.mode");
          const token = url.searchParams.get("hub.verify_token") ?? "";
          const challenge = url.searchParams.get("hub.challenge") ?? "";
          if (mode === "subscribe" && d.metaVerifyToken && safeEqual(token, d.metaVerifyToken) && /^[A-Za-z0-9_-]{1,128}$/.test(challenge)) {
            return send(res, 200, challenge, "text/plain");
          }
          return send(res, 403, { error: "verificacao recusada" });
        }
        if (req.method === "POST") {
          const raw = await readBody(req);
          const header = req.headers["x-hub-signature-256"] as string | undefined;
          const secrets = await metaSecrets(d);
          if (!secrets.length) {
            d.log("webhook da Meta recusado: nenhum segredo configurado (META_APP_SECRET)");
            return send(res, 503, { error: "webhook nao configurado" });
          }
          if (!secrets.some((s) => verifyMetaSignature(s, raw, header))) return send(res, 401, { error: "assinatura invalida" });
          let body: unknown;
          try {
            body = JSON.parse(raw.toString("utf8"));
          } catch {
            return send(res, 400, { error: "json invalido" });
          }
          const accounts = await d.listAccounts();
          const byPhoneId = new Map(accounts.filter((a) => a.cloud).map((a) => [a.cloud!.phoneNumberId, a.id]));
          const byDisplay = new Map(accounts.filter((a) => a.provider === "cloud").map((a) => [a.phoneNumber, a.id]));
          const events = parseCloudWebhook(
            body,
            (pid) => byPhoneId.get(pid) ?? null,
            (waba) => accounts.filter((a) => a.cloud?.wabaId === waba).map((a) => a.id),
            (display) => byDisplay.get(display) ?? null,
          );
          await d.onProviderEvents(events);
          return send(res, 200, { ok: true });
        }
        return send(res, 405, { error: "metodo nao permitido" });
      }

      const pm = /^\/plugins\/([a-z0-9-]{1,40})\/events$/.exec(path);
      if (pm && req.method === "POST") {
        const plugin = d.plugins.get(pm[1]!);
        if (!plugin) return send(res, 404, { error: "plugin desconhecido" });
        const raw = (await readBody(req)).toString("utf8");
        if (!plugin.verifyIncoming(raw, req.headers["x-timestamp"] as string | undefined, req.headers["x-signature"] as string | undefined)) {
          return send(res, 401, { error: "assinatura invalida" });
        }
        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          return send(res, 400, { error: "json invalido" });
        }
        const own = new Set((await d.listAccounts()).filter((a) => a.provider === plugin.kind).map((a) => a.id));
        const events = parsePluginEvents(body, (id) => own.has(id));
        await d.onProviderEvents(events);
        return send(res, 200, { ok: true, accepted: events.length });
      }

      if (req.method === "GET" && path === "/internal/health") {
        const auth = String(req.headers.authorization ?? "");
        if (!d.internalToken || !safeEqual(auth, `Bearer ${d.internalToken}`)) return send(res, 401, { error: "nao autorizado" });
        return send(res, 200, { accounts: await d.healthAll() });
      }

      return send(res, 404, { error: "nao encontrado" });
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message });
      d.log("erro no servidor HTTP do gateway", { path, error: (e as Error).message.slice(0, 200) });
      return send(res, 500, { error: "erro interno" });
    }
  };
}

export function startHttp(d: HttpDeps, port: number, host = "0.0.0.0"): Promise<Server> {
  const server = createServer(createHttpHandler(d));
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}
