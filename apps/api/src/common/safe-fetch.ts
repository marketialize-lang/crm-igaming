/**
 * Cliente HTTP(S) de saida a prova de SSRF por rebinding de DNS (V15-1).
 * O nome e resolvido UMA vez, todos os enderecos sao validados com o net-guard e a conexao e feita NO IP validado
 * (`lookup` fixo): o SNI/verificacao do certificado e o cabecalho Host continuam sendo os do nome original.
 * Redirects nunca sao seguidos (um 3xx nao leva a um destino nao validado).
 */
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import type { LookupFunction } from "node:net";
import { isBlockedIp, resolveAll } from "./net-guard.js";

export interface SafeRequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  timeoutMs?: number;
  /** Teto do corpo lido (o excedente e descartado). */
  maxBytes?: number;
  /** Permite destinos internos e http (so testes/provedores locais configurados pelo operador). */
  allowPrivate?: boolean;
  /** Permite http (sem liberar rede interna). */
  allowHttp?: boolean;
  /** Portas permitidas quando `allowPrivate` e falso. */
  ports?: number[];
  /** "error" (padrao): 3xx vira erro; "manual": devolve o 3xx sem seguir. */
  redirect?: "error" | "manual";
}
export interface SafeResponse { status: number; headers: Record<string, string | string[] | undefined>; body: Buffer; text: string }

export const DEFAULT_OUTBOUND_PORTS = [443, 8443];

/** `lookup` que ignora o nome e devolve sempre o IP ja validado (suporta `all: true` do autoSelectFamily). */
export function pinnedLookup(ip: string): LookupFunction {
  const family = isIP(ip);
  return ((_host: string, opts: any, cb: any) => {
    if (typeof opts === "function") cb = opts;
    if (opts && typeof opts === "object" && opts.all) cb(null, [{ address: ip, family }]);
    else cb(null, ip, family);
  }) as LookupFunction;
}

export async function safeRequest(rawUrl: string | URL, init: SafeRequestInit = {}): Promise<SafeResponse> {
  const u = typeof rawUrl === "string" ? new URL(rawUrl) : rawUrl;
  const allowPrivate = !!init.allowPrivate;
  if (u.protocol !== "https:" && !((allowPrivate || init.allowHttp) && u.protocol === "http:")) throw new Error("a URL precisa ser https");
  if (u.username || u.password) throw new Error("URL sem usuario/senha");
  const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
  if (!allowPrivate && !init.allowHttp && !(init.ports ?? DEFAULT_OUTBOUND_PORTS).includes(port)) throw new Error("porta nao permitida");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  // uma unica resolucao; todos os enderecos precisam ser publicos
  const addrs = isIP(host) ? [host] : await resolveAll(host);
  if (!addrs.length) throw new Error("host nao resolvido");
  if (!allowPrivate && addrs.some(isBlockedIp)) throw new Error("host resolve para endereco interno");
  const ip = addrs[0]!;
  const lib = u.protocol === "https:" ? https : http;
  const max = init.maxBytes ?? 2_000_000;
  const body = init.body === undefined ? undefined : typeof init.body === "string" ? Buffer.from(init.body) : Buffer.from(init.body);
  return new Promise<SafeResponse>((resolve, reject) => {
    let done = false;
    const fin = (fn: () => void) => { if (!done) { done = true; clearTimeout(timer); fn(); } };
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    if (body && !Object.keys(headers).some((k) => k.toLowerCase() === "content-length")) headers["content-length"] = String(body.length);
    const req = lib.request({
      protocol: u.protocol, hostname: host, port, path: `${u.pathname}${u.search}`, method: init.method ?? "GET", headers,
      lookup: pinnedLookup(ip), ...(u.protocol === "https:" && !isIP(host) ? { servername: host } : {}),
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && (init.redirect ?? "error") === "error") {
        res.resume(); req.destroy();
        return fin(() => reject(new Error("redirect bloqueado")));
      }
      const chunks: Buffer[] = [];
      let n = 0;
      res.on("data", (c: Buffer) => {
        if (n >= max) return;
        const part = c.length + n > max ? c.subarray(0, max - n) : c;
        chunks.push(part); n += part.length;
        if (n >= max) res.destroy();
      });
      const end = () => fin(() => { const b = Buffer.concat(chunks); resolve({ status, headers: res.headers, body: b, text: b.toString("utf8") }); });
      res.on("end", end); res.on("close", end);
      res.on("error", (e) => (n >= max ? end() : fin(() => reject(e))));
    });
    const timer = setTimeout(() => { req.destroy(); fin(() => reject(Object.assign(new Error("tempo esgotado"), { name: "AbortError" }))); }, init.timeoutMs ?? 15_000);
    req.on("error", (e) => fin(() => reject(e)));
    if (body) req.write(body);
    req.end();
  });
}
