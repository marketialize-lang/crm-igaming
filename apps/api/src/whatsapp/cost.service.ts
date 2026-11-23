import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { classifyMessageCost, expectedReturnOk, round6, SERVICE_FREE_ALLOWANCE, SERVICE_WINDOW_HOURS, FEP_WINDOW_HOURS, FEP_REPLY_DEADLINE_HOURS, type CostContext, type CostDecision, type InboundReferral, type MetaPricing } from "@crm/shared";
import { one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { loadPricing, priceFor, toUsd } from "./pricing.js";

const HOUR = 3_600_000;

export interface WaCostSettings {
  /** Modo "somente janelas gratis": nunca envia mensagem que gere custo. */
  freeOnly: { enabled: boolean; allowance: number; ttlDays: number };
  /** Fator do "so marketing com retorno esperado" (valor esperado > custo x fator). */
  returnFactor: number;
  utilityInWindowChargedFrom?: Date;
}

/** Configuracao por casa em `brands.settings.waCost` (sem migracao: jsonb). */
export function costSettingsOf(settings: unknown): WaCostSettings {
  const x = ((settings as { waCost?: any } | null)?.waCost ?? {}) as any;
  const f = x.freeOnly ?? {};
  return {
    freeOnly: {
      enabled: f.enabled === true,
      allowance: Number.isInteger(f.allowance) && f.allowance > 0 ? f.allowance : SERVICE_FREE_ALLOWANCE,
      ttlDays: Number.isInteger(f.ttlDays) && f.ttlDays > 0 ? Math.min(f.ttlDays, 60) : 7,
    },
    returnFactor: typeof x.returnFactor === "number" && x.returnFactor > 0 ? x.returnFactor : 10,
    ...(x.utilityInWindowChargedFrom ? { utilityInWindowChargedFrom: new Date(x.utilityInWindowChargedFrom) } : {}),
  };
}

export interface SmartOptions {
  prioritizeFreeWindows?: boolean;
  onlyExpectedReturn?: { enabled: boolean; factor?: number };
}

export interface Loaded { ctx: CostContext; conv: Row | undefined }

export interface Decided {
  decision: CostDecision;
  loaded: Loaded;
  currency: string | null;
  listPrice: number | null;
  expected: number | null;
  listUsd: number | null;
  pricing: Row | null;
}

const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

@Injectable()
export class CostService {
  constructor(private readonly audit: AuditService, private readonly realtime: RealtimeService) {}

  /** Janelas da conversa (por numero) + franquia usada no mes. */
  async load(tx: Tx, o: {
    brandId: string; phoneHash: string; category: "marketing" | "utility" | "service"; isTemplate: boolean; templateCategory?: string | null;
    now: Date; accountId: string | null; cs: WaCostSettings; needAllowance?: boolean;
  }): Promise<Loaded> {
    const conv = await one(tx, sql`select * from wa_conversations where brand_id = ${o.brandId} and phone_hash = ${o.phoneHash}`);
    // As janelas sao do NUMERO: se o envio sai por outro numero, nenhuma janela vale.
    const sameNumber = !o.accountId || !conv?.account_id || conv.account_id === o.accountId;
    const d = (v: unknown) => (v ? new Date(v as string) : null);
    const inbound = sameNumber ? d(conv?.window_inbound_at) : null;
    let used = 0;
    if (o.needAllowance || o.category === "service") {
      const acc = o.accountId ?? conv?.account_id ?? null;
      const r = await one(tx, sql`
        select count(*)::int as n from wa_message_costs
        where brand_id = ${o.brandId} and account_id is not distinct from ${acc}::uuid and cost_class = 'free_service' and created_at >= ${monthStart(o.now)}`);
      used = r?.n ?? 0;
    }
    return {
      conv,
      ctx: {
        category: o.category, templateCategory: o.templateCategory ?? null, isTemplate: o.isTemplate, now: o.now,
        serviceWindowExpiresAt: inbound ? new Date(inbound.getTime() + SERVICE_WINDOW_HOURS * HOUR) : null,
        fepExpiresAt: sameNumber ? d(conv?.fep_expires_at) : null,
        fepReferralAt: sameNumber ? d(conv?.fep_referral_at) : null,
        fepOpenedAt: sameNumber ? d(conv?.fep_opened_at) : null,
        serviceFreeUsedThisMonth: used,
        allowance: o.cs.freeOnly.allowance,
        ...(o.cs.utilityInWindowChargedFrom ? { utilityInWindowChargedFrom: o.cs.utilityInWindowChargedFrom } : {}),
      },
    };
  }

  /** Classe de custo esperada de uma mensagem de saida (linha de outbound_messages) antes do envio. */
  async decide(tx: Tx, m: Row, p: Row, cs: WaCostSettings, now: Date, accountId: string | null, override?: { category?: "service"; isTemplate?: false }): Promise<Decided> {
    const tpl = m.bm_template_id ? await one(tx, sql`select category from wa_bm_templates where id = ${m.bm_template_id}`) : null;
    const isTemplate = !override && Boolean((m.bm_template_id || m.template_id) && m.category !== "service");
    const loaded = await this.load(tx, {
      brandId: m.brand_id, phoneHash: p.phone_hash, category: override?.category ?? m.category, isTemplate: override ? false : isTemplate,
      templateCategory: override ? null : tpl?.category ?? null, now, accountId, cs, needAllowance: cs.freeOnly.enabled,
    });
    const decision = classifyMessageCost(loaded.ctx);
    const pricing = await loadPricing(tx, m.brand_id, { accountId: accountId ?? loaded.conv?.account_id ?? null, bmTemplateId: m.bm_template_id ?? null });
    const rate = pricing ? priceFor(pricing, decision.chargeCategory, p.country ?? null) : null;
    const currency = (pricing?.currency as string | undefined) ?? null;
    return {
      decision, loaded, currency, listPrice: rate, pricing,
      expected: decision.free ? 0 : rate,
      listUsd: rate === null ? null : await toUsd(tx, rate, currency),
    };
  }

  /** Grava o custo esperado da mensagem; alerta a 80% e 100% da franquia de atendimento do numero. */
  async record(tx: Tx, m: Row, p: Row, d: Decided, accountId: string | null, saleUsd: number, cs: WaCostSettings, notifies: (() => void)[]): Promise<void> {
    await tx.execute(sql`
      insert into wa_message_costs (message_id, tenant_id, brand_id, campaign_id, account_id, country, cost_class, reason, charge_category, currency, list_price, expected_cost, unpriced, sale_price_usd)
      values (${m.id}, ${m.tenant_id}, ${m.brand_id}, ${m.campaign_id ?? null}, ${accountId}, ${p.country ?? null}, ${d.decision.klass}, ${d.decision.reason}, ${d.decision.chargeCategory},
              ${d.currency}, ${d.listPrice}, ${d.expected}, ${d.listPrice === null}, ${saleUsd})
      on conflict (message_id) do update set cost_class = excluded.cost_class, reason = excluded.reason, charge_category = excluded.charge_category, account_id = excluded.account_id,
        currency = excluded.currency, list_price = excluded.list_price, expected_cost = excluded.expected_cost, unpriced = excluded.unpriced, sale_price_usd = excluded.sale_price_usd`);
    if (d.decision.klass === "free_service") {
      const used = d.loaded.ctx.serviceFreeUsedThisMonth + 1;
      const a = cs.freeOnly.allowance;
      const level = used === a ? 100 : used === Math.ceil(a * 0.8) ? 80 : null;
      if (level) {
        await this.audit.log(tx, m.tenant_id, null, `wa.free_allowance_${level}`, { type: "wa_account", id: accountId ?? undefined }, { used, allowance: a });
        notifies.push(() => this.realtime.emitManagers(m.tenant_id, m.brand_id, { type: "wa.bm_alert", brandId: m.brand_id, level: level === 100 ? "critical" : "warning", code: `free_allowance_${level}`, accountId, used, allowance: a, reason: `franquia gratis de atendimento em ${level}% (${used}/${a})` }));
      }
    }
  }

  /** Status da Meta com `pricing`: grava o custo REAL. Marketing nunca e rebaixado para utilidade. */
  async recordActual(tx: Tx, messageId: string, pr: MetaPricing, at: Date): Promise<{ row: Row; actualUsd: number | null; category: "marketing" | "utility" | null } | null> {
    const row = await one(tx, sql`select * from wa_message_costs where message_id = ${messageId} for update`);
    if (!row || row.actual_at) return null;
    const pricing = await loadPricing(tx, row.brand_id, { accountId: row.account_id });
    const metaCat = String(pr.category ?? "").toLowerCase();
    let cat: "marketing" | "utility" | null = metaCat === "marketing" || metaCat === "utility" ? metaCat : null;
    if (pr.billable && !cat) cat = row.charge_category;
    // A categoria do modelo e da Meta, mas nunca aceitamos um rebaixamento de marketing para utilidade.
    if (row.charge_category === "marketing" && cat === "utility") cat = "marketing";
    const rate = pr.billable && cat && pricing ? priceFor(pricing, cat, row.country ?? null) : null;
    const actual = !pr.billable ? 0 : rate;
    const mismatch = pr.billable === (Number(row.expected_cost ?? 0) === 0 && row.cost_class.startsWith("free")) || (pr.billable && metaCat !== row.charge_category && (metaCat === "marketing" || metaCat === "utility"));
    await tx.execute(sql`
      update wa_message_costs set actual_cost = ${actual}, pricing_category = ${metaCat}, pricing_billable = ${pr.billable}, pricing_model = ${pr.model ?? null},
             mismatch = ${mismatch}, unpriced = ${pr.billable && rate === null}, actual_at = ${at}, currency = coalesce(${(pricing?.currency as string | undefined) ?? null}, currency)
      where message_id = ${messageId}`);
    return { row, actualUsd: actual === null ? null : await toUsd(tx, actual, (pricing?.currency as string | undefined) ?? row.currency), category: pr.billable ? cat : null };
  }

  /** Anuncio Click-to-WhatsApp / CTA na mensagem recebida: origem da conversa e do jogador; pode abrir a janela de 72h na resposta. */
  async recordReferral(tx: Tx, o: { brandId: string; conversationId: string; playerId: string | null; referral: InboundReferral; at: Date }): Promise<void> {
    const r = o.referral;
    const c = await one(tx, sql`select fep_expires_at from wa_conversations where id = ${o.conversationId}`);
    const open = c?.fep_expires_at && new Date(c.fep_expires_at).getTime() > o.at.getTime();
    await tx.execute(sql`
      update wa_conversations set ctwa_clid = coalesce(${r.ctwaClid}, ctwa_clid), ad_id = coalesce(${r.sourceId}, ad_id), ad_campaign_id = coalesce(${r.campaignId ?? null}, ad_campaign_id),
             ad_source_type = coalesce(${r.sourceType}, ad_source_type), ad_headline = coalesce(${r.headline}, ad_headline),
             fep_referral_at = case when ${!!open} then fep_referral_at else ${o.at} end
      where id = ${o.conversationId}`);
    if (o.playerId) {
      await tx.execute(sql`
        update players set ctwa_clid = ${r.ctwaClid}, ad_id = ${r.sourceId}, ad_campaign_id = ${r.campaignId ?? null}, ad_source_type = ${r.sourceType}, ad_origin_at = ${o.at}
        where id = ${o.playerId} and ad_origin_at is null`);
    }
  }

  /** A empresa respondeu: se o anuncio chegou ha ate 24h e a janela ainda nao abriu, ela abre (72h a partir da resposta). */
  async openFepOnReply(tx: Tx, brandId: string, phoneHash: string, at: Date): Promise<boolean> {
    const r = await one(tx, sql`
      update wa_conversations set fep_opened_at = ${at}, fep_expires_at = ${new Date(at.getTime() + FEP_WINDOW_HOURS * HOUR)}
      where brand_id = ${brandId} and phone_hash = ${phoneHash} and fep_referral_at is not null
        and ${at} >= fep_referral_at and ${at} <= fep_referral_at + ${FEP_REPLY_DEADLINE_HOURS + " hours"}::interval
        and (fep_opened_at is null or fep_opened_at < fep_referral_at)
      returning id`);
    return !!r;
  }

  /** Janelas e origem de uma conversa/jogador (painel). */
  async windowsOfPlayer(tx: Tx, brandId: string, playerId: string, now: Date) {
    const p = await one(tx, sql`select id, phone_hash, ctwa_clid, ad_id, ad_campaign_id, ad_source_type, ad_origin_at from players where id = ${playerId} and brand_id = ${brandId}`);
    if (!p) return null;
    const c = p.phone_hash ? await one(tx, sql`select * from wa_conversations where brand_id = ${brandId} and phone_hash = ${p.phone_hash}`) : undefined;
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
    const svc = c?.window_inbound_at ? new Date(new Date(c.window_inbound_at).getTime() + SERVICE_WINDOW_HOURS * HOUR) : null;
    const fep = c?.fep_expires_at ? new Date(c.fep_expires_at) : null;
    return {
      accountId: c?.account_id ?? null,
      service: { openedAt: iso(c?.window_inbound_at), expiresAt: iso(svc), open: !!svc && svc > now },
      freeEntryPoint: { referralAt: iso(c?.fep_referral_at), openedAt: iso(c?.fep_opened_at), expiresAt: iso(fep), open: !!fep && fep > now },
      origin: { ctwaClid: c?.ctwa_clid ?? p.ctwa_clid ?? null, adId: c?.ad_id ?? p.ad_id ?? null, adCampaignId: c?.ad_campaign_id ?? p.ad_campaign_id ?? null, sourceType: c?.ad_source_type ?? p.ad_source_type ?? null, firstTouchAt: iso(p.ad_origin_at) },
    };
  }

  /**
   * "So marketing com retorno esperado": bloqueia a mensagem PAGA cujo valor esperado (maior entre receita em risco e ticket medio)
   * nao supera custo x fator. Gratis passa sempre; sem preco configurado nao da para julgar e passa.
   */
  async returnGate(tx: Tx, o: {
    brandId: string; tenantId: string; p: Row; smart: SmartOptions | null | undefined; settings: unknown; now: Date;
    category: "marketing" | "utility"; bmTemplateId?: string | null; templateCategory?: string | null; accountId?: string | null; pricing?: Row | null;
  }): Promise<{ block: boolean; costUsd: number | null; expectedValueUsd: number | null; free: boolean; klass: string; listPrice: number | null; currency: string | null; chargeCategory: string }> {
    const cs = costSettingsOf(o.settings);
    const loaded = await this.load(tx, { brandId: o.brandId, phoneHash: o.p.phone_hash, category: o.category, isTemplate: true, templateCategory: o.templateCategory ?? null, now: o.now, accountId: o.accountId ?? null, cs });
    const d = classifyMessageCost(loaded.ctx);
    const pricing = o.pricing ?? (await loadPricing(tx, o.brandId, { accountId: o.accountId ?? null, bmTemplateId: o.bmTemplateId ?? null }));
    const rate = pricing ? priceFor(pricing, d.chargeCategory, o.p.country ?? null) : null;
    const currency = (pricing?.currency as string | undefined) ?? null;
    const base = { free: d.free, klass: d.klass, listPrice: rate, currency, chargeCategory: d.chargeCategory };
    if (!o.smart?.onlyExpectedReturn?.enabled || d.free || rate === null) return { block: false, costUsd: rate === null ? null : null, expectedValueUsd: null, ...base };
    const costUsd = await toUsd(tx, rate, currency);
    const t = await one(tx, sql`select base_currency from tenants where id = ${o.tenantId}`);
    let ticket = Number(o.p.deposit_count) > 0 ? Number(o.p.total_deposited_base) / Number(o.p.deposit_count) : 0;
    if (!(ticket > 0)) {
      const avg = await one(tx, sql`select coalesce(sum(total_deposited_base) / nullif(sum(deposit_count), 0), 0)::float8 as v from players where brand_id = ${o.brandId} and deposit_count > 0`);
      ticket = Number(avg?.v ?? 0);
    }
    const evBase = Math.max(Number(o.p.revenue_at_risk_base ?? 0), ticket);
    const evUsd = await toUsd(tx, evBase, t?.base_currency ?? "USD");
    if (costUsd === null || evUsd === null) return { block: false, costUsd, expectedValueUsd: evUsd, ...base };
    const factor = o.smart.onlyExpectedReturn.factor ?? cs.returnFactor;
    return { block: !expectedReturnOk({ expectedValueUsd: evUsd, costUsd, factor }), costUsd: round6(costUsd), expectedValueUsd: round6(evUsd), ...base };
  }

  /** Mensagem paga que nao foi enviada por falta de retorno esperado: guarda o custo evitado (a economia do relatorio). */
  async recordSkipped(tx: Tx, o: { tenantId: string; brandId: string; campaignId: string | null; messageId: string; country: string | null; gate: { klass: string; chargeCategory: string; listPrice: number | null; currency: string | null } }): Promise<void> {
    const c = await one(tx, sql`select p.country from outbound_messages m join players p on p.id = m.player_id where m.id = ${o.messageId}`);
    await tx.execute(sql`
      insert into wa_message_costs (message_id, tenant_id, brand_id, campaign_id, country, cost_class, reason, charge_category, currency, list_price, expected_cost, unpriced)
      values (${o.messageId}, ${o.tenantId}, ${o.brandId}, ${o.campaignId}, ${c?.country ?? o.country}, ${o.gate.klass}, 'sem_retorno_esperado', ${o.gate.chargeCategory}, ${o.gate.currency}, ${o.gate.listPrice}, 0, false)
      on conflict (message_id) do nothing`);
  }

  /** Relatorio de custo de uma campanha: estimado, esperado, real, gratis, economia. */
  async campaignReport(tx: Tx, campaign: Row) {
    const r = await one(tx, sql`
      select count(*) filter (where reason <> 'sem_retorno_esperado')::int as messages,
             count(*) filter (where reason <> 'sem_retorno_esperado' and cost_class like 'free%')::int as free,
             count(*) filter (where reason <> 'sem_retorno_esperado' and cost_class not like 'free%')::int as paid,
             coalesce(sum(expected_cost) filter (where reason <> 'sem_retorno_esperado'), 0)::float8 as expected,
             coalesce(sum(actual_cost), 0)::float8 as actual,
             count(actual_at)::int as priced,
             coalesce(sum(list_price) filter (where cost_class like 'free%'), 0)::float8 as free_savings,
             count(*) filter (where reason = 'sem_retorno_esperado')::int as skipped_by_return,
             coalesce(sum(list_price) filter (where reason = 'sem_retorno_esperado'), 0)::float8 as avoided_by_return,
             count(*) filter (where mismatch)::int as mismatches,
             coalesce(sum(sale_price_usd), 0)::float8 as charged_usd
      from wa_message_costs where campaign_id = ${campaign.id}`);
    const byClass = await rows(tx, sql`select cost_class, count(*)::int as n from wa_message_costs where campaign_id = ${campaign.id} and reason <> 'sem_retorno_esperado' group by 1`);
    const est = campaign.estimate as { total?: number; currency?: string | null } | null;
    const cur = est?.currency ?? (await one(tx, sql`select currency from wa_message_costs where campaign_id = ${campaign.id} and currency is not null limit 1`))?.currency ?? null;
    const n = (v: number) => Math.round(v * 1e4) / 1e4;
    return {
      campaignId: campaign.id, currency: cur,
      estimatedCost: est?.total ?? null,
      expectedCost: n(r!.expected), actualCost: n(r!.actual), actualMessagesPriced: r!.priced,
      messages: r!.messages, freeMessages: r!.free, paidMessages: r!.paid,
      byClass: Object.fromEntries(byClass.map((b) => [b.cost_class, b.n])),
      savings: { freeWindows: n(r!.free_savings), skippedByExpectedReturn: n(r!.avoided_by_return), total: n(r!.free_savings + r!.avoided_by_return) },
      skippedByExpectedReturn: r!.skipped_by_return, categoryMismatches: r!.mismatches, chargedToWalletUsd: n(r!.charged_usd),
    };
  }
}
