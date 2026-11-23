import { HttpStatus, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { round6, resalePrice, type ResalePricing, type SessionUser } from "@crm/shared";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { ApiException, forbidden } from "../common/http.js";
import { config } from "../config.js";

const rateMap = z.record(z.string().regex(/^(\*|[A-Z]{2})$/), z.number().min(0).max(1000));
export const walletConfigSchema = z.object({
  enabled: z.boolean(),
  /** Preco de venda = custo Meta x multiplicador (pode ser < 1). */
  multiplier: z.number().min(0).max(100),
  /** Preco fixo (USD por mensagem) por categoria e pais; sobrepoe o multiplicador. */
  fixed: z.object({ marketing: rateMap.optional(), utility: rateMap.optional() }).optional(),
  lowBalanceUsd: z.number().min(0).max(1_000_000),
}).partial();
export const walletTopupSchema = z.object({ amountUsd: z.number().positive().max(1_000_000), note: z.string().trim().max(300).optional() });

export interface WalletRow { enabled: boolean; balanceUsd: number; pricing: ResalePricing; lowBalanceUsd: number; low: boolean }

const view = (w: Row): WalletRow => ({
  enabled: !!w.enabled, balanceUsd: Number(w.balance_usd), pricing: { multiplier: 1, ...(w.pricing ?? {}) } as ResalePricing,
  lowBalanceUsd: Number(w.low_balance_usd), low: Number(w.balance_usd) <= Number(w.low_balance_usd),
});

@Injectable()
export class WalletService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly realtime: RealtimeService) {}

  /** Falha fechada: so o dono do tenant vendedor (WALLET_VENDOR_TENANT_ID) mexe no dinheiro; sem a variavel, ninguem. */
  assertAdmin(user: SessionUser): void {
    const vendor = config.walletVendorTenantId;
    if (!vendor || user.role !== "owner" || vendor !== user.tenantId) throw forbidden("so o vendedor da instancia");
  }

  /** Recarga/config: vendedor, nunca na propria carteira (V11-1). */
  private assertCanManage(user: SessionUser, target: string): void {
    this.assertAdmin(user);
    if (target === user.tenantId) throw forbidden("o vendedor nao altera a propria carteira");
  }

  async get(tx: Tx, tenantId: string): Promise<Row | undefined> {
    return one(tx, sql`select * from wa_wallets where tenant_id = ${tenantId}`);
  }

  private async ensure(tx: Tx, tenantId: string): Promise<Row> {
    await tx.execute(sql`insert into wa_wallets (tenant_id) values (${tenantId}) on conflict do nothing`);
    return (await this.get(tx, tenantId))!;
  }

  async state(tenantId: string): Promise<WalletRow> {
    return this.db.withTenant(tenantId, async (tx) => view((await this.get(tx, tenantId)) ?? { enabled: false, balance_usd: 0, pricing: {}, low_balance_usd: 5 }));
  }

  async configure(user: SessionUser, tenantId: string, b: z.infer<typeof walletConfigSchema>, ip?: string): Promise<WalletRow> {
    this.assertCanManage(user, tenantId);
    return this.db.withTenant(tenantId, async (tx) => {
      const w = await this.ensure(tx, tenantId);
      const pr = { ...(w.pricing ?? {}), ...(b.multiplier !== undefined ? { multiplier: b.multiplier } : {}), ...(b.fixed !== undefined ? { fixed: b.fixed } : {}) };
      const r = await one(tx, sql`
        update wa_wallets set enabled = ${b.enabled ?? w.enabled}, pricing = ${JSON.stringify(pr)}::jsonb, low_balance_usd = ${b.lowBalanceUsd ?? w.low_balance_usd},
               low_alerted_at = null, updated_at = now() where tenant_id = ${tenantId} returning *`);
      await this.audit.log(tx, tenantId, user, "wallet.config", { type: "tenant", id: tenantId }, { target: tenantId, enabled: r!.enabled, pricing: pr, lowBalanceUsd: Number(r!.low_balance_usd) }, ip);
      return view(r!);
    });
  }

  async topup(user: SessionUser, tenantId: string, b: z.infer<typeof walletTopupSchema>, ip?: string) {
    this.assertCanManage(user, tenantId);
    return this.db.withTenant(tenantId, async (tx) => {
      await this.ensure(tx, tenantId);
      const w = await one(tx, sql`update wa_wallets set balance_usd = balance_usd + ${b.amountUsd}, low_alerted_at = case when balance_usd + ${b.amountUsd} > low_balance_usd then null else low_alerted_at end, updated_at = now()
                                   where tenant_id = ${tenantId} returning *`);
      const l = await one(tx, sql`
        insert into wa_wallet_ledger (tenant_id, kind, amount_usd, balance_after_usd, note, by_user, by_name)
        values (${tenantId}, 'topup', ${b.amountUsd}, ${w!.balance_usd}, ${b.note ?? null}, ${user.id}, ${user.name}) returning id`);
      await this.audit.log(tx, tenantId, user, "wallet.topup", { type: "tenant", id: tenantId }, { target: tenantId, amountUsd: b.amountUsd, balanceAfterUsd: Number(w!.balance_usd), ledgerId: l!.id, note: b.note ?? null }, ip);
      return { balanceUsd: Number(w!.balance_usd), ledgerId: l!.id };
    });
  }

  async ledger(tenantId: string, limit = 100, before?: string) {
    return this.db.withTenant(tenantId, async (tx) => {
      const r = await rows(tx, sql`
        select * from wa_wallet_ledger where tenant_id = ${tenantId} ${before ? sql`and created_at < ${new Date(before)}` : sql``} order by created_at desc, id limit ${Math.min(Math.max(limit, 1), 500)}`);
      return r.map((x) => ({
        id: x.id, kind: x.kind, amountUsd: Number(x.amount_usd), balanceAfterUsd: Number(x.balance_after_usd), messageId: x.message_id, campaignId: x.campaign_id,
        category: x.category, country: x.country, costClass: x.cost_class, metaCostUsd: x.meta_cost_usd === null ? null : Number(x.meta_cost_usd), note: x.note, by: x.by_name, at: new Date(x.created_at).toISOString(),
      }));
    });
  }

  /** Preco de venda de uma mensagem (null = sem preco: sem custo Meta conhecido e sem preco fixo). */
  price(w: Row, o: { free: boolean; category: "marketing" | "utility"; country: string | null; metaCostUsd: number | null }): number | null {
    return resalePrice({ multiplier: 1, ...(w.pricing ?? {}) } as ResalePricing, o);
  }

  /** Debita (atomico, nunca negativo). ok=false: saldo insuficiente. Idempotente por mensagem. */
  async debit(tx: Tx, w: Row, m: Row, amountUsd: number, meta: { category: string; country: string | null; costClass: string; metaCostUsd: number | null }, notifies: (() => void)[]): Promise<{ ok: boolean; balance: number }> {
    if (amountUsd <= 0) return { ok: true, balance: Number(w.balance_usd) };
    if (await one(tx, sql`select 1 from wa_wallet_ledger where message_id = ${m.id} and kind = 'debit'`)) return { ok: true, balance: Number(w.balance_usd) };
    const r = await one(tx, sql`update wa_wallets set balance_usd = balance_usd - ${amountUsd}, updated_at = now() where tenant_id = ${m.tenant_id} and balance_usd >= ${amountUsd} returning *`);
    if (!r) return { ok: false, balance: Number(w.balance_usd) };
    await tx.execute(sql`
      insert into wa_wallet_ledger (tenant_id, kind, amount_usd, balance_after_usd, message_id, campaign_id, category, country, cost_class, meta_cost_usd)
      values (${m.tenant_id}, 'debit', ${-amountUsd}, ${r.balance_usd}, ${m.id}, ${m.campaign_id ?? null}, ${meta.category}, ${meta.country}, ${meta.costClass}, ${meta.metaCostUsd})`);
    if (Number(r.balance_usd) <= Number(r.low_balance_usd) && !r.low_alerted_at) {
      await tx.execute(sql`update wa_wallets set low_alerted_at = now() where tenant_id = ${m.tenant_id}`);
      await this.audit.log(tx, m.tenant_id, null, "wallet.low_balance", { type: "tenant", id: m.tenant_id }, { balanceUsd: Number(r.balance_usd), thresholdUsd: Number(r.low_balance_usd) });
      notifies.push(() => this.realtime.emitAdmins(m.tenant_id, { type: "audit.alert", action: "wallet.low_balance", by: "carteira", at: new Date().toISOString() }));
    }
    return { ok: true, balance: Number(r.balance_usd) };
  }

  /** Mensagem que nao saiu (falhou/bloqueada/expirada): devolve o debito (uma vez). */
  async refund(tx: Tx, tenantId: string, messageId: string, why: string): Promise<number> {
    const d = await one(tx, sql`select * from wa_wallet_ledger where message_id = ${messageId} and kind = 'debit'`);
    if (!d || (await one(tx, sql`select 1 from wa_wallet_ledger where message_id = ${messageId} and kind = 'refund'`))) return 0;
    const amount = -Number(d.amount_usd);
    const w = await one(tx, sql`update wa_wallets set balance_usd = balance_usd + ${amount}, low_alerted_at = case when balance_usd + ${amount} > low_balance_usd then null else low_alerted_at end, updated_at = now() where tenant_id = ${tenantId} returning balance_usd`);
    await tx.execute(sql`
      insert into wa_wallet_ledger (tenant_id, kind, amount_usd, balance_after_usd, message_id, campaign_id, category, country, cost_class, note)
      values (${tenantId}, 'refund', ${amount}, ${w!.balance_usd}, ${messageId}, ${d.campaign_id}, ${d.category}, ${d.country}, ${d.cost_class}, ${why})`);
    await tx.execute(sql`update wa_message_costs set sale_price_usd = 0 where message_id = ${messageId}`);
    await this.audit.log(tx, tenantId, null, "wallet.refund", { type: "message", id: messageId }, { amountUsd: amount, why });
    return amount;
  }

  /** Custo real da Meta divergiu do esperado: ajusta o debito (credito ou debito extra) para o preco de venda do custo real. */
  async adjust(tx: Tx, tenantId: string, messageId: string, newSale: number | null): Promise<void> {
    if (newSale === null) return;
    const d = await one(tx, sql`select * from wa_wallet_ledger where message_id = ${messageId} and kind = 'debit'`);
    if (!d) return;
    const diff = round6(-Number(d.amount_usd) - newSale); // > 0: devolve
    if (Math.abs(diff) < 0.000001) return;
    const cur = await one(tx, sql`select balance_usd from wa_wallets where tenant_id = ${tenantId} for update`);
    // Debito extra sem saldo: o saldo nunca fica negativo, mas a diferenca nao pago e registrada no extrato como divida (V11-9).
    const applied = diff < 0 ? Math.max(diff, -Number(cur?.balance_usd ?? 0)) : diff;
    const unpaid = round6(diff - applied);
    const w = await one(tx, sql`update wa_wallets set balance_usd = balance_usd + ${applied}, updated_at = now() where tenant_id = ${tenantId} returning balance_usd`);
    await tx.execute(sql`
      insert into wa_wallet_ledger (tenant_id, kind, amount_usd, balance_after_usd, message_id, campaign_id, category, country, cost_class, note)
      values (${tenantId}, 'adjust', ${applied}, ${w!.balance_usd}, ${messageId}, ${d.campaign_id}, ${d.category}, ${d.country}, ${d.cost_class}, 'custo real da Meta')`);
    if (unpaid < 0) {
      await tx.execute(sql`
        insert into wa_wallet_ledger (tenant_id, kind, amount_usd, balance_after_usd, message_id, campaign_id, category, country, cost_class, note)
        values (${tenantId}, 'adjust', ${unpaid}, ${w!.balance_usd}, ${messageId}, ${d.campaign_id}, ${d.category}, ${d.country}, ${d.cost_class}, 'debito extra sem saldo (divida)')`);
    }
    await tx.execute(sql`update wa_message_costs set sale_price_usd = ${newSale} where message_id = ${messageId}`);
    await this.audit.log(tx, tenantId, null, "wallet.adjust", { type: "message", id: messageId }, { diffUsd: diff });
  }
}

export const walletBlocked = (code: string, msg: string) => new ApiException(HttpStatus.CONFLICT, code, msg);
