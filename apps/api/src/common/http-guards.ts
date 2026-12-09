import express, { type NextFunction, type Request, type Response } from "express";
import { config } from "../config.js";

export const CSRF_HEADER = "x-crm-request";
const INGEST_PATH = "/api/v1/events";
const SPREADSHEET_UPLOAD_PATH = /^\/api\/v1\/brands\/[0-9a-f-]{36}\/spreadsheets\/(?:suggest|import)$/i;
const AI_SCREEN_PATH = /^\/api\/v1\/ai\/analyses\/[0-9a-f-]{36}\/setup\/screen$/i;
/** API publica do site da casa (navegador do jogador): autenticada por chave + token HMAC, sem cookie, entao fora do CSRF e com CORS aberto. */
export const SITE_API_PREFIX = "/api/v1/public/";
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Origens aceitas (painel, central do proprietario + WS_ALLOWED_ORIGINS). */
export function allowedOrigins(): string[] {
  const publicUrl = new URL(config.publicBaseUrl);
  const list = [publicUrl.origin];
  const ownerHost = process.env.OWNER_CONSOLE_HOST?.trim();
  if (ownerHost) list.push(new URL(`https://${ownerHost}`).origin);
  for (const o of (process.env.WS_ALLOWED_ORIGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean)) list.push(new URL(o).origin);
  return [...new Set(list)];
}

/**
 * Corpo JSON com limite de tamanho: 2 MB na ingestao (lotes de 500 eventos), 256 KB no resto (A1 web).
 * Guarda o corpo bruto em req.rawBody (HMAC). Formulario (urlencoded) so no recibo de SMS do Twilio — A1 / W-2.
 */
export function jsonBodies() {
  const verify = (req: any, _res: unknown, buf: Buffer) => {
    req.rawBody = buf;
  };
  const big = express.json({ limit: process.env.INGEST_BODY_LIMIT ?? "2mb", verify, type: () => true });
  const spreadsheet = express.json({ limit: process.env.SPREADSHEET_BODY_LIMIT ?? "8mb", verify });
  const small = express.json({ limit: process.env.API_BODY_LIMIT ?? "256kb", verify });
  // Unica excecao de formulario: recibos de SMS do Twilio (assinados por X-Twilio-Signature, validado no servico).
  const form = express.urlencoded({ extended: false, limit: "64kb", parameterLimit: 200, verify });
  const smsReceipt = /^\/api\/v1\/public\/sms\/[0-9a-f-]{36}\/receipt$/i;
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.path === INGEST_PATH) return big(req, res, next);
    if (req.method === "POST" && (SPREADSHEET_UPLOAD_PATH.test(req.path) || AI_SCREEN_PATH.test(req.path))) return spreadsheet(req, res, next);
    if (req.method === "POST" && smsReceipt.test(req.path) && /^application\/x-www-form-urlencoded/i.test(String(req.headers["content-type"] ?? ""))) return form(req, res, next);
    return small(req, res, next);
  };
}

function err(res: Response, status: number, code: string, message: string) {
  res.status(status).json({ error: { code, message } });
}

/**
 * Protecao contra CSRF nas mutacoes do painel (A1 / W-2), exceto a ingestao (autenticada por HMAC) e /r (GET):
 *  - corpo, se houver, so application/json (415)
 *  - cabecalho proprio X-CRM-Request: 1 (formularios de outros sites nao conseguem mandar)
 *  - Origin (ou Referer) igual ao PUBLIC_BASE_URL, quando o navegador informar
 */
export function csrfGuard() {
  return (req: Request, res: Response, next: NextFunction) => {
    // /api/v1/internal/*: servico-a-servico (Bearer), nunca publicado pelo proxy e sem cookie — fora do CSRF.
    if (!MUTATING.has(req.method) || req.path.startsWith(SITE_API_PREFIX) || req.path === INGEST_PATH || !req.path.startsWith("/api/") || req.path.startsWith("/api/v1/internal/")) return next();
    const len = Number(req.headers["content-length"] ?? 0);
    const hasBody = len > 0 || !!req.headers["transfer-encoding"];
    if (hasBody && !req.is("application/json")) return err(res, 415, "unsupported_media_type", "envie o corpo como application/json");
    if (req.headers[CSRF_HEADER] !== "1") return err(res, 403, "csrf_header_missing", `cabecalho ${CSRF_HEADER}: 1 obrigatorio`);
    const origin = req.headers.origin ?? (req.headers.referer ? safeOrigin(String(req.headers.referer)) : undefined);
    if (origin && origin !== "null" && !allowedOrigins().includes(String(origin))) {
      return err(res, 403, "bad_origin", "origem nao permitida");
    }
    if (origin === "null") return err(res, 403, "bad_origin", "origem nao permitida");
    next();
  };
}

function safeOrigin(u: string): string | undefined {
  try {
    return new URL(u).origin;
  } catch {
    return undefined;
  }
}

/**
 * CORS da API publica do site (/api/v1/public/*): qualquer origem, sem credenciais (a autenticacao e o token do jogador
 * no cabecalho, nunca cookie). Responde o preflight OPTIONS.
 */
export function siteCors() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith(SITE_API_PREFIX)) return next();
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Brand-Key");
    res.setHeader("Access-Control-Max-Age", "600");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  };
}
