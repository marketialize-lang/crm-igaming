/**
 * Regras obrigatorias (A1). Funcoes puras: faceis de testar e de auditar.
 *
 * Por categoria:
 *  - marketing / utility: exige opt-in; bloqueia opt-out, autoexcluido, trava de risco, menor; respeita casa pausada,
 *    horario de silencio e limite diario por pessoa.
 *  - service (atendente respondendo): so dentro da janela de 24h aberta por uma mensagem DO jogador.
 *    Nao conta no limite diario nem respeita silencio (o jogador acabou de escrever). Opt-out bloqueia tambem,
 *    a menos que o jogador tenha escrito DEPOIS do opt-out (ele mesmo retomou a conversa).
 */
import type { BlockReason, BrandPolicy, SendRequest } from "./contract.js";
import { inQuietHours, nextLocalHour } from "./time.js";

export const SERVICE_WINDOW_MS = 24 * 3600 * 1000;

export interface PolicyContext {
  now: Date;
  policy: BrandPolicy;
  brandPaused: boolean;
  /** Quando a pessoa pediu para sair (null = nunca, ou ja voltou). */
  optedOutAt: Date | null;
}

export type PolicyDecision =
  | { action: "send" }
  | { action: "block"; reason: BlockReason }
  | { action: "defer"; reason: BlockReason; until: Date };

export function evaluate(req: SendRequest, ctx: PolicyContext): PolicyDecision {
  const r = req.recipient;
  if (req.expiresAt && Date.parse(req.expiresAt) <= ctx.now.getTime()) return { action: "block", reason: "expired" };
  if (req.notBefore && Date.parse(req.notBefore) > ctx.now.getTime()) return { action: "defer", reason: "quiet_hours", until: new Date(req.notBefore) };

  if (req.category === "service") {
    const lastIn = r.lastInboundAt ? Date.parse(r.lastInboundAt) : NaN;
    if (!Number.isFinite(lastIn) || ctx.now.getTime() - lastIn > SERVICE_WINDOW_MS) return { action: "block", reason: "outside_service_window" };
    if (ctx.optedOutAt && lastIn <= ctx.optedOutAt.getTime()) return { action: "block", reason: "opted_out" };
    return { action: "send" };
  }

  // marketing / utility — a ordem importa so para o motivo informado (o mais "forte" primeiro)
  if (r.isMinor) return { action: "block", reason: "minor" };
  if (r.selfExcluded) return { action: "block", reason: "self_excluded" };
  if (r.riskLocked) return { action: "block", reason: "risk_locked" };
  if (ctx.optedOutAt) return { action: "block", reason: "opted_out" };
  if (!r.optInWhatsapp) return { action: "block", reason: "no_opt_in" };
  if (ctx.brandPaused) return { action: "block", reason: "brand_paused" };
  const p = ctx.policy;
  if (inQuietHours(ctx.now, r.timezone, p.quietStartHour, p.quietEndHour)) {
    if (p.quietHoursAction === "drop") return { action: "block", reason: "quiet_hours" };
    return { action: "defer", reason: "quiet_hours", until: nextLocalHour(ctx.now, r.timezone, p.quietEndHour) };
  }
  return { action: "send" };
}

/** Normaliza texto para comparar com as palavras-chave (maiusculas, sem acento, sem pontuacao). */
export function normalizeKeyword(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A mensagem e um pedido de saida? So se a mensagem INTEIRA (ou ela sem saudacao curta) for a palavra-chave —
 * evita falso positivo em "nao quero parar de jogar".
 */
export function matchKeyword(text: string | null | undefined, keywords: readonly string[]): string | null {
  if (!text) return null;
  const n = normalizeKeyword(text);
  if (!n || n.length > 40) return null;
  const set = new Set(keywords.map(normalizeKeyword));
  if (set.has(n)) return n;
  // "Por favor SAIR", "SAIR obrigado", "STOP pls": aceita palavra-chave + no maximo 2 palavras curtas
  const words = n.split(" ");
  if (words.length <= 3) for (const w of words) if (set.has(w)) return w;
  // Chines/tailandes nao usam espaco: procura a palavra-chave contida numa mensagem curta
  if (n.length <= 8) for (const k of set) if (/[^\x00-\x7F]/.test(k) && n.includes(k)) return k;
  return null;
}
