/**
 * Nucleo do gateway: aplica as regras obrigatorias, escolhe o numero, envia pelo provedor e traduz os
 * eventos dos provedores (status, mensagens recebidas, saude) para eventos da API.
 * Independe de fila e de HTTP (ver queues.ts e http.ts), o que facilita os testes.
 */
import { randomUUID } from "node:crypto";
import {
  accountConfigSchema,
  controlCommandSchema,
  effectiveOptInKeywords,
  effectiveOptOutKeywords,
  sendRequestSchema,
  type AccountConfig,
  type AccountHealth,
  type AccountStatus,
  type BlockReason,
  type ControlCommand,
  type GatewayEvent,
  type MessageStatus,
  type SendRequest,
} from "./contract.js";
import { evaluate, matchKeyword } from "./policy.js";
import { route, type Candidate } from "./router.js";
import type { Store } from "./store.js";
import { localParts } from "./time.js";
import { ProviderError, type Provider, type ProviderEvent } from "./providers/types.js";

export type SendOutcome =
  | { kind: "sent"; accountId: string; providerMessageId: string }
  | { kind: "blocked"; reason: BlockReason | string; detail?: string }
  | { kind: "failed"; code: string; detail: string }
  | { kind: "duplicate" }
  | { kind: "defer"; until: Date; reason: BlockReason }
  | { kind: "retry"; delayMs: number; reason: string };

export interface GatewayDeps {
  store: Store;
  providers: Map<string, Provider>;
  emit: (e: GatewayEvent) => Promise<void>;
  personKey: (tenantId: string, phone: string) => string;
  now?: () => Date;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

const utcDate = (d: Date) => d.toISOString().slice(0, 10);

export class Gateway {
  private readonly now: () => Date;
  private readonly log: (msg: string, extra?: Record<string, unknown>) => void;

  constructor(private readonly d: GatewayDeps) {
    this.now = d.now ?? (() => new Date());
    this.log = d.log ?? (() => {});
  }

  // ------------------------------------------------------------------ envio
  async handleSend(raw: unknown): Promise<SendOutcome> {
    const parsed = sendRequestSchema.safeParse(raw);
    if (!parsed.success) {
      const r = raw as Partial<SendRequest>;
      const detail = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 500);
      if (r?.requestId && r.tenantId && r.brandId) await this.status(r as SendRequest, "blocked", { reason: "invalid_request", errorDetail: detail });
      return { kind: "blocked", reason: "invalid_request", detail };
    }
    const req = parsed.data;
    const { store } = this.d;
    if (!(await store.claimRequest(req.requestId))) return { kind: "duplicate" };

    const now = this.now();
    const pk = this.d.personKey(req.tenantId, req.recipient.phone);
    const [cachedOptOutAt, lastInboundAt, pause, policy] = await Promise.all([
      store.getOptOut(req.tenantId, pk),
      // Janela de atendimento: SO a mensagem recebida que o proprio gateway registrou (G-2).
      store.getLastInbound(req.tenantId, pk),
      store.getBrandPause(req.brandId),
      store.getPolicy(req.brandId),
    ]);
    const decision = evaluate(req, { now, policy, brandPaused: Boolean(pause), cachedOptOutAt, lastInboundAt });
    if (decision.action === "block") return this.finishBlocked(req, decision.reason);
    if (decision.action === "defer") {
      await store.releaseRequest(req.requestId);
      await this.status(req, "deferred", { reason: decision.reason, retryAt: decision.until.toISOString() });
      return { kind: "defer", until: decision.until, reason: decision.reason };
    }

    // Limite diario por pessoa (somando as casas do mesmo dono), no dia local do jogador.
    const counts = req.category !== "service";
    const day = localParts(now, req.recipient.timezone).date;
    if (counts && !(await store.reservePersonDaily(req.tenantId, pk, day, policy.dailyCapPerPerson))) return this.finishBlocked(req, "daily_cap");
    const releasePerson = async () => {
      if (counts) await store.releasePersonDaily(req.tenantId, pk, day);
    };

    // Numero
    const accounts = await store.listAccounts(req.brandId);
    const today = utcDate(now);
    const candidates: Candidate[] = await Promise.all(
      accounts.map(async (account) => ({
        account,
        status: (await this.accountStatus(account)) as AccountStatus,
        sentToday: await store.getAccountDaily(account.id, today),
      })),
    );
    const sticky = await store.getSticky(req.tenantId, req.brandId, pk);
    const r = route(req, candidates, this.d.providers, sticky);
    if (!r.ok) {
      await releasePerson();
      if (r.retryable) {
        await store.releaseRequest(req.requestId);
        this.log("numero indisponivel; nova tentativa depois", { requestId: req.requestId, detail: r.detail });
        return { kind: "retry", delayMs: 5 * 60_000, reason: r.reason };
      }
      return this.finishBlocked(req, r.reason, r.detail);
    }

