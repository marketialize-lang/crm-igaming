import { Injectable, Logger } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Locale, Role, SessionUser } from "@crm/shared";
import { DbService, arr, one, rows } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { MailService } from "../common/mail.service.js";
import { ProfitService } from "./profit.service.js";
import { ROLE_PERMISSIONS } from "../auth/permissions.js";
import { PocketService } from "../pocket/pocket.service.js";
import { badRequest } from "../common/http.js";
import { localDay, localHour, userTimezone } from "../money/common.js";
import { now as clockNow } from "../common/clock.js";
import { unverifiedNumbers } from "../ai/verify-numbers.js";

const LOCALES = ["pt-BR", "en", "zh-CN", "es"] as const;
export const profitReportPreferenceSchema = z.object({
  frequencies: z.array(z.enum(["daily", "weekly", "monthly"])).min(1).max(3),
  channels: z.array(z.enum(["telegram", "whatsapp", "email"])).min(1).max(3),
  locale: z.enum(LOCALES).nullable().optional(), hour: z.number().int().min(0).max(23), enabled: z.boolean().default(true),
}).strict();
type Frequency = "daily" | "weekly" | "monthly";
type Channel = "telegram" | "whatsapp" | "email";
export function reportPeriod(frequency: Frequency, day: string): { from: string; to: string } | null {
  if (frequency === "daily") { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); const p = d.toISOString().slice(0, 10); return { from: p, to: p }; }
  if (frequency === "weekly") {
    const d = new Date(`${day}T00:00:00Z`);
    if (d.getUTCDay() !== 1) return null;
    d.setUTCDate(d.getUTCDate() - 7); const from = d.toISOString().slice(0, 10); d.setUTCDate(d.getUTCDate() + 6); return { from, to: d.toISOString().slice(0, 10) };
  }
  if (day.slice(-2) !== "01") return null;
  const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(0); const to = d.toISOString().slice(0, 10); d.setUTCDate(1); return { from: d.toISOString().slice(0, 10), to };
}

const COPY: Record<Locale, { subject: string; title: string; net: string; gains: string; losses: string; proof: string; agents: string; automations: string; verified: string; unverified: string; none: string }> = {
  "pt-BR": { subject: "Relatório de lucro líquido", title: "Do GGR ao lucro líquido", net: "Lucro líquido", gains: "3 maiores ganhos do período", losses: "3 maiores perdas do período", proof: "Lucro incremental medido pela Prova de lucro", agents: "Atividade dos agentes", automations: "Atividade das automações", verified: "Números conferidos pelo verify-numbers", unverified: "Números que precisam de conferência", none: "Sem atividade registrada" },
  en: { subject: "Net profit report", title: "From GGR to net profit", net: "Net profit", gains: "Top 3 gains in the period", losses: "Top 3 losses in the period", proof: "Incremental profit measured by Profit Proof", agents: "Agent activity", automations: "Automation activity", verified: "Numbers checked by verify-numbers", unverified: "Numbers that need checking", none: "No recorded activity" },
  "zh-CN": { subject: "净利润报告", title: "从 GGR 到净利润", net: "净利润", gains: "本期前三项收益", losses: "本期前三项亏损", proof: "利润验证测得的增量利润", agents: "智能体活动", automations: "自动化活动", verified: "数字已由 verify-numbers 核对", unverified: "需要核对的数字", none: "没有记录的活动" },
  es: { subject: "Informe de ganancia neta", title: "Del GGR a la ganancia neta", net: "Ganancia neta", gains: "3 mayores ganancias del período", losses: "3 mayores pérdidas del período", proof: "Ganancia incremental medida por la Prueba de ganancia", agents: "Actividad de los agentes", automations: "Actividad de las automatizaciones", verified: "Cifras verificadas por verify-numbers", unverified: "Cifras que requieren revisión", none: "Sin actividad registrada" },
};

