/**
 * Provedor SIMULADO: para demonstracao e testes. Nao fala com o WhatsApp.
 * Aceita a mensagem e, com probabilidades configuraveis por conta, gera: enviado -> entregue -> lido -> resposta
 * (ou falha). Uma fracao das respostas e um pedido de saida, para exercitar o opt-out.
 */
import { randomUUID } from "node:crypto";
import type { AccountConfig } from "../contract.js";
import { ProviderError, type BmCredentials, type BmSyncResult, type Provider, type ProviderContext, type ProviderSendInput, type ProviderSendResult } from "./types.js";

class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 0x2545f491;
  }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

const REPLIES: Record<string, string[]> = {
  pt: ["Opa, valeu!", "Qual o código do bônus?", "Depois eu vejo", "Já depositei", "Como faço para sacar?"],
  en: ["Thanks!", "What's the bonus code?", "Maybe later", "Just deposited", "How do I withdraw?"],
  zh: ["谢谢！", "优惠码是什么？", "稍后再看", "已经充值了", "怎么提款？"],
  es: ["¡Gracias!", "¿Cuál es el código?", "Luego lo veo"],
};
const OPT_OUT_REPLY: Record<string, string> = { pt: "SAIR", en: "STOP", zh: "退订", es: "BAJA" };

function langFor(phone: string): string {
  if (phone.startsWith("+55")) return "pt";
  if (phone.startsWith("+86") || phone.startsWith("+852") || phone.startsWith("+886")) return "zh";
  if (phone.startsWith("+52") || phone.startsWith("+54") || phone.startsWith("+57")) return "es";
  return "en";
}

export class SimulatedProvider implements Provider {
  readonly kind = "simulated";
  readonly supportsTemplates = false;
  readonly requiresRiskAcceptance = false;
  private timers = new Set<NodeJS.Timeout>();
  private rngs = new Map<string, Rng>();
  private connected = new Set<string>();

  constructor(private readonly ctx: ProviderContext) {}

  async connect(account: AccountConfig): Promise<void> {
    this.connected.add(account.id);
    this.rngs.set(account.id, new Rng(account.simulated?.seed ?? Date.now()));
    this.ctx.emit({ type: "account", accountId: account.id, status: "connected", quality: "GREEN", messagingTier: "SIMULATED", detail: "simulador" });
  }

  /** BM de demonstracao: dois numeros fixos (saudaveis, tier simulado), sem modelos. Nunca fala com a Meta. */
  async bmSync(bm: BmCredentials): Promise<BmSyncResult> {
    const base = bm.wabaId.slice(0, 26);
    const tail = bm.wabaId.slice(-6).padStart(6, "0");
    return {
      name: `BM simulada ${bm.wabaId.slice(-4)}`,
      phoneNumbers: [1, 2].map((i) => ({
        phoneNumberId: `${base}0${i}`, phoneNumber: `+551190${tail}${i}`, verifiedName: `Simulado ${i}`, quality: "GREEN" as const, messagingTier: "SIMULATED", status: "connected" as const,
      })),
      templates: [],
    };
  }

  async bmCreateTemplate(_bm: BmCredentials, t: { name: string }): Promise<{ metaTemplateId: string; status: string }> {
    return { metaTemplateId: `sim-${t.name}-${randomUUID().slice(0, 8)}`, status: "PENDING" };
  }

  async disconnect(accountId: string): Promise<void> {
    this.connected.delete(accountId);
    this.ctx.emit({ type: "account", accountId, status: "disconnected", detail: "simulador desligado" });
  }

  async send(input: ProviderSendInput): Promise<ProviderSendResult> {
    const { account } = input;
    if (!this.connected.has(account.id)) throw new ProviderError("conta simulada desconectada", "not_connected", true, "account");
    if (input.message.kind === "template" && !input.fallbackText) {
      throw new ProviderError("o simulador nao tem templates da Meta: envie fallbackText", "template_required", false, "request");
    }
    const cfg = { deliverRate: 0.97, readRate: 0.7, replyRate: 0.15, optOutRate: 0.05, failRate: 0.02, latencyMs: 1500, ...account.simulated };
    const rng = this.rngs.get(account.id) ?? new Rng(Date.now());
    const id = `sim.${randomUUID()}`;
    const jitter = () => Math.round(cfg.latencyMs * (0.5 + rng.next()));
    let t = 0;
    const at = (fn: () => void) => {
      t += jitter();
      const h = setTimeout(() => {
        this.timers.delete(h);
        fn();
      }, t);
      this.timers.add(h);
    };
    const emit = this.ctx.emit;
    if (rng.next() < cfg.failRate) {
      at(() => emit({ type: "status", accountId: account.id, providerMessageId: id, status: "failed", at: new Date(), errorCode: "131026", errorDetail: "Numero nao tem WhatsApp (simulado)" }));
      return { providerMessageId: id };
    }
    at(() => emit({ type: "status", accountId: account.id, providerMessageId: id, status: "sent", at: new Date() }));
    if (rng.next() < cfg.deliverRate) {
      at(() => emit({ type: "status", accountId: account.id, providerMessageId: id, status: "delivered", at: new Date() }));
      if (rng.next() < cfg.readRate) {
        at(() => emit({ type: "status", accountId: account.id, providerMessageId: id, status: "read", at: new Date() }));
        if (rng.next() < cfg.replyRate) {
          const lang = langFor(input.to);
          const optOut = rng.next() < cfg.optOutRate; // fracao das RESPOSTAS que pedem para sair
          const pool = REPLIES[lang] ?? REPLIES.en!;
          const text = optOut ? OPT_OUT_REPLY[lang] ?? "STOP" : pool[Math.floor(rng.next() * pool.length)]!;
          at(() =>
            emit({ type: "inbound", accountId: account.id, providerMessageId: `sim.in.${randomUUID()}`, fromPhone: input.to, text, mediaType: null, replyToProviderMessageId: id, at: new Date() }),
          );
        }
      }
    }
    return { providerMessageId: id };
  }

  async close(): Promise<void> {
    for (const h of this.timers) clearTimeout(h);
    this.timers.clear();
  }
}