    for (const account of r.ordered) {
      if (counts && !(await store.reserveAccountDaily(account.id, today, account.dailyLimit))) continue;
      const provider = this.d.providers.get(account.provider)!;
      try {
        const res = await provider.send({ requestId: req.requestId, account, to: req.recipient.phone, message: req.message, fallbackText: req.fallbackText });
        await Promise.all([
          store.mapMessage(res.providerMessageId, { requestId: req.requestId, tenantId: req.tenantId, brandId: req.brandId, playerId: req.playerId, accountId: account.id, campaignId: req.campaignId, journeyRunId: req.journeyRunId }),
          store.setSticky(req.tenantId, req.brandId, pk, account.id),
          store.incrHealth(account.id, today, "sent"),
          store.finishRequest(req.requestId, "accepted"),
        ]);
        if (!counts) await store.reserveAccountDaily(account.id, today, Number.MAX_SAFE_INTEGER); // conta no "enviados hoje"
        await this.status(req, "accepted", { accountId: account.id, providerMessageId: res.providerMessageId });
        return { kind: "sent", accountId: account.id, providerMessageId: res.providerMessageId };
      } catch (e) {
        if (counts) await store.releaseAccountDaily(account.id, today);
        const pe = e instanceof ProviderError ? e : new ProviderError((e as Error).message, "unknown", true, "request");
        if (pe.accountEffect) await this.applyAccountEffect(account, pe.accountEffect, `${pe.code}: ${pe.message}`);
        if (pe.retryable) {
          await releasePerson();
          await store.releaseRequest(req.requestId);
          return { kind: "retry", delayMs: pe.retryAfterMs ?? 60_000, reason: pe.code };
        }
        if (pe.code === "template_required") return this.finishBlocked(req, "template_required", pe.message);
        await releasePerson();
        await store.finishRequest(req.requestId, "failed");
        await store.incrHealth(account.id, today, "failed");
        await this.status(req, "failed", { accountId: account.id, errorCode: pe.code, errorDetail: pe.message.slice(0, 500) });
        return { kind: "failed", code: pe.code, detail: pe.message };
      }
    }
    await releasePerson();
    return this.finishBlocked(req, "account_capacity", "limite diario atingido durante a reserva");
  }

  /** Chamado pela fila quando o pedido esgotou as tentativas. */
  async giveUp(raw: unknown, reason: string): Promise<void> {
    const p = sendRequestSchema.safeParse(raw);
    if (!p.success) return;
    await this.d.store.finishRequest(p.data.requestId, "failed");
    await this.status(p.data, "failed", { reason, errorCode: reason, errorDetail: "tentativas esgotadas" });
  }

  private async finishBlocked(req: SendRequest, reason: BlockReason | string, detail?: string): Promise<SendOutcome> {
    await this.d.store.finishRequest(req.requestId, "blocked");
    await this.status(req, "blocked", { reason, ...(detail ? { errorDetail: detail } : {}) });
    return { kind: "blocked", reason, detail };
  }

  private async status(
    req: Pick<SendRequest, "requestId" | "tenantId" | "brandId" | "playerId" | "campaignId" | "journeyRunId">,
    status: MessageStatus,
    extra: { accountId?: string; providerMessageId?: string; reason?: string; errorCode?: string; errorDetail?: string; retryAt?: string } = {},
  ) {
    await this.d.emit({
      type: "message.status",
      eventId: `${req.requestId}:${status}${status === "deferred" ? `:${extra.retryAt}` : ""}`,
      at: this.now().toISOString(),
      tenantId: req.tenantId,
      brandId: req.brandId,
      requestId: req.requestId,
      playerId: req.playerId,
      accountId: extra.accountId ?? null,
      providerMessageId: extra.providerMessageId ?? null,
      status,
      ...(extra.reason ? { reason: extra.reason } : {}),
      ...(extra.errorCode ? { errorCode: extra.errorCode } : {}),
      ...(extra.errorDetail ? { errorDetail: extra.errorDetail } : {}),
      ...(extra.retryAt ? { retryAt: extra.retryAt } : {}),
      ...(req.campaignId ? { campaignId: req.campaignId } : {}),
      ...(req.journeyRunId ? { journeyRunId: req.journeyRunId } : {}),
    });
  }

