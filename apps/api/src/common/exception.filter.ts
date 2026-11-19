import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { Response } from "express";

/** Converte qualquer erro para { error: { code, message, details? } } sem vazar detalhes internos. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly log = new Logger("Http");

  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== "http") return;
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse() as any;
      if (body && typeof body === "object" && body.error && typeof body.error === "object") {
        res.status(status).json(body);
        return;
      }
      const code =
        status === HttpStatus.TOO_MANY_REQUESTS ? "rate_limited"
        : status === HttpStatus.NOT_FOUND ? "not_found"
        : status === HttpStatus.PAYLOAD_TOO_LARGE ? "payload_too_large"
        : status === HttpStatus.BAD_REQUEST ? "bad_request"
        : status === HttpStatus.FORBIDDEN ? "forbidden"
        : status === HttpStatus.UNAUTHORIZED ? "unauthorized"
        : "http_error";
      const message = typeof body === "string" ? body : Array.isArray(body?.message) ? body.message.join("; ") : body?.message ?? exception.message;
      res.status(status).json({ error: { code, message } });
      return;
    }
    const err = exception as Error & { type?: string; status?: number };
    if (err?.type === "entity.too.large" || err?.status === 413) {
      res.status(413).json({ error: { code: "payload_too_large", message: "corpo grande demais" } });
      return;
    }
    if (err?.type === "entity.parse.failed") {
      res.status(400).json({ error: { code: "invalid_json", message: "corpo nao e JSON valido" } });
      return;
    }
    // Sem parametros de consulta no log (podem conter dados pessoais) — A1 / B-8.
    const msg = String(err?.message ?? exception).split(/\nparams:|params:/)[0]!.slice(0, 500);
    const frames = String(err?.stack ?? "").split("\n").filter((l) => l.trim().startsWith("at ")).slice(0, 8).join("\n");
    this.log.error(`${err?.name ?? "Error"}: ${msg}${frames ? "\n" + frames : ""}`);
    res.status(500).json({ error: { code: "internal", message: "erro interno" } });
  }
}
