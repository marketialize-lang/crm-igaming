import { Injectable, Logger } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { ALL_PERMISSIONS } from "../auth/permissions.js";
import { FinanceService, SOURCES } from "./finance.service.js";
import { addDays, addPeriods, convert, lastDayOf, periodOf, toCents } from "./fin-math.js";

type Outcome = "created" | "updated" | "same" | "closed" | "skipped" | "missing_fx";
export type SourceName = (typeof SOURCES)[number];
export type SyncResult = Record<string, { created: number; updated: number; same: number; closed: number; skipped: number; missingFx: number }>;
const blank = () => ({ created: 0, updated: 0, same: 0, closed: 0, skipped: 0, missingFx: 0 });

interface AutoEntry {
  source: string; key: string; direction: "in" | "out"; description: string; categoryKey: string; brandId?: string | null; country?: string | null;
  currency: string; amount: number; competenceDate: string; dueDate?: string | null; cash: boolean; ref: Record<string, unknown>; revive?: boolean;
}

/** Lancamentos automaticos: idempotentes (chave da origem), rastreaveis (source_ref) e cada fonte pode ser desligada em Configuracoes. */
@Injectable()
export class FinanceAutoService {
  private readonly log = new Logger("Finance");
  private lastDaily = 0;
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly fin: FinanceService, private readonly moduleRef: ModuleRef) {}

  private async upsert(tx: Tx, tenantId: string, base: string, closed: Set<string>, e: AutoEntry): Promise<Outcome> {
    const amount = Math.round(Math.abs(e.amount) * 100) / 100;
    const cat = await one(tx, sql`select id from fin_categories where system_key = ${e.categoryKey} and active`);
    const ex = await one(tx, sql`select id, status, amount::text as amount, direction, category_id, to_char(competence_date,'YYYY-MM-DD') as comp_s, paid_amount::text as paid_amount from fin_entries where source_key = ${e.key} for update`);
    if (!cat || (amount <= 0 && !ex)) return "skipped";
    if (closed.has(periodOf(e.competenceDate)) || (ex && closed.has(periodOf(ex.comp_s)))) return "closed";
    let rate: number;
    try { rate = await this.fin.rate(tx, base, e.currency, e.competenceDate); } catch { return "missing_fx"; }
    const amountBase = convert(amount, rate);
    if (!ex) {
      await tx.execute(sql`insert into fin_entries (tenant_id, direction, description, category_id, brand_id, country, currency, amount, fx_rate, amount_base, competence_date, due_date, cash, source, source_key, source_ref)
        values (${tenantId}, ${e.direction}, ${e.description}, ${cat.id}, ${e.brandId ?? null}, ${e.country || null}, ${e.currency}, ${amount}, ${rate}, ${amountBase}, ${e.competenceDate}::date,
          ${e.dueDate ?? null}::date, ${e.cash}, ${e.source}, ${e.key}, ${JSON.stringify(e.ref)}::jsonb)`);
      return "created";
    }
    if (ex.status === "canceled" && !e.revive) return "same";
    const same = ex.status !== "canceled" && toCents(ex.amount) === toCents(amount) && ex.direction === e.direction;
    if (same) return "same";
    if (amount <= 0) {
      if (toCents(ex.paid_amount) > 0) return "same";
      await tx.execute(sql`update fin_entries set status = 'canceled', updated_at = now() where id = ${ex.id}`);
      return "updated";
    }
    if (toCents(ex.paid_amount) > toCents(amount)) return "same"; // ja pago acima do novo valor: nao mexe
    await tx.execute(sql`update fin_entries set direction = ${e.direction}, amount = ${amount}, fx_rate = ${rate}, amount_base = ${amountBase}, description = ${e.description}, source_ref = ${JSON.stringify(e.ref)}::jsonb,
      status = case when paid_amount >= ${amount} then 'paid' else 'open' end, updated_at = now() where id = ${ex.id}`);
    return "updated";
  }

  // ------------------------------------------------------------------ fontes
  /** Resultado de jogo diario (Lucro real): GGR, royalty, taxas de pagamento, imposto e bonus, por casa/pais/dia. So competencia (fora do caixa). */
  private async game(tx: Tx, tenantId: string, base: string, closed: Set<string>, from: string, to: string, out: ReturnType<typeof blank>) {
    const r = await rows(tx, sql`select brand_id, country, currency, to_char(date,'YYYY-MM-DD') as d, sum(ggr)::text as ggr, sum(royalty_cost)::text as royalty, sum(payment_fees)::text as fees, sum(tax)::text as tax, sum(bonus_cost)::text as bonus
      from player_profit_daily where date between ${from}::date and ${to}::date group by brand_id, country, currency, date`);
    const items: [string, string, string, "revenue" | "cost"][] = [["ggr", "game_ggr", "GGR", "revenue"], ["royalty", "game_royalty", "Royalties", "cost"], ["fees", "game_payment_fees", "Taxas de pagamento", "cost"],
      ["tax", "game_tax", "Imposto sobre jogo", "cost"], ["bonus", "game_bonus", "Bonus", "cost"]];
    for (const x of r) {
      for (const [col, ckey, label, kind] of items) {
        const v = Number(x[col]);
        const res = await this.upsert(tx, tenantId, base, closed, {
          source: "game", key: `game:${x.brand_id}:${x.country || "-"}:${x.d}:${col}`, direction: (kind === "revenue") === (v >= 0) ? "in" : "out", description: `${label} ${x.d}`, categoryKey: ckey,
          brandId: x.brand_id, country: x.country, currency: x.currency, amount: v, competenceDate: x.d, cash: false, ref: { table: "player_profit_daily", brandId: x.brand_id, country: x.country, date: x.d, item: col },
        });
        this.count(out, res);
      }
    }
    // complemento do minimo mensal garantido de imposto (meses ja encerrados)
    const today = this.fin.today();
    const fixed = await rows(tx, sql`select brand_id, country, currency, month, tax_minimum_topup::text as v from profit_fixed_monthly where month >= ${from.slice(0, 7)} and month <= ${to.slice(0, 7)}`);
    for (const x of fixed) {
      const d = lastDayOf(x.month);
      if (d >= today || Number(x.v) <= 0) continue;
      this.count(out, await this.upsert(tx, tenantId, base, closed, { source: "game", key: `game:${x.brand_id}:${x.country || "-"}:${x.month}:taxmin`, direction: "out", description: `Complemento do imposto minimo ${x.month}`,
        categoryKey: "game_tax", brandId: x.brand_id, country: x.country, currency: x.currency, amount: Number(x.v), competenceDate: d, cash: false, ref: { table: "profit_fixed_monthly", brandId: x.brand_id, country: x.country, month: x.month } }));
    }
  }

  /** Folha fechada: consome eventos payroll_closed / payroll_reopened de hr_events (consumed_at). Evento que nao pode ser aplicado (periodo financeiro fechado) fica pendente. */
  private async payroll(tx: Tx, tenantId: string, base: string, closed: Set<string>, cfg: Awaited<ReturnType<FinanceService["config"]>>, out: ReturnType<typeof blank>) {
    const evs = await rows(tx, sql`select id, type, payload from hr_events where consumed_at is null order by id`);
    for (const ev of evs) {
      const p = ev.payload as { payrollId: string; period: string; revision: number; expenses?: { employeeId: string; brandId: string | null; currency: string; amountBase: string }[]; baseCurrency?: string };
      let blocked = false;
      if (ev.type === "payroll_closed") {
        const names = new Map((await rows(tx, sql`select id::text as id, name from hr_employees`)).map((e) => [e.id as string, e.name as string]));
        for (const x of p.expenses ?? []) {
          const comp = lastDayOf(p.period);
          const res = await this.upsert(tx, tenantId, base, closed, {
            source: "payroll", key: `payroll:${p.payrollId}:${x.employeeId}`, direction: "out", description: `Folha ${p.period} · ${names.get(x.employeeId) ?? x.employeeId}`, categoryKey: "payroll", brandId: x.brandId,
            currency: p.baseCurrency ?? base, amount: Number(x.amountBase), competenceDate: comp, dueDate: addDays(comp, cfg.payrollDueDays), cash: true, revive: true,
            ref: { payrollId: p.payrollId, period: p.period, revision: p.revision, employeeId: x.employeeId, eventId: Number(ev.id) },
          });
          this.count(out, res);
          if (res === "closed") blocked = true;
        }
      } else if (ev.type === "payroll_reopened") {
        const list = await rows(tx, sql`select id, paid_amount::text as paid_amount, to_char(competence_date,'YYYY-MM-DD') as comp_s from fin_entries where source = 'payroll' and source_ref->>'payrollId' = ${p.payrollId} and status <> 'canceled'`);
        for (const e of list) {
          if (closed.has(periodOf(e.comp_s))) { blocked = true; out.closed++; continue; }
          if (toCents(e.paid_amount) > 0) { out.skipped++; continue; } // ja houve baixa: o financeiro decide (estornar a baixa e cancelar)
          await tx.execute(sql`update fin_entries set status = 'canceled', updated_at = now() where id = ${e.id}`);
          out.updated++;
        }
      }
      if (!blocked) await tx.execute(sql`update hr_events set consumed_at = now() where id = ${ev.id}`);
    }
  }

  /** Extratos de influenciadores: aprovado -> conta a pagar aberta; pago -> baixa na data do pagamento. */
  private async influencers(tx: Tx, tenantId: string, base: string, closed: Set<string>, cfg: Awaited<ReturnType<FinanceService["config"]>>, out: ReturnType<typeof blank>) {
    const r = await rows(tx, sql`select s.id, s.brand_id, s.period, s.number, s.currency, s.total::text as total, s.status, s.paid_at, i.name, i.country, i.id as influencer_id
      from commission_statements s join influencers i on i.id = s.influencer_id where s.status in ('aprovado','pago')`);
    for (const s of r) {
      const comp = lastDayOf(s.period);
      const res = await this.upsert(tx, tenantId, base, closed, {
        source: "influencer", key: `influencer:${s.id}`, direction: "out", description: `Comissão ${s.number} · ${s.name}`, categoryKey: "influencers", brandId: s.brand_id, country: s.country,
        currency: s.currency, amount: Number(s.total), competenceDate: comp, dueDate: addDays(comp, cfg.influencerDueDays), cash: true, ref: { statementId: s.id, influencerId: s.influencer_id, period: s.period, number: s.number },
      });
      this.count(out, res);
      if (s.status === "pago") {
        const e = await one(tx, sql`select id, status, amount::text as amount, paid_amount::text as paid_amount from fin_entries where source_key = ${`influencer:${s.id}`}`);
        if (e && e.status === "open" && toCents(e.paid_amount) < toCents(e.amount)) {
          const paidOn = s.paid_at instanceof Date ? s.paid_at.toISOString().slice(0, 10) : this.fin.today();
          try { await this.fin.settleTx(tx, null, e.id, { paidOn }, undefined, tenantId); out.updated++; } catch { out.closed++; }
        }
      }
    }
  }

  /** 提成 (comissao da equipe): meses ja encerrados. Desligado por padrao: o 提成 de quem tem funcionario vinculado ja entra na folha. */
  private async team(tx: Tx, tenantId: string, base: string, closed: Set<string>, cfg: Awaited<ReturnType<FinanceService["config"]>>, out: ReturnType<typeof blank>) {
    const { TeamCommissionService } = await import("../money/team-commission.service.js");
    const svc = this.moduleRef.get(TeamCommissionService, { strict: false });
    if (!svc) return;
    const owner = await one(tx, sql`select id, name from users where role in ('owner','admin') order by role, created_at limit 1`);
    if (!owner) return;
    const sys = { id: owner.id, tenantId, name: owner.name, email: "", role: "owner", permissions: ALL_PERMISSIONS, locale: "pt-BR", brandIds: "all", baseCurrency: base } as unknown as SessionUser;
    const cur = this.fin.today().slice(0, 7);
    for (const period of [addPeriods(cur, -2), addPeriods(cur, -1)]) {
      let res;
      try { res = await svc.period(sys, { period }); } catch (e) { this.log.warn(`提成 ${period}: ${(e as Error).message}`); out.missingFx++; continue; }
      const comp = lastDayOf(period);
      for (const it of res.items) {
        if (it.valor === null || it.valor === undefined) continue;
        this.count(out, await this.upsert(tx, tenantId, base, closed, {
          source: "team", key: `team:${period}:${it.agent.id}`, direction: "out", description: `提成 ${period} · ${it.agent.name ?? it.agent.id}`, categoryKey: "team_commission", currency: res.currency,
          amount: Number(it.valor), competenceDate: comp, dueDate: addDays(comp, cfg.payrollDueDays), cash: true, ref: { period, agentId: it.agent.id, teamId: it.team?.id ?? null },
        }));
      }
    }
  }

  /** Custos de mensagens: carteira WhatsApp BM (debitos liquidos por dia, em USD) e SMS (custo por casa/dia). Pre-pagos: so competencia. */
  private async messages(tx: Tx, tenantId: string, base: string, closed: Set<string>, from: string, to: string, out: ReturnType<typeof blank>) {
    const bm = await rows(tx, sql`select to_char(created_at at time zone 'UTC','YYYY-MM-DD') as d, (-sum(amount_usd))::text as v from wa_wallet_ledger
      where kind in ('debit','refund') and created_at >= ${from}::date and created_at < (${to}::date + 1) group by 1`);
    for (const x of bm) {
      this.count(out, await this.upsert(tx, tenantId, base, closed, { source: "messages", key: `messages:bm:${x.d}`, direction: Number(x.v) >= 0 ? "out" : "in", description: `WhatsApp BM ${x.d}`, categoryKey: "messages",
        currency: "USD", amount: Number(x.v), competenceDate: x.d, cash: false, ref: { table: "wa_wallet_ledger", date: x.d, channel: "bm" } }));
    }
    const sms = await rows(tx, sql`select brand_id, currency, to_char(sent_at at time zone 'UTC','YYYY-MM-DD') as d, sum(cost)::text as v from channel_messages
      where channel = 'sms' and sent_at is not null and cost > 0 and sent_at >= ${from}::date and sent_at < (${to}::date + 1) group by 1, 2, 3`);
    for (const x of sms) {
      this.count(out, await this.upsert(tx, tenantId, base, closed, { source: "messages", key: `messages:sms:${x.brand_id}:${x.currency}:${x.d}`, direction: "out", description: `SMS ${x.d}`, categoryKey: "messages", brandId: x.brand_id,
        currency: x.currency ?? "USD", amount: Number(x.v), competenceDate: x.d, cash: false, ref: { table: "channel_messages", brandId: x.brand_id, date: x.d, channel: "sms" } }));
    }
  }

  private count(out: ReturnType<typeof blank>, r: Outcome) {
    if (r === "missing_fx") out.missingFx++; else out[r]++;
  }

  /** Sincroniza as fontes ligadas (idempotente: repetir nao duplica). */
  async sync(tenantId: string, opts: { from?: string; to?: string; user?: Pick<SessionUser, "id" | "name"> | null; ip?: string; sources?: SourceName[] } = {}): Promise<SyncResult> {
    const today = this.fin.today();
    const to = opts.to ?? addDays(today, -1);
    const from = opts.from ?? addDays(to, -45);
    return this.db.withTenant(tenantId, async (tx) => {
      await this.fin.ensureDefaults(tx, tenantId);
      const cfg = await this.fin.config(tx);
      const base = await this.fin.baseCurrency(tx, tenantId);
      const closed = await this.fin.closedPeriods(tx);
      const res: SyncResult = {};
      for (const s of SOURCES) {
        if (!cfg.sources[s] || (opts.sources && !opts.sources.includes(s))) continue;
        const out = (res[s] = blank());
        if (s === "game") await this.game(tx, tenantId, base, closed, from, to, out);
        else if (s === "payroll") await this.payroll(tx, tenantId, base, closed, cfg, out);
        else if (s === "influencers") await this.influencers(tx, tenantId, base, closed, cfg, out);
        else if (s === "team") await this.team(tx, tenantId, base, closed, cfg, out);
        else await this.messages(tx, tenantId, base, closed, from, to, out);
      }
      const changed = Object.values(res).some((x) => x.created + x.updated > 0);
      if (opts.user || changed) await this.audit.log(tx, tenantId, opts.user ?? null, "finance.sync", { type: "fin_sync" }, { from, to, result: res }, opts.ip);
      return res;
    });
  }

  /** Recorrencias + fontes automaticas dos ultimos dias. No maximo 1x/10 min por processo. */
  async runDaily(force = false): Promise<number> {
    if (!force && Date.now() - this.lastDaily < 600_000) return 0;
    this.lastDaily = Date.now();
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) {
      try {
        await this.db.withTenant(t.id, async (tx) => { await this.fin.ensureDefaults(tx, t.id); await this.fin.generateRecurrences(tx, t.id); });
        await this.sync(t.id);
        n++;
      } catch (e) {
        this.log.warn(`financeiro (${t.id}): ${(e as Error).message}`);
      }
    }
    return n;
  }
}