  private async accountStatus(a: AccountConfig): Promise<AccountStatus> {
    if (!a.enabled) return "disabled";
    return (await this.d.store.getRuntime(a.id))?.status ?? "disconnected";
  }

  /** Numero restringido/banido: registra, avisa e (politica padrao) pausa o marketing da casa ate um humano retomar. */
  private async applyAccountEffect(account: AccountConfig, effect: "restricted" | "banned" | "disconnected", detail: string) {
    await this.d.store.setRuntime(account.id, { status: effect, lastError: detail });
    await this.d.emit({ type: "account.status", eventId: randomUUID(), at: this.now().toISOString(), tenantId: account.tenantId, brandId: account.brandId, accountId: account.id, status: effect, detail });
    if (effect === "restricted" || effect === "banned") {
      const policy = await this.d.store.getPolicy(account.brandId);
      if (policy.pauseMarketingOnRestriction && !(await this.d.store.getBrandPause(account.brandId))) {
        const reason = `numero ${account.phoneNumber} ${effect === "banned" ? "banido" : "restringido"} pela Meta`;
        await this.d.store.setBrandPause(account.brandId, reason);
        await this.d.emit({ type: "brand.marketing_paused", eventId: randomUUID(), at: this.now().toISOString(), tenantId: account.tenantId, brandId: account.brandId, reason, accountId: account.id });
      }
    }
  }

  // ------------------------------------------------------------------ eventos dos provedores
  async handleProviderEvent(e: ProviderEvent): Promise<void> {
    const { store } = this.d;
    const account = await store.getAccount(e.accountId);
    if (!account) {
      this.log("evento de conta desconhecida ignorado", { accountId: e.accountId, type: e.type });
      return;
    }
    const at = this.now();
    const today = utcDate(at);
    // G-8: a assinatura da Meta nao tem carimbo de tempo — deduplica status e mensagens recebidas por 7 dias.
    if (e.type === "status" && !(await store.markSeen(`st:${e.accountId}:${e.providerMessageId}:${e.status}`))) return;
    if (e.type === "inbound" && !(await store.markSeen(`in:${e.accountId}:${e.providerMessageId}`))) return;
    if (e.type === "status") {
      const ref = await store.getMessage(e.providerMessageId);
      if (!ref) return;
      if (e.status !== "sent") await store.incrHealth(account.id, today, e.status === "failed" ? "failed" : e.status);
      await this.d.emit({
        type: "message.status",
        eventId: `${ref.requestId}:${e.status}`,
        at: e.at.toISOString(),
        tenantId: ref.tenantId,
        brandId: ref.brandId,
        requestId: ref.requestId,
        playerId: ref.playerId,
        accountId: ref.accountId,
        providerMessageId: e.providerMessageId,
        status: e.status,
        ...(e.errorCode ? { errorCode: e.errorCode } : {}),
        ...(e.errorDetail ? { errorDetail: e.errorDetail } : {}),
        ...(ref.campaignId ? { campaignId: ref.campaignId } : {}),
        ...(ref.journeyRunId ? { journeyRunId: ref.journeyRunId } : {}),
      });
      return;
    }
    if (e.type === "inbound") {
      const pk = this.d.personKey(account.tenantId, e.fromPhone);
      const policy = await store.getPolicy(account.brandId);
      const optOutKw = matchKeyword(e.text, effectiveOptOutKeywords(policy));
      const optInKw = optOutKw ? null : matchKeyword(e.text, effectiveOptInKeywords(policy));
      await store.setLastInbound(account.tenantId, pk, e.at);
      await store.setSticky(account.tenantId, account.brandId, pk, account.id);
      await store.incrHealth(account.id, today, "replies");
      const replyRef = e.replyToProviderMessageId ? await store.getMessage(e.replyToProviderMessageId) : null;
      if (optOutKw) {
        // Opt-out vale para TODAS as casas do mesmo dono. Cache aqui; a API grava no Postgres (fonte da verdade, G-3).
        await store.setOptOut(account.tenantId, pk, e.at);
        await this.d.emit({ type: "contact.opt_out", eventId: `optout:${e.providerMessageId}`, at: e.at.toISOString(), tenantId: account.tenantId, brandId: account.brandId, phone: e.fromPhone, accountId: account.id, keyword: optOutKw, source: "whatsapp" });
      }
      await this.d.emit({
        type: "message.inbound",
        eventId: `in:${e.providerMessageId}`,
        at: e.at.toISOString(),
        tenantId: account.tenantId,
        brandId: account.brandId,
        accountId: account.id,
        providerMessageId: e.providerMessageId,
        fromPhone: e.fromPhone,
        text: e.text,
        mediaType: e.mediaType,
        replyToProviderMessageId: e.replyToProviderMessageId,
        replyToRequestId: replyRef?.requestId ?? null,
        isOptOut: Boolean(optOutKw),
        isOptIn: Boolean(optInKw),
      });
      // Pedido de volta NAO reativa sozinho: a API registra o novo consentimento e manda contact.optin.
      if (optInKw) await this.d.emit({ type: "contact.opt_in_request", eventId: `optin:${e.providerMessageId}`, at: e.at.toISOString(), tenantId: account.tenantId, brandId: account.brandId, phone: e.fromPhone, accountId: account.id, keyword: optInKw });
      return;
    }
    if (e.type === "account") {
      const rt = await store.setRuntime(account.id, {
        ...(e.status ? { status: e.status } : {}),
        ...(e.quality ? { quality: e.quality } : {}),
        ...(e.messagingTier !== undefined ? { messagingTier: e.messagingTier } : {}),
        ...(e.detail !== undefined ? { lastError: e.status === "connected" ? null : e.detail ?? null } : {}),
      });
      await this.d.emit({ type: "account.status", eventId: randomUUID(), at: at.toISOString(), tenantId: account.tenantId, brandId: account.brandId, accountId: account.id, status: rt.status, detail: e.detail ?? null, quality: rt.quality, messagingTier: rt.messagingTier });
      if (e.status === "restricted" || e.status === "banned") await this.applyAccountEffect(account, e.status, e.detail ?? e.status);
      else if (e.quality === "RED") {
        const policy = await store.getPolicy(account.brandId);
        if (policy.pauseMarketingOnRestriction && !(await store.getBrandPause(account.brandId))) {
          const reason = `qualidade do numero ${account.phoneNumber} caiu para VERMELHO`;
          await store.setBrandPause(account.brandId, reason);
          await this.d.emit({ type: "brand.marketing_paused", eventId: randomUUID(), at: at.toISOString(), tenantId: account.tenantId, brandId: account.brandId, reason, accountId: account.id });
        }
      }
      return;
    }
    if (e.type === "qr") {
      await store.setRuntime(account.id, { status: "qr_required" });
      await this.d.emit({ type: "account.qr", eventId: randomUUID(), at: at.toISOString(), tenantId: account.tenantId, brandId: account.brandId, accountId: account.id, qr: e.qr, expiresAt: e.expiresAt.toISOString() });
    }
  }

