import { HttpStatus, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  attributeDeposit,
  computeTeamCommission,
  type AttributedDeposit,
  type AttributionResult,
  type Contact,
  type Eligibility,
  type PortfolioAssignment,
  type StateChange,
  type TeamCommissionRule,
  type TeamConfig,
  type Withdrawal,
} from "@crm/commission";
import type { SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { ApiException, badRequest, forbidden, iso, notFound } from "../common/http.js";
import { can } from "../auth/permissions.js";
import { rgOf, type BrandSettingsExt } from "../brands/brands.service.js";
import { loadFx } from "../influencers/facts.js";
import { brandScope, inBrands, UUID } from "./common.js";

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const dec = z.string().regex(/^\d{1,14}(\.\d{1,8})?$/);
export const teamRuleSchema = z.object({
  rule: z.discriminatedUnion("tipo", [
    z.object({ tipo: z.literal("pct_depositos"), pct: dec }),
    z.object({ tipo: z.literal("pct_liquido"), pct: dec }),
    z.object({ tipo: z.literal("fixo_ftd"), valor: dec }),
    z.object({ tipo: z.literal("escalonado"), faixas: z.array(z.object({ ate: dec.nullable(), pct: dec })).min(1).max(20), modo: z.enum(["total", "marginal"]).optional() }),
  ]).nullable(),
});

/** Configuracao do tenant: tenants.settings.teamCommission = { janelaHoras (24–168, padrao 72), ultimoContatoVence, tz }. */
export async function teamConfigOf(tx: Tx, tenantId: string): Promise<TeamConfig & { tz: string }> {
  const r = await one(tx, sql`select settings->'teamCommission' as c from tenants where id = ${tenantId}`);
  const c = (r?.c ?? {}) as { janelaHoras?: number; ultimoContatoVence?: boolean; tz?: string };
  return { janelaHoras: Math.min(168, Math.max(24, Number(c.janelaHoras ?? 72))), ultimoContatoVence: !!c.ultimoContatoVence, tz: c.tz || "UTC" };
}

export interface DepositAttribution {
  transactionId: string;
  brandId: string;
  playerId: string;
  at: string;
  amount: string;
  currency: string;
  amountBase: string;
  isFtd: boolean;
  attribution: AttributionResult;
}

const masked = (p: { phone_cc?: string | null; phone_last4?: string | null }) => (p.phone_last4 ? `${p.phone_cc ? "+" + p.phone_cc + " " : ""}••••••${p.phone_last4}` : null);

/**
 * Equipe & 提成 (spec fase4 §10) com o motor puro @crm/commission (attributeDeposit + computeTeamCommission):
 *  - contato valido: ligacao registrada (nota "call" / contact_log telefone), mensagem MANUAL entregue com resposta do jogador,
 *    ou item da fila do dia concluido com "depositou" (vinculo explicito daquele deposito). Mensagem da regua nunca conta.
 *  - janela de 72h (24–168h), FTD -> conversao (ultimo contato), seguintes -> dono da carteira (ou "ultimo contato vence").
 *  - sem 提成: autoexclusao, risco de dano >= 2, TRAVA DE RISCO (saque cancelado) no momento do deposito, cacador de bonus e fraude confirmada.
 */
@Injectable()
export class TeamCommissionService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  /** Atribui os depositos confirmados de [from, to) das casas informadas. */
  async attribute(tx: Tx, tenantId: string, brandIds: string[], from: Date, to: Date): Promise<DepositAttribution[]> {
    const cfg = await teamConfigOf(tx, tenantId);
    const deps = await rows(tx, sql`
      select t.transaction_id, t.brand_id, t.player_id, t.occurred_at, t.amount::text as amount, t.currency, coalesce(t.amount_base, 0)::text as amount_base,
        not exists (select 1 from transactions t2 where t2.player_id = t.player_id and t2.kind = 'deposit' and t2.status = 'confirmado'
                    and (t2.occurred_at < t.occurred_at or (t2.occurred_at = t.occurred_at and t2.transaction_id < t.transaction_id))) as is_ftd
      from transactions t where ${inBrands(sql`t.brand_id`, brandIds)} and t.kind = 'deposit' and t.status = 'confirmado'
        and t.occurred_at >= ${from} and t.occurred_at < ${to} order by t.occurred_at, t.transaction_id`);
    if (!deps.length) return [];
    const players = [...new Set(deps.map((d) => d.player_id as string))];
    const P = arr(players);
    const wFrom = new Date(from.getTime() - 168 * 3_600_000);
    const contacts: Contact[] = [];
    for (const c of await rows(tx, sql`
      select player_id, user_id, at from contact_log where player_id = any(${P}::uuid[]) and user_id is not null and channel = 'telefone' and at >= ${wFrom} and at < ${to}`)) {
      contacts.push({ agentId: c.user_id, playerId: c.player_id, at: iso(c.at)!, valido: true, canal: "ligacao" });
    }
    for (const m of await rows(tx, sql`
      select m.player_id, m.sent_by, coalesce(m.sent_at, m.created_at) as at from outbound_messages m
      where m.player_id = any(${P}::uuid[]) and m.source_type = 'manual' and m.sent_by is not null
        and m.status in ('entregue','lida') and coalesce(m.sent_at, m.created_at) >= ${wFrom} and coalesce(m.sent_at, m.created_at) < ${to}
        and (m.replied_at is not null or exists (select 1 from inbound_messages i where i.brand_id = m.brand_id and i.phone_hash = m.phone_hash and i.at > m.created_at))`)) {
      contacts.push({ agentId: m.sent_by, playerId: m.player_id, at: iso(m.at)!, valido: true, canal: "whatsapp" });
    }
    const depAt = new Map(deps.map((d) => [d.transaction_id + "|" + d.brand_id, iso(d.occurred_at)!]));
    for (const q of await rows(tx, sql`
      select q.player_id, q.user_id, q.brand_id, q.attributed_transaction_id from queue_items q
      where q.player_id = any(${P}::uuid[]) and q.status = 'depositou' and q.attributed_transaction_id is not null`)) {
      const at = depAt.get(q.attributed_transaction_id + "|" + q.brand_id);
      if (at) contacts.push({ agentId: q.user_id, playerId: q.player_id, at, valido: true, canal: "fila_do_dia" });
    }
    const portfolio: PortfolioAssignment[] = [];
    const assigned = new Set<string>();
    for (const a of await rows(tx, sql`select player_id, to_user, at from player_assignments where player_id = any(${P}::uuid[]) and to_user is not null order by at, id`)) {
      portfolio.push({ playerId: a.player_id, agentId: a.to_user, at: iso(a.at)! });
      assigned.add(a.player_id);
    }
    const prow = await rows(tx, sql`
      select p.id, p.assignee_id, p.created_at, p.self_excluded_true_at, p.self_excluded_false_at, b.settings
      from players p join brands b on b.id = p.brand_id where p.id = any(${P}::uuid[])`);
    for (const p of prow) if (!assigned.has(p.id) && p.assignee_id) portfolio.push({ playerId: p.id, agentId: p.assignee_id, at: iso(p.created_at)! });

    const hist = await rows(tx, sql`select player_id, kind, value, at from player_state_history where player_id = any(${P}::uuid[]) order by at, id`);
    const fraud = await rows(tx, sql`select player_id, decided_at from influencer_fraud_cases where player_id = any(${P}::uuid[]) and decision = 'confirmar'`);
    const holds = await rows(tx, sql`select player_id, at from rg_signals where player_id = any(${P}::uuid[]) and type = 'saque_cancelado'`);
    const elig = new Map<string, Eligibility & { holds: [number, number][] }>();
    for (const p of prow) {
      const auto: StateChange<boolean>[] = [];
      if (p.self_excluded_true_at) auto.push({ at: iso(p.self_excluded_true_at)!, value: true });
      if (p.self_excluded_false_at && (!p.self_excluded_true_at || new Date(p.self_excluded_false_at) > new Date(p.self_excluded_true_at))) auto.push({ at: iso(p.self_excluded_false_at)!, value: false });
      const days = rgOf(p.settings as BrandSettingsExt).holdDaysOnWithdrawalCancel;
      elig.set(p.id, {
        autoexclusao: auto,
        riscoDano: hist.filter((h) => h.player_id === p.id && h.kind === "risco_dano").map((h) => ({ at: iso(h.at)!, value: Number(h.value) })),
        cacadorBonus: hist.filter((h) => h.player_id === p.id && h.kind === "cacador_bonus").map((h) => ({ at: iso(h.at)!, value: Number(h.value) > 0 })),
        fraude: fraud.filter((f) => f.player_id === p.id && f.decided_at).map((f) => ({ at: iso(f.decided_at)!, value: true })),
        holds: holds.filter((h) => h.player_id === p.id).map((h) => [new Date(h.at).getTime(), new Date(h.at).getTime() + days * 86_400_000]),
      });
    }
    return deps.map((d) => {
      const at = iso(d.occurred_at)!;
      const e = elig.get(d.player_id);
      const t = new Date(at).getTime();
      const dep = { transactionId: d.transaction_id, playerId: d.player_id, at, isFtd: !!d.is_ftd, amount: d.amount ?? "0", currency: d.currency ?? "USD" };
      // Trava de risco (saque cancelado) no momento do deposito = sem 提成, como o risco de dano nivel 2.
      const attribution: AttributionResult = e?.holds.some(([a, b]) => t >= a && t < b)
        ? { transactionId: d.transaction_id, resultado: "nao_elegivel", motivo: "risco_dano" }
        : attributeDeposit(dep, { contacts, portfolio, eligibility: e, config: cfg });
      return { ...dep, brandId: d.brand_id, amountBase: Number(d.amount_base).toFixed(2), attribution };
    });
  }

  private bounds(period: string): { from: Date; to: Date } {
    const [y, m] = period.split("-").map(Number) as [number, number];
    return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1)) };
  }

  /** Painel do 提成 do periodo: por atendente (atribuidos, FTDs, base, valor pela regra da equipe) + organico e nao elegivel. */
  async period(user: SessionUser, q: { period?: string; brandId?: string }) {
    const period = q.period ?? new Date().toISOString().slice(0, 7);
    if (!PERIOD_RE.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids } = await brandScope(tx, user, q.brandId);
      const cfg = await teamConfigOf(tx, user.tenantId);
      const { from, to } = this.bounds(period);
      const list = await this.attribute(tx, user.tenantId, ids, from, to);
      const { fx, base } = await loadFx(tx, user.tenantId);
      const users = await rows(tx, sql`select id, name, role from users`);
      const memberships = await rows(tx, sql`
        select tm.user_id, t.id as team_id, t.name, t.kind, t.commission_rule from team_members tm join teams t on t.id = tm.team_id
        where tm.active and t.active order by t.created_at`);
      const ruleOf = new Map<string, { teamId: string; name: string; rule: TeamCommissionRule | null }>();
      for (const m of memberships) {
        const cur = ruleOf.get(m.user_id);
        if (!cur || (!cur.rule && m.commission_rule)) ruleOf.set(m.user_id, { teamId: m.team_id, name: m.name, rule: m.commission_rule ?? null });
      }
      const attributed = list.filter((d) => d.attribution.resultado === "atendente");
      const agents = [...new Set(attributed.map((d) => (d.attribution as { agentId: string }).agentId))];
      const withdrawals: Withdrawal[] = (await rows(tx, sql`
        select player_id, occurred_at, amount::text as amount, currency from transactions
        where ${inBrands(sql`brand_id`, ids)} and kind = 'withdrawal' and status = 'pago' and occurred_at >= ${from} and occurred_at < ${to}
          and player_id = any(${arr([...new Set(attributed.map((d) => d.playerId))])}::uuid[])`))
        .map((w) => ({ playerId: w.player_id, at: iso(w.occurred_at)!, amount: w.amount ?? "0", currency: w.currency ?? base }));
      const byRule = new Map<string, string[]>();
      for (const a of agents) {
        const r = ruleOf.get(a)?.rule;
        const k = r ? JSON.stringify(r) : "";
        byRule.set(k, [...(byRule.get(k) ?? []), a]);
      }
      const results = new Map<string, ReturnType<typeof computeTeamCommission>[number]>();
      try {
        for (const [k, ags] of byRule) {
          const regra: TeamCommissionRule = k ? JSON.parse(k) : { tipo: "pct_depositos", pct: "0" };
          const deposits: AttributedDeposit[] = attributed.filter((d) => ags.includes((d.attribution as { agentId: string }).agentId)).map((d) => ({ ...d }));
          for (const r of computeTeamCommission({ periodo: period, tz: cfg.tz, moeda: base, fx, regra, deposits, withdrawals })) results.set(r.agentId, r);
        }
      } catch (e) {
        if ((e as Error).name === "MissingFxRateError") throw new ApiException(HttpStatus.CONFLICT, "missing_fx_rate", (e as Error).message);
        throw e;
      }
      const mine = can(user, "teams.manage") ? null : user.id;
      const items = agents.filter((a) => !mine || a === mine).map((a) => {
        const r = results.get(a)!;
        const u = users.find((x) => x.id === a);
        const team = ruleOf.get(a) ?? null;
        return {
          agent: { id: a, name: u?.name ?? null }, team: team ? { id: team.teamId, name: team.name } : null, rule: team?.rule ?? null,
          depositos: r.depositos, ftds: r.ftds, saques: r.saques, ajusteSaques: r.ajusteSaques, base: r.base,
          valor: team?.rule ? r.valor : null, moeda: base, ajustesRef: r.ajustesRef,
          atribuidos: attributed.filter((d) => (d.attribution as { agentId: string }).agentId === a).length,
        };
      }).sort((x, y) => Number(y.depositos) - Number(x.depositos));
      const sum = (f: (d: DepositAttribution) => boolean) => {
        const l = list.filter(f);
        return { count: l.length, totalBase: l.reduce((acc, d) => acc + Number(d.amountBase), 0).toFixed(2) };
      };
      return {
        period, currency: base, janelaHoras: cfg.janelaHoras, ultimoContatoVence: !!cfg.ultimoContatoVence, items,
        organico: mine ? null : sum((d) => d.attribution.resultado === "organico"),
        naoElegivel: mine ? null : sum((d) => d.attribution.resultado === "nao_elegivel"),
        status: "previa" as const,
      };
    });
  }

  /** Depositos do periodo com o resultado da atribuicao (painel do atendente). Sem teams.manage: so os do proprio usuario. */
  async attributions(user: SessionUser, q: { period?: string; brandId?: string; agentId?: string; result?: string }) {
    const period = q.period ?? new Date().toISOString().slice(0, 7);
    if (!PERIOD_RE.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
    const manager = can(user, "teams.manage");
    if (q.agentId && !manager && q.agentId !== user.id) throw forbidden("so o gerente ve a atribuicao de outro atendente");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids } = await brandScope(tx, user, q.brandId);
      const { from, to } = this.bounds(period);
      let list = await this.attribute(tx, user.tenantId, ids, from, to);
      const agent = manager ? q.agentId : user.id;
      if (agent) list = list.filter((d) => d.attribution.resultado === "atendente" && d.attribution.agentId === agent);
      if (q.result) list = list.filter((d) => d.attribution.resultado === q.result);
      const ps = list.length ? await rows(tx, sql`select id, external_id, phone_cc, phone_last4 from players where id = any(${arr([...new Set(list.map((d) => d.playerId))])}::uuid[])`) : [];
      const pm = new Map(ps.map((p) => [p.id, { id: p.id, externalId: p.external_id, phoneMasked: masked(p) }]));
      return {
        period,
        items: list.map((d) => ({
          transactionId: d.transactionId, brandId: d.brandId, player: pm.get(d.playerId) ?? null, at: d.at, amount: d.amount, currency: d.currency,
          amountBase: d.amountBase, isFtd: d.isFtd, ...d.attribution,
        })),
      };
    });
  }

  async setRule(user: SessionUser, teamId: string, b: z.infer<typeof teamRuleSchema>, ip?: string) {
    if (!UUID.test(teamId)) throw notFound("equipe");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const t = await one(tx, sql`update teams set commission_rule = ${b.rule ? JSON.stringify(b.rule) : null}::jsonb where id = ${teamId} returning id, name, commission_rule`);
      if (!t) throw notFound("equipe");
      await this.audit.log(tx, user.tenantId, user, "team.commission_rule", { type: "team", id: teamId }, { rule: b.rule }, ip);
      return { teamId, name: t.name, rule: t.commission_rule ?? null };
    });
  }
}
