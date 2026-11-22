/**
 * Envio assinado para POST /api/v1/events (contrato v1): lotes de ate 500, HMAC com signPayload,
 * retry com espera exponencial apenas em 5xx, 429 e erro de rede (como o contrato manda).
 */
import { signPayload, HEADERS, MAX_BATCH_SIZE, type IngestResponse, type IngestResult } from "@crm/shared";

export interface SenderOptions {
  apiBase: string; // ex.: http://localhost:4000
  brandKey: string;
  secret: string;
  batchSize?: number;
  maxRetries?: number;
  log?: (msg: string) => void;
  /** Para testes (padrao: fetch global). */
  fetchImpl?: typeof fetch;
}

export interface SendStats {
  batches: number;
  sent: number;
  accepted: number;
  duplicate: number;
  rejected: number;
  retries: number;
  rejectedReasons: Record<string, number>;
  failedBatches: number;
}

export function emptyStats(): SendStats {
  return { batches: 0, sent: 0, accepted: 0, duplicate: 0, rejected: 0, retries: 0, rejectedReasons: {}, failedBatches: 0 };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function eventsUrl(apiBase: string): string {
  return apiBase.replace(/\/+$/, "") + "/api/v1/events";
}

/** Envia um lote. Retorna o resultado por evento (ou lanca erro depois de esgotar as tentativas). */
export async function sendBatch(events: Record<string, unknown>[], opts: SenderOptions, stats: SendStats = emptyStats()): Promise<IngestResult[]> {
  const body = JSON.stringify({ events });
  const maxRetries = opts.maxRetries ?? 5;
  let attempt = 0;
  for (;;) {
    const ts = Math.floor(Date.now() / 1000);
    let res: Response | null = null;
    let netErr: unknown = null;
    try {
      res = await (opts.fetchImpl ?? fetch)(eventsUrl(opts.apiBase), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [HEADERS.brandKey]: opts.brandKey,
          [HEADERS.timestamp]: String(ts),
          [HEADERS.signature]: signPayload(opts.secret, ts, body),
        },
        body,
      });
    } catch (e) {
      netErr = e;
    }
    const retryable = netErr !== null || (res !== null && (res.status === 429 || res.status >= 500));
    if (!retryable && res) {
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} (nao reenviavel): ${text.slice(0, 500)}`);
      const parsed = JSON.parse(text) as IngestResponse;
      stats.batches++;
      stats.sent += events.length;
      for (const r of parsed.results ?? []) {
        stats[r.status]++;
        if (r.status === "rejected") stats.rejectedReasons[r.reason ?? "?"] = (stats.rejectedReasons[r.reason ?? "?"] ?? 0) + 1;
      }
      return parsed.results ?? [];
    }
    attempt++;
    if (attempt > maxRetries) {
      stats.failedBatches++;
      throw new Error(`Lote falhou apos ${maxRetries} tentativas: ${netErr ? String(netErr) : `HTTP ${res?.status}`}`);
    }
    stats.retries++;
    const retryAfter = Number(res?.headers.get("retry-after"));
    const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(30_000, 500 * 2 ** (attempt - 1));
    opts.log?.(`  ↻ tentativa ${attempt}/${maxRetries} em ${wait}ms (${netErr ? "erro de rede" : `HTTP ${res?.status}`})`);
    await sleep(wait);
  }
}

export async function sendAll(events: Record<string, unknown>[], opts: SenderOptions, onProgress?: (done: number, total: number) => void): Promise<SendStats> {
  const size = Math.min(MAX_BATCH_SIZE, Math.max(1, opts.batchSize ?? 200));
  const stats = emptyStats();
  for (let i = 0; i < events.length; i += size) {
    await sendBatch(events.slice(i, i + size), opts, stats);
    onProgress?.(Math.min(i + size, events.length), events.length);
  }
  return stats;
}
