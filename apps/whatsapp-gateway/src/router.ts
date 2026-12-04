/**
 * Escolha do numero (conta) que envia. Regra A1: distribuicao SO por capacidade e por atendente.
 *
 *  1. Conta pedida explicitamente (accountId) -> so ela.
 *  2. Conta do atendente responsavel (assignedAccountId) -> so ela.
 *  3. Numero que ja conversa com essa pessoa nesta casa ("sticky") -> so ele (continuidade da conversa).
 *  4. Senao: a conta saudavel com MAIS capacidade sobrando no dia.
 *
 * Sem evasao: se o numero exigido (1, 2 ou 3) estiver desconectado, restringido ou banido, a mensagem NAO e
 * desviada para outro numero (nada de "troca automatica de numero caido"). O pedido volta para tentar depois
 * (desconectado) ou e bloqueado (restringido/banido).
 */
import type { AccountConfig, AccountStatus, BlockReason, SendRequest } from "./contract.js";
import type { Provider } from "./providers/types.js";

export interface Candidate {
  account: AccountConfig;
  status: AccountStatus;
  sentToday: number;
}

export type RouteResult =
  | { ok: true; ordered: AccountConfig[]; pinned: boolean }
  | { ok: false; reason: BlockReason; retryable: boolean; detail: string };

const HARD_DOWN: AccountStatus[] = ["restricted", "banned", "disabled"];

/** Verifica se a conta PODE enviar este pedido (independente do estado de conexao). */
export function eligibility(req: SendRequest, account: AccountConfig, provider: Provider | undefined): string | null {
  if (!account.enabled) return "conta desativada";
  if (account.tenantId !== req.tenantId || account.brandId !== req.brandId) return "conta de outra casa";
  if (account.provider === "plugin:whatsapp-qr" && (req.category !== "service" || req.campaignId || req.journeyRunId)) {
    return "numero QR restrito a respostas de servico em conversas iniciadas pelo jogador";
  }
  if (!provider) return `provedor ${account.provider} indisponivel neste gateway`;
  if (provider.requiresRiskAcceptance && !account.riskAcceptance) return "aceite de risco nao registrado";
  if (req.message.kind === "template" && !provider.supportsTemplates && !req.fallbackText) return "provedor sem templates e pedido sem fallbackText";
  return null;
}

export function route(req: SendRequest, candidates: Candidate[], providers: Map<string, Provider>, stickyAccountId: string | null): RouteResult {
  const byId = new Map(candidates.map((c) => [c.account.id, c]));
  const pinnedId = req.accountId ?? req.recipient.assignedAccountId ?? (stickyAccountId && byId.has(stickyAccountId) ? stickyAccountId : null);

  if (pinnedId) {
    const c = byId.get(pinnedId);
    if (!c) return { ok: false, reason: "account_unavailable", retryable: false, detail: `conta ${pinnedId} nao existe nesta casa` };
    const why = eligibility(req, c.account, providers.get(c.account.provider));
    if (why) return { ok: false, reason: "account_unavailable", retryable: false, detail: why };
    if (HARD_DOWN.includes(c.status)) return { ok: false, reason: "account_unavailable", retryable: false, detail: `numero ${c.status}` };
    if (c.status !== "connected") return { ok: false, reason: "account_unavailable", retryable: true, detail: `numero ${c.status}` };
    return { ok: true, ordered: [c.account], pinned: true };
  }

  const usable = candidates
    .filter((c) => c.status === "connected" && !eligibility(req, c.account, providers.get(c.account.provider)))
    .map((c) => ({ c, free: c.account.dailyLimit - c.sentToday }))
    .filter((x) => x.free > 0 || req.category === "service")
    .sort((a, b) => b.free - a.free || a.c.account.id.localeCompare(b.c.account.id));

  if (!usable.length) {
    const anyConnected = candidates.some((c) => c.status === "connected" && !eligibility(req, c.account, providers.get(c.account.provider)));
    if (anyConnected) return { ok: false, reason: "account_capacity", retryable: false, detail: "todos os numeros atingiram o limite diario" };
    const qrRestriction = candidates.find((c) => c.status === "connected" && c.account.provider === "plugin:whatsapp-qr" && eligibility(req, c.account, providers.get(c.account.provider)));
    if (qrRestriction) return { ok: false, reason: "account_unavailable", retryable: false, detail: eligibility(req, qrRestriction.account, providers.get(qrRestriction.account.provider))! };
    // W-11: ha numero conectado, mas nenhum aceita template e o pedido nao trouxe fallbackText -> o motivo e do pedido
    const templateOnly = req.message.kind === "template" && !req.fallbackText &&
      candidates.some((c) => c.status === "connected" && !eligibility({ ...req, fallbackText: "x" }, c.account, providers.get(c.account.provider)));
    if (templateOnly) return { ok: false, reason: "template_required", retryable: false, detail: "nenhum numero conectado aceita template e o pedido nao tem fallbackText" };
    const anyRecoverable = candidates.some((c) => ["connecting", "disconnected", "qr_required"].includes(c.status));
    return { ok: false, reason: "no_account_available", retryable: anyRecoverable, detail: "nenhum numero conectado e apto nesta casa" };
  }
  return { ok: true, ordered: usable.map((x) => x.c.account), pinned: false };
}
