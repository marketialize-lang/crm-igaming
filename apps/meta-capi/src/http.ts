/**
 * HTTP do servico (node:http, sem framework). So rede interna.
 *
 *   GET /health            saude do processo (publico, sem dados): 200 {ok:true} / 503
 *   GET /internal/health   saude por casa: enviados/erros/suprimidos por motivo em 24h e 7d, taxa de sucesso, ultimo erro
 *                          (Authorization: Bearer CAPI_INTERNAL_TOKEN; ?brandId= filtra)
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { safeEqual } from "./crypto.js";

export interface HttpDeps {
  internalToken?: string;
  health: (brandId?: string) => Promise<unknown>;
  ready?: () => Promise<boolean>;
  log: (msg: string, extra?: Record<string, unknown>) => void;
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(body));
}

export function createHttpHandler(d: HttpDeps) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://capi.local");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (req.method !== "GET") return send(res, 405, { error: "metodo nao permitido" });
      if (path === "/health") {
        const ok = d.ready ? await d.ready().catch(() => false) : true;
        return send(res, ok ? 200 : 503, { ok });
      }
      if (path === "/internal/health") {
        const auth = String(req.headers.authorization ?? "");
        if (!d.internalToken || !safeEqual(auth, `Bearer ${d.internalToken}`)) return send(res, 401, { error: "nao autorizado" });
        const brandId = url.searchParams.get("brandId") ?? undefined;
        if (brandId && !/^[0-9a-f-]{36}$/i.test(brandId)) return send(res, 400, { error: "brandId invalido" });
        return send(res, 200, { pixels: await d.health(brandId) });
      }
      return send(res, 404, { error: "nao encontrado" });
    } catch (e) {
      d.log("erro no servidor HTTP do meta-capi", { path, error: (e as Error).message.slice(0, 200) });
      return send(res, 500, { error: "erro interno" });
    }
  };
}

export function startHttp(d: HttpDeps, port: number, host = "0.0.0.0"): Promise<Server> {
  const server = createServer(createHttpHandler(d));
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}