  // ------------------------------------------------------------------ comandos da API
  async handleControl(raw: unknown): Promise<void> {
    const cmd: ControlCommand = controlCommandSchema.parse(raw);
    const { store } = this.d;
    const at = this.now().toISOString();
    switch (cmd.type) {
      case "account.upsert": {
        const a = accountConfigSchema.parse(cmd.account);
        const provider = this.d.providers.get(a.provider);
        await store.upsertAccount(a);
        if (!provider) {
          await store.setRuntime(a.id, { status: "disabled", lastError: `provedor ${a.provider} nao instalado neste gateway` });
          await this.d.emit({ type: "account.status", eventId: randomUUID(), at, tenantId: a.tenantId, brandId: a.brandId, accountId: a.id, status: "disabled", detail: `provedor ${a.provider} nao instalado` });
          return;
        }
        if (!a.enabled) {
          await provider.disconnect(a.id).catch(() => {});
          await store.setRuntime(a.id, { status: "disabled" });
          return;
        }
        if (provider.requiresRiskAcceptance && !a.riskAcceptance) {
          await store.setRuntime(a.id, { status: "disabled", lastError: "risk_acceptance_required" });
          await this.d.emit({ type: "account.status", eventId: randomUUID(), at, tenantId: a.tenantId, brandId: a.brandId, accountId: a.id, status: "disabled", detail: "risk_acceptance_required" });
          return;
        }
        await provider.connect(a);
        return;
      }
      case "account.remove": {
        const a = await store.getAccount(cmd.accountId);
        if (a) await this.d.providers.get(a.provider)?.disconnect(a.id).catch(() => {});
        await store.removeAccount(cmd.accountId);
        return;
      }
      case "account.connect": {
        const a = await store.getAccount(cmd.accountId);
        if (a) await this.handleControl({ type: "account.upsert", account: a });
        return;
      }
      case "account.logout": {
        const a = await store.getAccount(cmd.accountId);
        const p = a ? this.d.providers.get(a.provider) : undefined;
        if (a && p) await (p.logout ? p.logout(a.id) : p.disconnect(a.id));
        return;
      }
      case "brand.policy":
        await store.setPolicy(cmd.brandId, cmd.policy);
        return;
      case "brand.pause":
        await store.setBrandPause(cmd.brandId, cmd.reason || "pausado manualmente");
        await this.d.emit({ type: "brand.marketing_paused", eventId: randomUUID(), at, tenantId: cmd.tenantId, brandId: cmd.brandId, reason: cmd.reason, accountId: null });
        return;
      case "brand.resume":
        await store.setBrandPause(cmd.brandId, null);
        await this.d.emit({ type: "brand.marketing_resumed", eventId: randomUUID(), at, tenantId: cmd.tenantId, brandId: cmd.brandId, byUserId: cmd.byUserId ?? null });
        return;
      case "contact.optout":
        await store.setOptOut(cmd.tenantId, this.d.personKey(cmd.tenantId, cmd.phone), this.now());
        return;
      case "contact.optin":
        await store.clearOptOut(cmd.tenantId, this.d.personKey(cmd.tenantId, cmd.phone));
        return;
      case "templates.sync": {
        const a = await store.getAccount(cmd.accountId);
        const p = a ? this.d.providers.get(a.provider) : undefined;
        if (!a || !p?.syncTemplates) return;
        const templates = await p.syncTemplates(a);
        await this.d.emit({ type: "templates.synced", eventId: randomUUID(), at, tenantId: a.tenantId, brandId: a.brandId, accountId: a.id, templates });
        return;
      }
    }
  }

