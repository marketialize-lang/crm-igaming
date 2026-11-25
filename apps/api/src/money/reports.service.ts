import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Locale, SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { ApiException, badRequest, forbidden, iso, notFound } from "../common/http.js";
import { allowedBrand, can } from "../auth/permissions.js";
import { now as clockNow } from "../common/clock.js";
import { addDaysStr, inBrands, localDay, localHour, money2, userTimezone, UUID } from "./common.js";
import { TeamCommissionService } from "./team-commission.service.js";

export const REPORT_SCOPES = ["all", "brand", "team", "agent"] as const;
export type ReportScope = (typeof REPORT_SCOPES)[number];
const LOCALES: Locale[] = ["pt-BR", "en", "zh-CN", "es"];
export const subscriptionSchema = z.object({
  userId: z.string().uuid().optional(),
  scope: z.enum(REPORT_SCOPES),
  scopeId: z.string().uuid().nullable().optional(),
  hour: z.number().int().min(0).max(23).default(9),
  locale: z.enum(["pt-BR", "en", "zh-CN", "es"]).nullable().optional(),
  channel: z.literal("painel").default("painel"),
  active: z.boolean().default(true),
});

/** Textos do 日报 nas 3 linguas (os numeros vem sempre do sistema). */
const T: Record<Locale, Record<string, string>> = {
  "pt-BR": {
    title: "Relatório diário", scope_all: "todas as casas", scope_brand: "casa", scope_team: "equipe", scope_agent: "atendente",
    deposits: "Depósitos", ftd: "1º depósito (FTD)", second: "2º depósito", withdrawals: "Saques pagos", ngr: "NGR", registrations: "Cadastros",
    vsYesterday: "vs ontem", vsLastWeek: "vs mesmo dia da semana passada", revenueAtRisk: "Receita em risco", movements: "Movimentos do dia",
    alerts: "Alertas", agents: "Por atendente", attributed: "depósitos atribuídos", treated: "itens da fila tratados", none: "nenhum",
    baleia_esfriando: "Baleia esfriando", baleia_precoce: "Baleia precoce", influencer_top: "Influenciador destaque",
    gateway_caiu: "gateway sem aprovação", queda_aprovacao: "queda na aprovação", saque_vip: "saque VIP > 1h", saque_sla: "saque acima do SLA",
    bonus_prejuizo: "bônus dando prejuízo", risco_dano: "risco de dano", cacador_bonus: "caçador de bônus",
  },
  en: {
    title: "Daily report", scope_all: "all brands", scope_brand: "brand", scope_team: "team", scope_agent: "agent",
    deposits: "Deposits", ftd: "First deposit (FTD)", second: "2nd deposit", withdrawals: "Withdrawals paid", ngr: "NGR", registrations: "Sign-ups",
    vsYesterday: "vs yesterday", vsLastWeek: "vs same weekday last week", revenueAtRisk: "Revenue at risk", movements: "Top movements",
    alerts: "Alerts", agents: "By agent", attributed: "attributed deposits", treated: "queue items handled", none: "none",
    baleia_esfriando: "Whale cooling down", baleia_precoce: "Early whale", influencer_top: "Top influencer",
    gateway_caiu: "gateway with no approvals", queda_aprovacao: "approval rate drop", saque_vip: "VIP withdrawal > 1h", saque_sla: "withdrawal over SLA",
    bonus_prejuizo: "bonus losing money", risco_dano: "harm risk", cacador_bonus: "bonus hunter",
  },
  "zh-CN": {
    title: "日报", scope_all: "全部站点", scope_brand: "站点", scope_team: "团队", scope_agent: "客服",
    deposits: "充值", ftd: "首充 (FTD)", second: "二充", withdrawals: "已付提款", ngr: "净游戏收入 (NGR)", registrations: "注册",
    vsYesterday: "较昨日", vsLastWeek: "较上周同日", revenueAtRisk: "风险收入", movements: "今日动态",
    alerts: "警报", agents: "按客服", attributed: "归属充值", treated: "已处理任务", none: "无",
    baleia_esfriando: "大户降温", baleia_precoce: "潜力大户", influencer_top: "最佳推广员",
    gateway_caiu: "通道无成功", queda_aprovacao: "成功率下降", saque_vip: "VIP 提款超过 1 小时", saque_sla: "提款超时",
    bonus_prejuizo: "优惠亏损", risco_dano: "风险玩家", cacador_bonus: "羊毛党",
  },
  es: {
    title: "Informe diario", scope_all: "todas las casas", scope_brand: "casa", scope_team: "equipo", scope_agent: "agente",
    deposits: "Depósitos", ftd: "1.er depósito (FTD)", second: "2.º depósito", withdrawals: "Retiros pagados", ngr: "NGR", registrations: "Registros",
    vsYesterday: "vs ayer", vsLastWeek: "vs mismo día de la semana pasada", revenueAtRisk: "Ingresos en riesgo", movements: "Movimientos del día",
    alerts: "Alertas", agents: "Por agente", attributed: "depósitos atribuidos", treated: "ítems de la cola atendidos", none: "ninguno",
    baleia_esfriando: "Ballena enfriándose", baleia_precoce: "Ballena temprana", influencer_top: "Influencer destacado",
    gateway_caiu: "pasarela sin aprobaciones", queda_aprovacao: "caída en la aprobación", saque_vip: "retiro VIP > 1 h", saque_sla: "retiro fuera del SLA",
    bonus_prejuizo: "bono con pérdida", risco_dano: "riesgo de daño", cacador_bonus: "cazador de bonos",
  },
};

