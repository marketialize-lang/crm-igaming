/**
 * Servidor HTTP do gateway (node:http, sem framework).
 *
 *   GET  /health                         saude do processo (publico, sem dados)
 *   GET  /webhooks/meta                  verificacao do webhook (hub.challenge) — token comparado em tempo constante
 *   POST /webhooks/meta                  eventos da Cloud API — assinatura X-Hub-Signature-256 conferida no CORPO BRUTO,
 *                                        antes de qualquer parse; sem segredo configurado => recusa tudo (falha fechado).
 *                                        Cada segredo so autoriza as contas do proprio app (W-1): corpo que cita
 *                                        numero/WABA de conta de outro app => 401, nada e aplicado.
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

/**
 * Segredos que podem assinar o webhook da Meta, cada um com as contas que ele AUTORIZA (W-1):
 *  - segredo por conta (`cloud.appSecretEnc`): so as contas que usam esse mesmo segredo (o app daquele dono);
 *  - META_APP_SECRET global: so as contas Cloud SEM `appSecretEnc` (as que usam o app do operador da instalacao).
 * Uma assinatura valida com o segredo do app do dono T2 nunca autoriza eventos das contas do dono T1.
 */
export async function metaSecrets(d: Pick<HttpDeps, "metaAppSecret" | "listAccounts" | "decrypt">, accounts?: AccountConfig[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  const add = (secret: string, accountId: string | null) => {
    if (!secret) return;
    const set = out.get(secret) ?? new Set<string>();
    if (accountId) set.add(accountId);
    out.set(secret, set);
  };
  if (d.metaAppSecret) add(d.metaAppSecret, null);
  for (const a of accounts ?? (await d.listAccounts())) {
    if (a.provider !== "cloud" || !a.cloud) continue;
    if (a.cloud.appSecretEnc) {
      try {
        add(d.decrypt(a.cloud.appSecretEnc), a.id);
      } catch {
        /* segredo ilegivel: a conta nao recebe webhook ate o segredo ser regravado */
      }
    } else if (d.metaAppSecret) add(d.metaAppSecret, a.id);
  }
  return out;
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
          const accounts = await d.listAccounts();
          const secrets = await metaSecrets(d, accounts);
          if (!secrets.size) {
            d.log("webhook da Meta recusado: nenhum segredo configurado (META_APP_SECRET)");
            return send(res, 503, { error: "webhook nao configurado" });
          }
          // Contas autorizadas = uniao das contas de TODOS os segredos que validam a assinatura (o mesmo app pode servir varias contas).
          const allowed = new Set<string>();
          let valid = false;
          for (const [secret, ids] of secrets) {
            if (!verifyMetaSignature(secret, raw, header)) continue;
            valid = true;
            for (const id of ids) allowed.add(id);
          }
          if (!valid) return send(res, 401, { error: "assinatura invalida" });
          let body: unknown;
          try {
            body = JSON.parse(raw.toString("utf8"));
          } catch {
            return send(res, 400, { error: "json invalido" });
          }
          const cloud = accounts.filter((a) => a.provider === "cloud" && a.cloud);
          const byPhoneId = new Map(cloud.map((a) => [a.cloud!.phoneNumberId, a.id]));
          const byDisplay = new Map(cloud.map((a) => [a.phoneNumber, a.id]));
          const events = parseCloudWebhook(
            body,
            (pid) => byPhoneId.get(pid) ?? null,
            (waba) => cloud.filter((a) => a.cloud!.wabaId === waba).map((a) => a.id),
            (display) => byDisplay.get(display) ?? null,
          );
          // W-1: o corpo cita numero/WABA de uma conta que o app que assinou nao autoriza => corpo forjado (ou app trocado). Recusa TUDO.
          const foreign = events.filter((e) => !allowed.has(e.accountId));
          if (foreign.length) {
            d.log("webhook da Meta recusado: corpo cita conta de outro app (segredo nao autoriza)", { accounts: [...new Set(foreign.map((e) => e.accountId))].slice(0, 10) });
            return send(res, 401, { error: "assinatura nao autoriza estas contas" });
          }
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
