/**
 * Custo por mensagem da Cloud API (precificacao por mensagem da Meta). Regras PURAS (sem node:crypto, vale no navegador):
 * a API classifica o custo ESPERADO antes de enviar e registra o custo REAL quando chega o status com `pricing`.
 *
 *  - marketing: sempre cobrado (modelo de marketing nunca vira utilidade; a categoria do modelo e da Meta);
 *  - janela "free entry point" (72h): aberta quando o jogador chega por anuncio Click-to-WhatsApp (`referral`) e a empresa responde
 *    em ate 24h. Dentro dela TODAS as mensagens sao gratis;
 *  - resposta de atendimento (texto livre, janela de 24h aberta pelo jogador): 1.000 gratis por numero por mes; depois, tarifa de utilidade;
 *  - utilidade (modelo) dentro da janela de atendimento: cobrada desde 1/10/2026 (configuravel; antes disso, gratis).
 */

export const SERVICE_WINDOW_HOURS = 24;
export const FEP_WINDOW_HOURS = 72;
/** Resposta em ate 24h ao anuncio abre a janela gratis. */
export const FEP_REPLY_DEADLINE_HOURS = 24;
export const SERVICE_FREE_ALLOWANCE = 1000;
/** Utilidade dentro da janela de atendimento passa a ser cobrada nesta data (UTC). */
export const UTILITY_IN_WINDOW_CHARGED_FROM = "2026-10-01T00:00:00.000Z";

export const COST_CLASSES = ["free_fep", "free_service", "free_utility_window", "utility", "marketing"] as const;
export type CostClass = (typeof COST_CLASSES)[number];
export type ChargeCategory = "marketing" | "utility";

const HOUR = 3_600_000;

export interface CostContext {
  /** Categoria do CRM da mensagem. */
  category: "marketing" | "utility" | "service";
  /** Categoria do modelo na Meta (se a mensagem e um modelo e ela e conhecida). A categoria do modelo e da Meta: nao se reclassifica. */
  templateCategory?: string | null;
  isTemplate: boolean;
  now: Date;
  /** Fim da janela de atendimento de 24h (ultima mensagem do jogador + 24h), se houver. */
  serviceWindowExpiresAt: Date | null;
  /** Janela free entry point: fim (aberta) / quando o anuncio chegou / quando abriu. */
  fepExpiresAt: Date | null;
  fepReferralAt: Date | null;
  fepOpenedAt: Date | null;
  /** Respostas de atendimento ja gratuitas neste numero neste mes. */
  serviceFreeUsedThisMonth: number;
  allowance?: number;
  utilityInWindowChargedFrom?: Date;
}

export interface CostDecision {
  klass: CostClass;
  free: boolean;
  /** Categoria de preco que seria cobrada fora das promocoes (null = nunca cobra, ex.: franquia de atendimento nao cobre utilidade). */
  chargeCategory: ChargeCategory;
  reason: string;
  /** Esta mensagem seria a resposta que abre a janela de 72h. */
  opensFep: boolean;
}

export function fepIsOpen(c: Pick<CostContext, "fepExpiresAt" | "now">): boolean {
  return !!c.fepExpiresAt && c.fepExpiresAt.getTime() > c.now.getTime();
}

/** Anuncio chegou ha ate 24h, ainda sem janela aberta para ele: a proxima resposta abre a janela. */
export function fepPending(c: Pick<CostContext, "fepReferralAt" | "fepOpenedAt" | "fepExpiresAt" | "now">): boolean {
  if (!c.fepReferralAt || fepIsOpen(c)) return false;
  const age = c.now.getTime() - c.fepReferralAt.getTime();
  if (age < 0 || age > FEP_REPLY_DEADLINE_HOURS * HOUR) return false;
  return !c.fepOpenedAt || c.fepOpenedAt.getTime() < c.fepReferralAt.getTime();
}

/** Categoria de cobranca. Marketing vence sempre (CRM ou Meta); nunca vira utilidade. */
export function chargeCategoryOf(c: Pick<CostContext, "category" | "templateCategory" | "isTemplate">): ChargeCategory {
  const t = String(c.templateCategory ?? "").toUpperCase();
  if (c.category === "marketing" || t === "MARKETING") return "marketing";
  return "utility";
}