/** Variacao % so com base positiva (base zero/negativa e valor negativo nao tem leitura percentual: null). */
export const pct = (cur: number, prev: number): number | null => (prev > 0 && cur >= 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null);
const fmtPct = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${v}%`);

/**
 * 日报 (spec fase4 §9): resumo do dia por casa / equipe / atendente / todas, no idioma do destinatario.
 * Dia no fuso da casa (escopo casa) ou UTC (demais escopos) — a mesma regra do dashboard, para os numeros baterem.
 * Gerado pelo agendador no horario da assinatura (padrao 09:00 no fuso do destinatario) para o dia anterior, e sob demanda.
 * Canal: painel (WhatsApp/e-mail/PDF ficam para depois).
 */
@Injectable()
export class ReportsService {
  private readonly log = new Logger("Reports");
  private lastDue = 0;

  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly team: TeamCommissionService) {}

  /** Casas e filtro de jogadores do escopo, checando o acesso de quem pede (ou do destinatario, no agendador). */
  private async scopeOf(tx: Tx, viewer: { id: string; brandIds: string[] | "all"; canManage: boolean }, scope: ReportScope, scopeId: string | null) {
    const brands = (await rows(tx, sql`select id, name, settings from brands order by created_at`)).filter((b) => viewer.brandIds === "all" || viewer.brandIds.includes(b.id));
    let ids = brands.map((b) => b.id as string);
    let players: SQL = sql`true`;
    let agents: string[] | null = null;
    let tz = "UTC";
    let label = "";
    if (scope === "brand") {
      if (!scopeId || !ids.includes(scopeId)) throw forbidden("sem acesso a esta casa");
      ids = [scopeId];
      const b = brands.find((x) => x.id === scopeId)!;
      tz = b.settings?.timezone || "UTC";
      label = b.name;
    } else if (scope === "team") {
      if (!scopeId) throw badRequest("informe scopeId (equipe)");
      const t = await one(tx, sql`select id, name from teams where id = ${scopeId}`);
      if (!t) throw notFound("equipe");
      if (!viewer.canManage && !(await one(tx, sql`select 1 from team_members where team_id = ${scopeId} and user_id = ${viewer.id}`))) throw forbidden("sem acesso a esta equipe");
      agents = (await rows(tx, sql`select user_id from team_members where team_id = ${scopeId} and active`)).map((r) => r.user_id);
      players = sql`p.assignee_id = any(${arr(agents)}::uuid[])`;
      label = t.name;
    } else if (scope === "agent") {
      const a = scopeId ?? viewer.id;
      if (a !== viewer.id && !viewer.canManage) throw forbidden("so o gerente ve o relatorio de outro atendente");
      const u = await one(tx, sql`select id, name from users where id = ${a}`);
      if (!u) throw notFound("usuario");
      agents = [a];
      players = sql`p.assignee_id = ${a}`;
      label = u.name;
    }
    return { ids, brands, players, agents, tz, label };
  }

  /** Numeros do dia `day` (YYYY-MM-DD no fuso `tz`). */
  private async numbers(tx: Tx, ids: string[], players: SQL, tz: string, day: string) {
    const d = (col: SQL) => sql`(${col} at time zone ${tz})::date`;
    const t = await one(tx, sql`
      select coalesce(sum(t.amount_base) filter (where t.kind = 'deposit' and t.status = 'confirmado'), 0)::float8 as dep,
             count(*) filter (where t.kind = 'deposit' and t.status = 'confirmado')::int as dep_n,
             coalesce(sum(t.amount_base) filter (where t.kind = 'withdrawal' and t.status = 'pago'), 0)::float8 as wd,
             coalesce(sum(t.amount_base) filter (where t.kind = 'chargeback'), 0)::float8 as cb
      from transactions t join players p on p.id = t.player_id
      where ${inBrands(sql`t.brand_id`, ids)} and ${players} and ${d(sql`t.occurred_at`)} = ${day}::date`);
    const pl = await one(tx, sql`
      select count(*) filter (where ${d(sql`p.first_deposit_at`)} = ${day}::date)::int as ftd,
             count(*) filter (where ${d(sql`p.second_deposit_at`)} = ${day}::date)::int as second,
             count(*) filter (where ${d(sql`p.registered_at`)} = ${day}::date)::int as reg
      from players p where ${inBrands(sql`p.brand_id`, ids)} and ${players}`);
    const bets = await one(tx, sql`
      select count(*)::int as n, coalesce(sum((b.stake - b.payout) * coalesce(crm_rate_to_base(b.currency, b.date), 0)), 0)::float8 as ggr
      from bet_daily b join players p on p.id = b.player_id where ${inBrands(sql`b.brand_id`, ids)} and ${players} and b.date = ${day}::date`);
    const bonus = await one(tx, sql`
      select coalesce(sum(g.amount_base), 0)::float8 as v from bonus_grants g join players p on p.id = g.player_id
      where ${inBrands(sql`g.brand_id`, ids)} and ${players} and g.status <> 'cancelado' and ${d(sql`coalesce(g.granted_at, g.updated_at)`)} = ${day}::date`);
    return {
      depositsBase: Number(t!.dep), depositCount: t!.dep_n, ftd: pl!.ftd, secondDeposits: pl!.second, registrations: pl!.reg,
      withdrawalsBase: Number(t!.wd), ngrBase: bets!.n ? Number(bets!.ggr) - Number(bonus!.v) - Number(t!.cb) : null,
    };
  }

  /** Conteudo do relatorio (estruturado + texto na lingua pedida). */
  async build(tx: Tx, viewer: { id: string; tenantId: string; brandIds: string[] | "all"; canManage: boolean }, scope: ReportScope, scopeId: string | null, day: string | null, locale: Locale) {
    const s = await this.scopeOf(tx, viewer, scope, scopeId);
    const date = day ?? addDaysStr(localDay(clockNow(), s.tz), -1);
    const cur = await this.numbers(tx, s.ids, s.players, s.tz, date);
    const yday = await this.numbers(tx, s.ids, s.players, s.tz, addDaysStr(date, -1));
    const week = await this.numbers(tx, s.ids, s.players, s.tz, addDaysStr(date, -7));
    const base = (await one(tx, sql`select base_currency from tenants where id = ${viewer.tenantId}`))?.base_currency ?? "USD";
    const risk = await one(tx, sql`select coalesce(sum(p.revenue_at_risk_base), 0)::float8 as v from players p where ${inBrands(sql`p.brand_id`, s.ids)} and ${s.players}`);
    const dayCond = sql`(a.at at time zone ${s.tz})::date = ${date}::date`;
    const moves = await rows(tx, sql`
      select a.kind, a.details, a.at, p.external_id from money_alerts a join players p on p.id = a.player_id
      where ${inBrands(sql`a.brand_id`, s.ids)} and ${s.players} and ${dayCond} and a.kind in ('baleia_esfriando','baleia_precoce')
      order by (a.details->>'ngr90')::numeric desc nulls last, a.at limit 5`);
    const inf = await one(tx, sql`
      select i.ref_id, i.name, coalesce(sum(t.amount_base), 0)::float8 as dep from transactions t join players p on p.id = t.player_id join influencers i on i.id = p.influencer_id
      where ${inBrands(sql`t.brand_id`, s.ids)} and ${s.players} and t.kind = 'deposit' and t.status = 'confirmado' and (t.occurred_at at time zone ${s.tz})::date = ${date}::date
      group by i.id order by 3 desc limit 1`);
    const alerts = await rows(tx, sql`
      select a.kind, count(*)::int as n from money_alerts a where ${inBrands(sql`a.brand_id`, s.ids)} and ${dayCond}
        and a.kind in ('gateway_caiu','queda_aprovacao','saque_vip','saque_sla','bonus_prejuizo','risco_dano','cacador_bonus') group by 1 order by 2 desc`);
    // Por atendente: depositos atribuidos (motor do 提成) e itens da fila tratados no dia.
    const startUtc = new Date(`${date}T00:00:00Z`);
    const from = new Date(startUtc.getTime() - 14 * 3_600_000), to = new Date(startUtc.getTime() + 38 * 3_600_000);
    const attributed = (await this.team.attribute(tx, viewer.tenantId, s.ids, from, to))
      .filter((x) => localDay(new Date(x.at), s.tz) === date && x.attribution.resultado === "atendente");
    const queue = await rows(tx, sql`
      select user_id, count(*) filter (where status <> 'aberto')::int as treated, count(*)::int as total from queue_items
      where ${inBrands(sql`brand_id`, s.ids)} and day = ${date}::date ${s.agents ? sql`and user_id = any(${arr(s.agents)}::uuid[])` : sql``} group by user_id`);
    const agentIds = [...new Set([...attributed.map((x) => (x.attribution as { agentId: string }).agentId), ...queue.map((q) => q.user_id as string)])]
      .filter((a) => !s.agents || s.agents.includes(a));
    const names = agentIds.length ? await rows(tx, sql`select id, name from users where id = any(${arr(agentIds)}::uuid[])`) : [];
    const agents = agentIds.map((a) => {
      const mine = attributed.filter((x) => (x.attribution as { agentId: string }).agentId === a);
      const q = queue.find((x) => x.user_id === a);
      return { agent: { id: a, name: names.find((n) => n.id === a)?.name ?? null }, attributedDeposits: mine.length, attributedBase: money2(mine.reduce((acc, x) => acc + Number(x.amountBase), 0)), queueTreated: q?.treated ?? 0, queueTotal: q?.total ?? 0 };
    }).sort((x, y) => Number(y.attributedBase) - Number(x.attributedBase));

    const tr = T[locale] ?? T["pt-BR"];
    const kpi = (k: keyof typeof cur, money: boolean) => {
      const v = cur[k] as number | null;
      const y = yday[k] as number | null;
      const w = week[k] as number | null;
      return { value: v === null ? null : money ? money2(v) : v, vsYesterdayPct: v === null || y === null ? null : pct(v, y), vsLastWeekPct: v === null || w === null ? null : pct(v, w) };
    };
    const kpis = {
      deposits: kpi("depositsBase", true), depositCount: kpi("depositCount", false), ftd: kpi("ftd", false), secondDeposits: kpi("secondDeposits", false),
      withdrawals: kpi("withdrawalsBase", true), ngr: kpi("ngrBase", true), registrations: kpi("registrations", false),
    };
    const line = (label: string, k: { value: string | number | null; vsYesterdayPct: number | null; vsLastWeekPct: number | null }, money: boolean) =>
      `${label}: ${k.value === null ? "—" : money ? `${k.value} ${base}` : k.value} (${tr.vsYesterday} ${fmtPct(k.vsYesterdayPct)}; ${tr.vsLastWeek} ${fmtPct(k.vsLastWeekPct)})`;
    const lines = [
      `${tr.title} — ${tr[`scope_${scope}`]}${s.label ? ` ${s.label}` : ""} — ${date}`,
      line(tr.deposits!, kpis.deposits, true), line(tr.ftd!, kpis.ftd, false), line(tr.second!, kpis.secondDeposits, false),
      line(tr.withdrawals!, kpis.withdrawals, true), line(tr.ngr!, kpis.ngr, true), line(tr.registrations!, kpis.registrations, false),
      `${tr.revenueAtRisk}: ${money2(risk?.v)} ${base}`,
      `${tr.movements}: ${[...moves.map((m) => `${tr[m.kind]} ${m.external_id}`), ...(inf ? [`${tr.influencer_top} ${inf.name} (${money2(inf.dep)} ${base})`] : [])].join("; ") || tr.none}`,
      `${tr.alerts}: ${alerts.map((a) => `${tr[a.kind] ?? a.kind} ×${a.n}`).join("; ") || tr.none}`,
      ...(agents.length ? [`${tr.agents}: ${agents.map((a) => `${a.agent.name}: ${a.attributedDeposits} ${tr.attributed} (${a.attributedBase} ${base}), ${a.queueTreated}/${a.queueTotal} ${tr.treated}`).join("; ")}`] : []),
    ];
    return {
      scope, scopeId, scopeLabel: s.label || null, date, timezone: s.tz, locale, currency: base, kpis,
      revenueAtRiskBase: money2(risk?.v),
      movements: [
        ...moves.map((m) => ({ kind: m.kind, externalId: m.external_id, at: iso(m.at), details: m.details })),
        ...(inf ? [{ kind: "influencer_top", influencer: { refId: inf.ref_id, name: inf.name }, depositsBase: money2(inf.dep) }] : []),
      ],
      alerts: Object.fromEntries(alerts.map((a) => [a.kind, a.n])),
      agents, text: lines.join("\n"), generatedAt: clockNow().toISOString(),
    };
  }

  private viewerOf(u: SessionUser) {
    return { id: u.id, tenantId: u.tenantId, brandIds: u.brandIds, canManage: can(u, "teams.manage") || can(u, "users.manage") };
  }

  /** GET /reports/daily (sob demanda; nao grava). */
  async daily(user: SessionUser, q: { scope?: string; scopeId?: string; brandId?: string; date?: string; locale?: string }) {
    // brandId (casa selecionada no painel) sem escopo explicito de equipe/atendente => relatorio da casa, nunca "todas as casas".
    const brandSel = q.brandId && q.brandId !== "all" && (!q.scope || q.scope === "all" || q.scope === "brand") ? q.brandId : null;
    const scope = (brandSel ? "brand" : q.scope ?? "all") as ReportScope;
    if (brandSel) q = { ...q, scopeId: brandSel };
    if (!REPORT_SCOPES.includes(scope)) throw badRequest("escopo invalido (all|brand|team|agent)");
    if (q.scopeId && !UUID.test(q.scopeId)) throw badRequest("scopeId invalido");
    if (q.date && !/^\d{4}-\d{2}-\d{2}$/.test(q.date)) throw badRequest("data invalida (YYYY-MM-DD)");
    const locale = (LOCALES.includes(q.locale as Locale) ? q.locale : user.locale) as Locale;
    return this.db.withTenant(user.tenantId, (tx) => this.build(tx, this.viewerOf(user), scope, q.scopeId ?? null, q.date ?? null, locale));
  }

  /** Historico guardado (os gerados pelo agendador): os do proprio usuario; users.manage ve todos. */
  async history(user: SessionUser, q: { userId?: string; limit?: number }) {
    const limit = Math.min(Math.max(Number(q.limit ?? 30) || 30, 1), 200);
    const target = q.userId ?? (can(user, "users.manage") ? null : user.id);
    if (q.userId && q.userId !== user.id && !can(user, "users.manage")) throw forbidden("so dono/admin ve relatorios de outros usuarios");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await rows(tx, sql`
        select id, user_id, scope, scope_id, to_char(report_date, 'YYYY-MM-DD') as report_date, locale, content, generated_at from daily_reports
        ${target ? sql`where user_id = ${target}` : sql``} order by report_date desc, generated_at desc limit ${limit}`);
      return { items: r.map((x) => ({ id: x.id, userId: x.user_id, scope: x.scope, scopeId: x.scope_id, date: x.report_date, locale: x.locale, generatedAt: iso(x.generated_at), content: x.content })) };
    });
  }

  // ------------------------------------------------------------------ assinaturas

  async listSubscriptions(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await rows(tx, sql`select * from report_subscriptions ${can(user, "users.manage") ? sql`` : sql`where user_id = ${user.id}`} order by created_at`);
      return r.map((x) => ({ id: x.id, userId: x.user_id, scope: x.scope, scopeId: x.scope_id, hour: x.hour, locale: x.locale, channel: x.channel, active: x.active, createdAt: iso(x.created_at) }));
    });
  }

  async createSubscription(user: SessionUser, b: z.infer<typeof subscriptionSchema>, ip?: string) {
    const target = b.userId ?? user.id;
    if (target !== user.id && !can(user, "users.manage")) throw forbidden("so dono/admin cria assinatura para outro usuario");
    if (b.scope !== "all" && b.scope !== "agent" && !b.scopeId) throw badRequest("informe scopeId");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const u = await one(tx, sql`select id, brand_ids, role from users where id = ${target} and active`);
      if (!u) throw notFound("usuario");
      if (b.scope === "brand" && (!b.scopeId || !allowedBrand(user, b.scopeId) || (u.brand_ids && !(u.brand_ids as string[]).includes(b.scopeId)))) throw forbidden("sem acesso a esta casa");
      const r = await one(tx, sql`
        insert into report_subscriptions (tenant_id, user_id, scope, scope_id, hour, locale, channel, active, created_by)
        values (${user.tenantId}, ${target}, ${b.scope}, ${b.scopeId ?? null}, ${b.hour}, ${b.locale ?? null}, ${b.channel}, ${b.active}, ${user.id}) returning *`);
      await this.audit.log(tx, user.tenantId, user, "report.subscription_create", { type: "user", id: target }, { scope: b.scope, scopeId: b.scopeId ?? null, hour: b.hour }, ip);
      return { id: r!.id, userId: target, scope: b.scope, scopeId: b.scopeId ?? null, hour: b.hour, locale: b.locale ?? null, channel: b.channel, active: b.active };
    });
  }

  async deleteSubscription(user: SessionUser, id: string) {
    if (!UUID.test(id)) throw notFound("assinatura");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const s = await one(tx, sql`select user_id from report_subscriptions where id = ${id}`);
      if (!s || (s.user_id !== user.id && !can(user, "users.manage"))) throw notFound("assinatura");
      await tx.execute(sql`delete from report_subscriptions where id = ${id}`);
      return { ok: true };
    });
  }

  /**
   * Agendador: para cada assinatura ativa, quando a hora local do destinatario passa de `hour` e o relatorio do dia anterior
   * ainda nao existe, gera e guarda (idioma: o da assinatura ou o do usuario). Idempotente por (usuario, escopo, dia).
   */
  async generateDue(force = false): Promise<number> {
    if (!force && Date.now() - this.lastDue < 60_000) return 0;
    this.lastDue = Date.now();
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    const now = clockNow();
    for (const t of tenants) {
      await this.db.withTenant(t.id, async (tx) => {
        const subs = await rows(tx, sql`
          select s.*, u.locale as user_locale, u.brand_ids, u.role from report_subscriptions s join users u on u.id = s.user_id where s.active and u.active`);
        for (const s of subs) {
          const tz = await userTimezone(tx, s.user_id);
          if (localHour(now, tz) < s.hour) continue;
          const date = addDaysStr(localDay(now, tz), -1);
          const exists = await one(tx, sql`
            select 1 from daily_reports where user_id = ${s.user_id} and scope = ${s.scope} and scope_id is not distinct from ${s.scope_id}::uuid and report_date = ${date}::date`);
          if (exists) continue;
          const locale = (s.locale ?? s.user_locale ?? "pt-BR") as Locale;
          const viewer = { id: s.user_id, tenantId: t.id, brandIds: s.brand_ids === null ? ("all" as const) : (s.brand_ids as string[]), canManage: ["owner", "admin", "manager"].includes(s.role) };
          try {
            const content = await this.build(tx, viewer, s.scope, s.scope_id, date, locale);
            await tx.execute(sql`
              insert into daily_reports (tenant_id, subscription_id, user_id, scope, scope_id, report_date, locale, content, generated_at)
              values (${t.id}, ${s.id}, ${s.user_id}, ${s.scope}, ${s.scope_id}, ${date}::date, ${locale}, ${JSON.stringify(content)}::jsonb, ${now})
              on conflict do nothing`);
            n++;
          } catch (e) {
            if (e instanceof ApiException && e.getStatus() !== HttpStatus.INTERNAL_SERVER_ERROR) this.log.warn(`日报 ${s.id}: ${(e.getResponse() as any)?.error?.message}`);
            else throw e;
          }
        }
      }).catch((e) => this.log.warn(`日报 (${t.id}): ${(e as Error).message}`));
    }
    return n;
  }
}