  // ------------------------------------------------------------------ saude
  async health(accountId: string): Promise<AccountHealth | null> {
    const a = await this.d.store.getAccount(accountId);
    if (!a) return null;
    const today = utcDate(this.now());
    const [h, rt] = await Promise.all([this.d.store.getHealth(a.id, today), this.d.store.getRuntime(a.id)]);
    const rate = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 1000 : null);
    return {
      accountId: a.id,
      tenantId: a.tenantId,
      brandId: a.brandId,
      provider: a.provider,
      phoneNumber: a.phoneNumber,
      status: a.enabled ? rt?.status ?? "disconnected" : "disabled",
      quality: rt?.quality ?? "UNKNOWN",
      messagingTier: rt?.messagingTier ?? null,
      dailyLimit: a.dailyLimit,
      sentToday: h.sent,
      deliveredToday: h.delivered,
      readToday: h.read,
      failedToday: h.failed,
      repliesToday: h.replies,
      deliveryRate: rate(h.delivered, h.sent),
      readRate: rate(h.read, h.delivered),
      replyRate: rate(h.replies, h.delivered),
      lastError: rt?.lastError ?? null,
      updatedAt: rt?.updatedAt ?? new Date(0).toISOString(),
    };
  }

  async healthAll(brandId?: string): Promise<AccountHealth[]> {
    const accounts = await this.d.store.listAccounts(brandId);
    return (await Promise.all(accounts.map((a) => this.health(a.id)))).filter((x): x is AccountHealth => Boolean(x));
  }

  async emitHealth(): Promise<number> {
    const all = await this.healthAll();
    for (const h of all) await this.d.emit({ type: "account.health", eventId: randomUUID(), at: this.now().toISOString(), tenantId: h.tenantId, brandId: h.brandId, health: h });
    return all.length;
  }

  /** Atualiza qualidade/tier das contas da Cloud API (chamado periodicamente). */
  async refreshCloudInfo(): Promise<void> {
    for (const a of await this.d.store.listAccounts()) {
      const p = this.d.providers.get(a.provider);
      if (!a.enabled || !p?.refreshInfo) continue;
      try {
        const info = await p.refreshInfo(a);
        await this.handleProviderEvent({ type: "account", accountId: a.id, ...info });
      } catch (e) {
        const pe = e as ProviderError;
        if (pe.accountEffect) await this.applyAccountEffect(a, pe.accountEffect, pe.message);
      }
    }
  }

  /** Reconecta as contas registradas (ao iniciar o gateway). */
  async connectAll(): Promise<void> {
    for (const a of await this.d.store.listAccounts()) {
      await this.handleControl({ type: "account.upsert", account: a }).catch((e) => this.log("falha ao conectar conta", { accountId: a.id, error: (e as Error).message }));
    }
  }
}