export function classifyMessageCost(c: CostContext): CostDecision {
  const chargeCategory = chargeCategoryOf(c);
  const open = fepIsOpen(c);
  const pending = fepPending(c);
  if (open || pending) {
    return { klass: "free_fep", free: true, chargeCategory, reason: open ? "janela_72h_aberta" : "resposta_abre_janela_72h", opensFep: pending };
  }
  if (chargeCategory === "marketing") return { klass: "marketing", free: false, chargeCategory, reason: "marketing_sempre_cobrado", opensFep: false };
  const inService = !!c.serviceWindowExpiresAt && c.serviceWindowExpiresAt.getTime() > c.now.getTime();
  if (c.category === "service" && !c.isTemplate) {
    const allowance = c.allowance ?? SERVICE_FREE_ALLOWANCE;
    if (inService && c.serviceFreeUsedThisMonth < allowance) return { klass: "free_service", free: true, chargeCategory: "utility", reason: "franquia_atendimento", opensFep: false };
    return { klass: "utility", free: false, chargeCategory: "utility", reason: inService ? "franquia_atendimento_esgotada" : "fora_da_janela_atendimento", opensFep: false };
  }
  const from = c.utilityInWindowChargedFrom ?? new Date(UTILITY_IN_WINDOW_CHARGED_FROM);
  if (inService && c.now.getTime() < from.getTime()) return { klass: "free_utility_window", free: true, chargeCategory: "utility", reason: "utilidade_na_janela_antes_da_cobranca", opensFep: false };
  return { klass: "utility", free: false, chargeCategory: "utility", reason: inService ? "utilidade_na_janela_cobrada" : "utilidade_cobrada", opensFep: false };
}

/** Janela (instante limite) em que ainda ha mensagem gratis para o jogador: janela aberta ou prazo para abrir. */
export function freeWindowDeadline(c: Pick<CostContext, "fepExpiresAt" | "fepReferralAt" | "fepOpenedAt" | "now">): Date | null {
  if (fepIsOpen(c)) return c.fepExpiresAt;
  if (fepPending(c)) return new Date(c.fepReferralAt!.getTime() + FEP_REPLY_DEADLINE_HOURS * HOUR);
  return null;
}

/**
 * "Priorizar janelas gratis": encurta uma espera para a oferta cair antes do fim da janela gratis.
 * Sem janela, ou com a espera ja dentro dela, devolve o mesmo instante. Se a margem ja passou, manda agora.
 */
export function clipToFreeWindow(target: Date, c: Pick<CostContext, "fepExpiresAt" | "fepReferralAt" | "fepOpenedAt" | "now">, marginMinutes = 15): Date {
  const dl = freeWindowDeadline(c);
  if (!dl) return target;
  const limit = dl.getTime() - marginMinutes * 60_000;
  if (target.getTime() <= limit) return target;
  return new Date(Math.max(c.now.getTime(), limit));
}

/** "So marketing com retorno esperado": valor esperado (maior entre receita em risco e ticket medio) precisa superar custo x fator. */
export function expectedReturnOk(o: { expectedValueUsd: number; costUsd: number; factor: number }): boolean {
  if (!(o.costUsd > 0)) return true;
  return o.expectedValueUsd > o.costUsd * o.factor;
}

export interface MetaPricing {
  billable: boolean;
  /** marketing | utility | service | authentication | referral_conversion | ... (como a Meta informa) */
  category: string;
  model?: string | null;
}

export interface ResalePricing {
  /** Preco de venda = custo Meta (USD) x multiplicador. Pode ser < 1 (vende abaixo do custo). */
  multiplier: number;
  /** Preco fixo por categoria e pais (USD por mensagem); "*" vale para os paises sem preco proprio. Sobrepoe o multiplicador. */
  fixed?: Partial<Record<ChargeCategory, Record<string, number>>>;
}

/** Preco de venda (USD) de uma mensagem. Gratis nao e cobrado. Sem custo Meta conhecido e sem preco fixo: null. */
export function resalePrice(cfg: ResalePricing, o: { free: boolean; category: ChargeCategory; country: string | null; metaCostUsd: number | null }): number | null {
  if (o.free) return 0;
  const f = cfg.fixed?.[o.category];
  const c = o.country ? o.country.toUpperCase() : "*";
  const fixed = f ? f[c] ?? f["*"] : undefined;
  if (typeof fixed === "number") return round6(fixed);
  if (o.metaCostUsd === null) return null;
  return round6(o.metaCostUsd * cfg.multiplier);
}

export const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
