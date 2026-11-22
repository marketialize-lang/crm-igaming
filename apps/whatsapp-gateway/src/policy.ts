/**
 * Regras obrigatorias (A1). Funcoes puras: faceis de testar e de auditar.
 *
 * Valem para TODAS as categorias (inclusive "service", G-2): menor, autoexclusao e trava de risco bloqueiam sempre.
 *
 * marketing / utility: exige opt-in; bloqueia opt-out (da API OU do cache do gateway, G-3); idade nao confirmada quando
 *   a casa exige (G-5); casa pausada; horario de silencio (nao desligavel, G-1) e limite diario por pessoa.
 * service (atendente respondendo): so dentro da janela de 24h aberta por uma mensagem DO jogador PARA AQUELE NUMERO,
 *   registrada pelo PROPRIO gateway (G-2, W-3).
 *   - Resposta PURA (sem campaignId, sem journeyRunId, sem template): nao conta no limite diario nem respeita silencio
 *     (o jogador acabou de escrever). Opt-out bloqueia, a menos que o jogador tenha escrito DEPOIS do opt-out.
 *   - `service` COM campanha (campaignId, journeyRunId ou template — W-2): alem da janela, segue as regras de marketing que
 *     protegem a pessoa: opt-out (qualquer um), casa pausada, horario de silencio e limite diario por pessoa.
 *   Menor, autoexclusao e trava de risco nunca tem isencao.
 */
import type { BlockReason, BrandPolicy, SendRequest } from "./contract.js";
import { inQuietHours, nextLocalHour } from "./time.js";

export const SERVICE_WINDOW_MS = 24 * 3600 * 1000;

export interface PolicyContext {
  now: Date;
  policy: BrandPolicy;
  brandPaused: boolean;
  /** Opt-out no cache do gateway (null = nao ha). Combinado com recipient.optedOutAt (API). */
  cachedOptOutAt: Date | null;
  /** Ultima mensagem DO jogador registrada pelo gateway (null = nunca / expirou). */
  lastInboundAt: Date | null;
}

export type PolicyDecision =
  | { action: "send" }
  | { action: "block"; reason: BlockReason }
  | { action: "defer"; reason: BlockReason; until: Date };

/** `service` que na verdade e disparo de campanha/jornada (W-2): nao tem a isencao de silencio nem de limite diario. */
export function isCampaignService(req: SendRequest): boolean {
  return req.category === "service" && Boolean(req.campaignId || req.journeyRunId || req.message.kind === "template");
}

/** Pedido que entra no limite diario por pessoa e na capacidade do numero (tudo menos a resposta pura de atendimento). */
export function countsInDailyCap(req: SendRequest): boolean {
  return req.category !== "service" || isCampaignService(req);
}

/** Opt-out mais recente entre a API (fonte da verdade) e o cache do gateway. */
export function effectiveOptOut(req: SendRequest, cached: Date | null): Date | null {
  const api = req.recipient.optedOutAt ? new Date(req.recipient.optedOutAt) : null;
  const all = [api, cached].filter((d): d is Date => Boolean(d) && Number.isFinite(d!.getTime()));
  return all.sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
}

export function evaluate(req: SendRequest, ctx: PolicyContext): PolicyDecision {
  const r = req.recipient;
  const now = ctx.now.getTime();
  if (req.expiresAt && Date.parse(req.expiresAt) <= now) return { action: "block", reason: "expired" };

  // Protecoes absolutas (todas as categorias)
  if (r.isMinor) return { action: "block", reason: "minor" };
  if (r.selfExcluded) return { action: "block", reason: "self_excluded" };
  if (r.riskLocked) return { action: "block", reason: "risk_locked" };

  const optedOutAt = effectiveOptOut(req, ctx.cachedOptOutAt);

  if (req.category === "service") {
    const lastIn = ctx.lastInboundAt?.getTime() ?? NaN;
    if (!Number.isFinite(lastIn) || now - lastIn > SERVICE_WINDOW_MS) return { action: "block", reason: "outside_service_window" };
    if (!isCampaignService(req)) {
      if (optedOutAt && lastIn <= optedOutAt.getTime()) return { action: "block", reason: "opted_out" };
      return { action: "send" };
    }
    // W-2: campanha marcada como service — so a janela vem do service; o resto e a protecao de marketing
    if (optedOutAt) return { action: "block", reason: "opted_out" };
    if (ctx.brandPaused) return { action: "block", reason: "brand_paused" };
    return quietAndSchedule(req, ctx);
  }

  // marketing / utility — a ordem importa so para o motivo informado (o mais "forte" primeiro)
  if (optedOutAt) return { action: "block", reason: "opted_out" };
  if (!r.optInWhatsapp) return { action: "block", reason: "no_opt_in" };
  if (ctx.policy.requireAgeVerified && !r.ageVerified) return { action: "block", reason: "age_unverified" };
  if (ctx.brandPaused) return { action: "block", reason: "brand_paused" };
  return quietAndSchedule(req, ctx);
}

function quietAndSchedule(req: SendRequest, ctx: PolicyContext): PolicyDecision {
  const r = req.recipient;
  const now = ctx.now.getTime();
  if (req.notBefore && Date.parse(req.notBefore) > now) return { action: "defer", reason: "quiet_hours", until: new Date(req.notBefore) };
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
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Palavras obrigatorias curtas que tambem sao palavras comuns (W-6): "TD" (= "tudo" no Brasil; abreviacao de 退订 em chines)
 * e "ALTO" ("som alto"). So contam quando sao a mensagem INTEIRA ("TD", "Alto!"), nunca dentro de frase curta.
 */
export const WHOLE_MESSAGE_ONLY_KEYWORDS = new Set(["TD", "ALTO"]);
/** Palavras CJK inequivocas de descadastro: valem dentro de mensagens de ate 30 caracteres (W-6). */
const STRONG_CJK_KEYWORDS = new Set(["退订", "取消订阅", "수신거부"]);

/**
 * A mensagem e um pedido de saida? So se a mensagem INTEIRA (ou ela com ate 2 palavras curtas a mais) for a palavra-chave —
 * evita falso positivo em "nao quero parar de jogar". Erra para o lado seguro (G-9).
 */
export function matchKeyword(text: string | null | undefined, keywords: readonly string[]): string | null {
  if (!text) return null;
  const n = normalizeKeyword(text);
  if (!n || n.length > 40) return null;
  const set = new Set(keywords.map(normalizeKeyword).filter(Boolean));
  if (set.has(n)) return n;
  const words = n.split(" ");
  if (words.length <= 3) {
    for (const w of words) if (set.has(w) && !WHOLE_MESSAGE_ONLY_KEYWORDS.has(w)) return w;
    // palavras-chave de duas palavras ("BAND KARO", "OPT OUT") dentro de mensagens curtas
    for (const k of set) if (k.includes(" ") && ` ${n} `.includes(` ${k} `)) return k;
  }
  // Chines/tailandes/coreano nao usam espaco: procura a palavra-chave contida numa mensagem curta
  for (const k of set) {
    if (!/[^\x00-\x7F]/.test(k) || !n.includes(k)) continue;
    if (n.length <= 10 || (STRONG_CJK_KEYWORDS.has(k) && n.length <= 30)) return k;
  }
  return null;
}
