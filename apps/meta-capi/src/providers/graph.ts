/**
 * Conversions API de verdade: POST https://graph.facebook.com/{versao}/{pixel_id}/events
 * Corpo JSON { data: [...ate 1000], test_event_code?, access_token } — o token vai no CORPO (nunca na URL/log).
 * Host fixo (sem SSRF): pixel_id so digitos e versao "vNN.N", validados no contrato e aqui de novo.
 *
 * Apostas: anuncios de jogo exigem autorizacao por escrito da Meta e licenca no pais. Responsabilidade do operador.
 */
import { CapiError, type CapiBatchInput, type CapiBatchResult, type CapiProvider } from "./types.js";

export const GRAPH_BASE = "https://graph.facebook.com";
const TIMEOUT_MS = 15_000;

type GraphError = { message?: string; type?: string; code?: number; error_subcode?: number; is_transient?: boolean; error_user_msg?: string; fbtrace_id?: string };

/** Classifica um erro da Graph API (codigos documentados pela Meta). */
export function classifyGraphError(httpStatus: number, err: GraphError | undefined, retryAfterHeader?: string | null): CapiError {
  const code = err?.code;
  const msg = (err?.error_user_msg || err?.message || `HTTP ${httpStatus}`).slice(0, 300);
  const c = String(code ?? httpStatus);
  const retryAfterMs = retryAfterHeader && Number(retryAfterHeader) > 0 ? Number(retryAfterHeader) * 1000 : undefined;
  const trace = err?.fbtrace_id;
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80004 || httpStatus === 429) return new CapiError(msg, c, "rate", retryAfterMs ?? 5 * 60_000, trace);
  if (code === 190 || code === 102 || code === 10 || (code !== undefined && code >= 200 && code < 300)) return new CapiError(msg, c, "config", 15 * 60_000, trace);
  if (err?.is_transient || code === 1 || code === 2 || httpStatus >= 500) return new CapiError(msg, c, "transient", retryAfterMs, trace);
  if (httpStatus >= 400) return new CapiError(msg, c, "data", undefined, trace);
  return new CapiError(msg, c, "transient", retryAfterMs, trace);
}

export function graphUrl(apiVersion: string, pixelId: string): string {
  if (!/^v\d{1,2}\.\d$/.test(apiVersion)) throw new CapiError(`versao da Graph API invalida: ${apiVersion}`, "config_versao", "data");
  if (!/^\d{5,20}$/.test(pixelId)) throw new CapiError("pixel_id invalido", "config_pixel", "data");
  return `${GRAPH_BASE}/${apiVersion}/${pixelId}/events`;
}

export class GraphProvider implements CapiProvider {
  readonly kind = "graph" as const;
  constructor(private readonly fetchFn: typeof fetch = fetch) {}

  async sendBatch(input: CapiBatchInput): Promise<CapiBatchResult> {
    let url: string;
    try {
      url = graphUrl(input.apiVersion, input.pixel.pixelId);
    } catch (e) {
      return { ok: false, error: e as CapiError };
    }
    const body: Record<string, unknown> = { data: input.events, access_token: input.accessToken };
    if (input.testEventCode) body.test_event_code = input.testEventCode;
    let res: Response;
    try {
      res = await this.fetchFn(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
    } catch (e) {
      return { ok: false, error: new CapiError(`falha de rede: ${(e as Error).message}`.slice(0, 200), "network", "transient") };
    }
    let json: Record<string, unknown> = {};
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      /* corpo nao-JSON */
    }
    if (!res.ok || json.error) return { ok: false, error: classifyGraphError(res.status, json.error as GraphError | undefined, res.headers.get("retry-after")) };
    const messages = Array.isArray(json.messages) ? (json.messages as unknown[]).map((m) => String(m).slice(0, 200)) : [];
    return { ok: true, eventsReceived: Number(json.events_received ?? 0), fbtraceId: typeof json.fbtrace_id === "string" ? json.fbtrace_id : undefined, messages };
  }
}