@Injectable()
export class ProfitReportsService {
  private readonly log = new Logger("ProfitReports");
  private lastTick = 0;
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly profit: ProfitService, private readonly mail: MailService, private readonly moduleRef: ModuleRef) {}

  async preferences(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const p = await one(tx, sql`select frequencies, channels, locale, hour, enabled from profit_report_preferences where user_id=${user.id}`);
      const linked = await rows(tx, sql`select channel from pocket_links where user_id=${user.id} and active`);
      const enabled = await rows(tx, sql`select channel from pocket_channels where enabled`);
      const active = new Set(linked.map((x) => x.channel).filter((c) => enabled.some((e) => e.channel === c)));
      return { frequencies: p?.frequencies ?? ["daily"], channels: p?.channels ?? (active.has("telegram") ? ["telegram"] : ["email"]), locale: p?.locale ?? null, hour: p?.hour ?? 9, enabled: p?.enabled ?? true,
        availableChannels: [...(active.has("telegram") ? ["telegram"] : []), ...(active.has("whatsapp") ? ["whatsapp"] : []), "email"] };
    });
  }

  async savePreferences(user: SessionUser, b: z.infer<typeof profitReportPreferenceSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const linked = await rows(tx, sql`select channel from pocket_links where user_id=${user.id} and active`);
      const configured = await rows(tx, sql`select channel from pocket_channels where enabled`);
      const available = new Set([...linked.map((x) => x.channel).filter((c) => configured.some((x) => x.channel === c)), "email"]);
      if (b.channels.some((c) => !available.has(c))) throw badRequest("vincule e habilite Telegram/WhatsApp antes de selecioná-lo");
      await tx.execute(sql`insert into profit_report_preferences (tenant_id,user_id,frequencies,channels,locale,hour,enabled)
        values (${user.tenantId},${user.id},${arr([...new Set(b.frequencies)])}::text[],${arr([...new Set(b.channels)])}::text[],${b.locale ?? null},${b.hour},${b.enabled})
        on conflict (tenant_id,user_id) do update set frequencies=excluded.frequencies, channels=excluded.channels, locale=excluded.locale, hour=excluded.hour, enabled=excluded.enabled, updated_at=now()`);
      await this.audit.log(tx, user.tenantId, user, "profit.report_preferences", { type: "user", id: user.id }, { frequencies: b.frequencies, channels: b.channels, hour: b.hour, enabled: b.enabled }, ip);
      return { frequencies: b.frequencies, channels: b.channels, locale: b.locale ?? null, hour: b.hour, enabled: b.enabled, availableChannels: [...available] };
    });
  }

  private user(row: Record<string, any>, tenantId: string): SessionUser {
    const role = row.role as Role;
    return { id: row.user_id, tenantId, name: row.name, email: row.email, role, permissions: ROLE_PERMISSIONS[role] as SessionUser["permissions"], locale: row.user_locale as Locale,
      brandIds: row.brand_ids === null ? "all" : row.brand_ids, baseCurrency: row.base_currency ?? "USD" };
  }

  async runDue(force = false): Promise<number> {
    if (!force && Date.now() - this.lastTick < 60_000) return 0;
    this.lastTick = Date.now();
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    const now = clockNow(); let sent = 0;
    for (const tenant of tenants) {
      const prefs = await this.db.withTenant(tenant.id, (tx) => rows(tx, sql`select p.*, u.id as user_id, u.name, u.email, u.locale as user_locale, u.brand_ids, u.role, t.base_currency
        from profit_report_preferences p join users u on u.id=p.user_id join tenants t on t.id=p.tenant_id where p.enabled and u.active`)).catch((e) => { this.log.warn(`preferências (${tenant.id}): ${(e as Error).message}`); return []; });
      for (const p of prefs) {
        try {
          const timezone = await this.db.withTenant(tenant.id, (tx) => userTimezone(tx, p.user_id));
          if (localHour(now, timezone) < Number(p.hour)) continue;
          const day = localDay(now, timezone); const user = this.user(p, tenant.id);
          const locale = (p.locale ?? p.user_locale ?? "pt-BR") as Locale;
          for (const frequency of p.frequencies as Frequency[]) {
            const period = reportPeriod(frequency, day); if (!period) continue;
            const summary = await this.profit.summary(user, { ...period });
            const activity = await this.activity(tenant.id, user, period.from, period.to);
            const text = this.text(locale, period, summary, activity);
            const unverified = unverifiedNumbers(text, { summary, activity, period });
            const reportText = unverified.length ? `${text}\n\n${COPY[locale].unverified}: ${unverified.join(", ")}` : `${text}\n\n${COPY[locale].verified}.`;
            for (const channel of p.channels as Channel[]) {
              const claimed = await this.db.withTenant(tenant.id, async (tx) => one(tx, sql`insert into profit_report_deliveries (tenant_id,preference_id,frequency,channel,period_from,period_to)
                values (${tenant.id},${p.id},${frequency},${channel},${period.from},${period.to}) on conflict do nothing returning id`));
              if (!claimed) continue;
              const ok = await this.send(tenant.id, p, channel, locale, reportText).catch((e) => { this.log.warn(`envio ${channel} (${p.user_id}): ${(e as Error).message}`); return false; });
              if (ok) sent++;
              else await this.db.withTenant(tenant.id, (tx) => tx.execute(sql`delete from profit_report_deliveries where id=${claimed.id}`));
            }
          }
        } catch (e) { this.log.warn(`relatório de lucro (${p.user_id}): ${(e as Error).message}`); }
      }
    }
    return sent;
  }

  private async activity(tenantId: string, user: SessionUser, from: string, to: string) {
    return this.db.withTenant(tenantId, async (tx) => {
      const agents = await rows(tx, sql`select coalesce(v.name, u.fn) as name, count(*)::int as runs, sum(u.cost_usd)::text as cost
        from ai_usage u left join ai_agent_versions v on v.agent_id=u.agent_id and v.version=u.agent_version
        where u.created_at >= ${from}::date and u.created_at < (${to}::date+1) and (u.brand_id is null or u.brand_id = any(${arr(user.brandIds === "all" ? (await rows(tx, sql`select id from brands`)).map((b) => b.id) : user.brandIds)}::uuid[]))
        group by coalesce(v.name,u.fn) order by sum(u.cost_usd) desc limit 30`);
      const automations = await rows(tx, sql`select j.name, r.status, count(*)::int as runs from journey_runs r join journeys j on j.id=r.journey_id
        where r.started_at >= ${from}::date and r.started_at < (${to}::date+1) ${user.brandIds === "all" ? sql`` : sql`and j.brand_id=any(${arr(user.brandIds)}::uuid[])`}
        group by j.name,r.status order by j.name,r.status`);
      const proof = await one(tx, sql`select coalesce(sum(incremental_total),0)::text as incremental, coalesce(sum(n_treated),0)::int as treated
        from automation_proof where day between ${from}::date and ${to}::date ${user.brandIds === "all" ? sql`` : sql`and brand_id=any(${arr(user.brandIds)}::uuid[])`}`);
      return { agents, automations, proof: { incremental: proof?.incremental ?? "0", treated: proof?.treated ?? 0 } };
    });
  }

  private text(locale: Locale, period: { from: string; to: string }, summary: Awaited<ReturnType<ProfitService["summary"]>>, activity: Awaited<ReturnType<ProfitReportsService["activity"]>>) {
    const c = COPY[locale];
    const sorted = [...summary.daily].sort((a, b) => Number(b.netProfit) - Number(a.netProfit));
    const line = (x: { date: string; netProfit: string }) => `${x.date}: ${x.netProfit} ${summary.currency}`;
    const stages = summary.cascade.map((s) => `${s.key}: ${s.value} ${summary.currency}`).join("\n");
    const agents = activity.agents.length ? activity.agents.map((a) => `${a.name}: ${a.runs} (${a.cost} USD)`).join("\n") : c.none;
    const automations = activity.automations.length ? activity.automations.map((a) => `${a.name} · ${a.status}: ${a.runs}`).join("\n") : c.none;
    return `${c.title} · ${period.from} – ${period.to}\n${c.net}: ${summary.totals.netProfit} ${summary.currency}\n\n${stages}\n\n${c.gains}:\n${sorted.slice(0,3).map(line).join("\n") || c.none}\n\n${c.losses}:\n${sorted.filter((x) => Number(x.netProfit)<0).sort((a,b)=>Number(a.netProfit)-Number(b.netProfit)).slice(0,3).map(line).join("\n") || c.none}\n\n${c.proof}: ${activity.proof.incremental} ${summary.currency} (${activity.proof.treated} treated)\n\n${c.agents}:\n${agents}\n\n${c.automations}:\n${automations}`;
  }

  private async send(tenantId: string, pref: Record<string, any>, channel: Channel, locale: Locale, text: string): Promise<boolean> {
    if (channel === "email") { await this.mail.send({ to: pref.email, subject: COPY[locale].subject, text }); return true; }
    const links = await this.db.withTenant(tenantId, (tx) => rows(tx, sql`select l.* from pocket_links l join pocket_channels c on c.tenant_id=l.tenant_id and c.channel=l.channel and c.enabled where l.user_id=${pref.user_id} and l.channel=${channel} and l.active`));
    const pocket = this.moduleRef.get(PocketService, { strict: false });
    if (!pocket || !links.length) return false;
    return pocket.deliver(tenantId, links[0] as any, text, "report");
  }
}
