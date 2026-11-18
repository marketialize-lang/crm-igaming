/**
 * Relogio do CRM. O simulador gera `occurred_at` a partir do "agora" da API (GET /api/v1/clock),
 * para funcionar tambem no modo demonstracao (DEMO_MODE=1), em que o relogio da API e acelerado.
 * Se a API nao responder (ou em simulacao a seco), usa o relogio local.
 */
export interface ApiClock {
  demoMode: boolean;
  speed: number;
  /** "agora" da API no momento da leitura (ms). */
  nowMs: number;
  /** relogio local no momento da leitura (ms). */
  readAtMs: number;
  source: "api" | "local";
}

export function localClock(): ApiClock {
  const t = Date.now();
  return { demoMode: false, speed: 1, nowMs: t, readAtMs: t, source: "local" };
}

export async function fetchClock(apiBase: string, timeoutMs = 5000): Promise<ApiClock> {
  const readAtMs = Date.now();
  const res = await fetch(apiBase.replace(/\/+$/, "") + "/api/v1/clock", { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`GET /api/v1/clock -> HTTP ${res.status}`);
  const j = (await res.json()) as { demoMode?: boolean; speed?: number; now?: string };
  const now = Date.parse(String(j.now));
  if (!Number.isFinite(now)) throw new Error("resposta de /api/v1/clock sem 'now'");
  const after = Date.now();
  // compensa metade do tempo de ida e volta
  return { demoMode: Boolean(j.demoMode), speed: Number(j.speed) > 0 ? Number(j.speed) : 1, nowMs: now + ((after - readAtMs) / 2) * (Number(j.speed) || 1), readAtMs: after, source: "api" };
}

/** "Agora" da API estimado localmente a partir da ultima leitura. */
export function clockNow(c: ApiClock): number {
  return c.nowMs + (Date.now() - c.readAtMs) * c.speed;
}
