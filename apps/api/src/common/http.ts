import { HttpException, HttpStatus } from "@nestjs/common";
import type { ZodTypeAny, output } from "zod";

/** Erro no formato ApiError: { error: { code, message, details? } } */
export class ApiException extends HttpException {
  constructor(status: number, code: string, message: string, details?: unknown) {
    super({ error: { code, message, ...(details === undefined ? {} : { details }) } }, status);
  }
}

export const notFound = (what = "recurso") => new ApiException(HttpStatus.NOT_FOUND, "not_found", `${what} nao encontrado`);
export const forbidden = (msg = "sem permissao") => new ApiException(HttpStatus.FORBIDDEN, "forbidden", msg);
export const badRequest = (msg: string, details?: unknown) => new ApiException(HttpStatus.BAD_REQUEST, "bad_request", msg, details);

export function parseBody<S extends ZodTypeAny>(schema: S, body: unknown): output<S> {
  const r = schema.safeParse(body);
  if (!r.success) throw badRequest("dados invalidos", r.error.flatten());
  return r.data;
}

export function encodeCursor(offset: number): string {
  return Buffer.from(String(offset)).toString("base64url");
}
export function decodeCursor(c: string | undefined): number {
  if (!c) return 0;
  const n = Number(Buffer.from(c, "base64url").toString());
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

export function toArray(v: unknown): string[] | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (Array.isArray(v)) return v.flatMap((x) => String(x).split(",")).filter(Boolean);
  return String(v).split(",").filter(Boolean);
}

export function iso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  return (d instanceof Date ? d : new Date(d)).toISOString();
}
