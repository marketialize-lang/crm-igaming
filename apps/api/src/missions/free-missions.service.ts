import { Body, Controller, Get, Injectable, Param, Patch, Post, Query } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, allowedBrand } from "../auth/permissions.js";
import { AuditService } from "../audit/audit.service.js";
import { rateToBase } from "../engine/stats.service.js";
import { inLocalControl, responsibleGameFilter } from "../uplift/stats.js";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { badRequest, forbidden, notFound, parseBody } from "../common/http.js";

const locales = z.object({ "pt-BR": z.string().trim().min(1).max(120), en: z.string().trim().min(1).max(120), "zh-CN": z.string().trim().min(1).max(120), es: z.string().trim().min(1).max(120) });
const desc = z.object({ "pt-BR": z.string().max(600), en: z.string().max(600), "zh-CN": z.string().max(600), es: z.string().max(600) });
const missionFields = z.object({
  brandId: z.string().uuid(), title: locales, description: desc,
  task: z.enum(["secure_account", "verify_contact", "read_rg", "first_deposit"]), bonusId: z.string().uuid(),
  firstDepositAllowed: z.boolean().default(false),
  startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }),
  totalBudget: z.number().min(0).max(1e12), playerBudget: z.number().min(0).max(1e12), maxGrants: z.number().int().min(1).max(1_000_000),
  controlPct: z.number().min(0).max(50).default(10), active: z.boolean().default(true),
});
const missionSchema = missionFields.refine((x) => Date.parse(x.endsAt) > Date.parse(x.startsAt), { path: ["endsAt"], message: "fim deve ser posterior ao início" })
  .refine((x) => x.playerBudget <= x.totalBudget, { path: ["playerBudget"], message: "limite por jogador excede o orçamento total" })
  .refine((x) => x.task !== "first_deposit" || x.firstDepositAllowed, { path: ["firstDepositAllowed"], message: "confirme que a regra da casa permite a missão de primeiro depósito" });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const view = (r: Row) => ({ id: r.id, brandId: r.brand_id, title: r.title, description: r.description, task: r.task, bonusId: r.bonus_id, bonusName: r.bonus_name ?? null, bonusValue: r.bonus_value ?? null, bonusCurrency: r.bonus_currency ?? null, firstDepositAllowed: r.first_deposit_allowed ?? false, startsAt: r.starts_at, endsAt: r.ends_at, totalBudget: String(r.total_budget), playerBudget: String(r.player_budget), maxGrants: r.max_grants, controlPct: Number(r.control_pct), active: r.active, spent: String(r.spent ?? "0"), grants: Number(r.grants ?? 0), completions: Number(r.completions ?? 0), controls: Number(r.controls ?? 0), participants: Number(r.participants ?? 0), treatedCompleted: Number(r.treated_completed ?? 0), controlCompleted: Number(r.control_completed ?? 0), blocked: Number(r.blocked ?? 0) });

@Injectable()
export class FreeMissionsService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  async list(user: SessionUser, brandId?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const filter = brandId ? sql`and m.brand_id = ${brandId}` : sql``;
      const rs = await rows(tx, sql`select m.*, b.amount_currency as bonus_currency, b.name as bonus_name, b.value as bonus_value, coalesce(sum(e.granted_amount) filter (where e.status='granted'),0) as spent,
        count(*) filter (where e.status='granted')::int as grants, count(*) filter (where e.status='completed' or e.status='granted')::int as completions,
        count(*) filter (where e.arm='control')::int as controls, count(e.id)::int as participants,
        count(*) filter (where e.arm='treated' and e.status in ('completed','granted'))::int as treated_completed,
        count(*) filter (where e.arm='control' and e.status='completed')::int as control_completed,
        count(*) filter (where e.status='blocked')::int as blocked
        from free_missions m join bonus_catalog b on b.id=m.bonus_id left join free_mission_entries e on e.mission_id=m.id where true ${filter}
        group by m.id,b.amount_currency,b.name,b.value order by m.created_at desc`);
      return rs.filter((r) => allowedBrand(user, r.brand_id)).map(view);
    });
  }

  async create(user: SessionUser, b: z.infer<typeof missionSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (!allowedBrand(user, b.brandId)) throw notFound("casa");
      const bonus = await one(tx, sql`select id, active, amount, amount_currency from bonus_catalog where id=${b.bonusId} and brand_id=${b.brandId}`);
      if (!bonus?.active || bonus.amount == null || !bonus.amount_currency) throw badRequest("selecione um bônus ativo com valor fixo e moeda cadastrados");
      if (Number(bonus.amount) > b.playerBudget) throw badRequest("o valor do bônus excede o limite por jogador");
      const r = await one(tx, sql`insert into free_missions (tenant_id,brand_id,title,description,task,first_deposit_allowed,bonus_id,starts_at,ends_at,total_budget,player_budget,max_grants,control_pct,active,created_by)
        values (${user.tenantId},${b.brandId},${JSON.stringify(b.title)}::jsonb,${JSON.stringify(b.description)}::jsonb,${b.task},${b.firstDepositAllowed},${b.bonusId},${b.startsAt},${b.endsAt},${b.totalBudget},${b.playerBudget},${b.maxGrants},${b.controlPct},${b.active},${user.id}) returning *`);
      await this.audit.log(tx, user.tenantId, user, "free_mission.create", { type: "brand", id: b.brandId }, { missionId: r!.id, task: b.task }, ip);
      return view(r!);
    });
  }

  async patch(user: SessionUser, id: string, body: Partial<z.infer<typeof missionFields>>, ip?: string) {
    if (!UUID.test(id)) throw notFound("missão");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await one(tx, sql`select * from free_missions where id=${id}`);
      if (!cur || !allowedBrand(user, cur.brand_id)) throw notFound("missão");
      const merged = { brandId: cur.brand_id, title: cur.title, description: cur.description, task: cur.task, firstDepositAllowed: cur.first_deposit_allowed, bonusId: cur.bonus_id, startsAt: new Date(cur.starts_at).toISOString(), endsAt: new Date(cur.ends_at).toISOString(), totalBudget: Number(cur.total_budget), playerBudget: Number(cur.player_budget), maxGrants: cur.max_grants, controlPct: Number(cur.control_pct), active: cur.active, ...body };
      const b = missionSchema.parse(merged);
      if (b.bonusId !== cur.bonus_id || b.playerBudget !== Number(cur.player_budget)) {
        const bonus = await one(tx, sql`select active, amount from bonus_catalog where id=${b.bonusId} and brand_id=${cur.brand_id}`);
        if (!bonus?.active || bonus.amount == null || !bonus.amount_currency || Number(bonus.amount) > b.playerBudget) throw badRequest("bônus inválido, inativo ou acima do limite por jogador");
      }
      const r = await one(tx, sql`update free_missions set title=${JSON.stringify(b.title)}::jsonb,description=${JSON.stringify(b.description)}::jsonb,task=${b.task},first_deposit_allowed=${b.firstDepositAllowed},bonus_id=${b.bonusId},starts_at=${b.startsAt},ends_at=${b.endsAt},total_budget=${b.totalBudget},player_budget=${b.playerBudget},max_grants=${b.maxGrants},control_pct=${b.controlPct},active=${b.active},updated_at=now() where id=${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "free_mission.update", { type: "brand", id: cur.brand_id }, { missionId: id, changed: Object.keys(body) }, ip);
      return view(r!);
    });
  }

  private async player(tx: Tx, tenantId: string, brandId: string, externalId: string) {
    const p = await one(tx, sql`select id, self_excluded, self_excluded_until, rg_level, rg_hold_until, responsible_pause_active, responsible_pause_until, deposit_limit_active from players where tenant_id=${tenantId} and brand_id=${brandId} and external_id=${externalId}`);
    if (!p) throw notFound("jogador");
    return p;
  }

  private blocked(p: Row) {
    if (p.self_excluded || (p.self_excluded_until && new Date(p.self_excluded_until) > new Date())) return "autoexcluido";
    const rg = responsibleGameFilter({ self_excluded: p.self_excluded, rg_level: p.rg_level });
    if (rg === "autoexcluido") return "autoexcluido";
    if (rg === "risco_de_dano" || (p.rg_hold_until && new Date(p.rg_hold_until) > new Date())) return "risco";
    if (p.responsible_pause_active || (p.responsible_pause_until && new Date(p.responsible_pause_until) > new Date())) return "pausa_responsavel";
    if (p.deposit_limit_active) return "limite_ativo";
    return null;
  }

  private control(missionId: string, playerId: string, pct: number) {
    return inLocalControl(missionId, playerId, pct) ? "control" : "treated";
  }

  async siteList(a: { tenantId: string; brandId: string }, externalId: string, playerId: string, claims: string[]) {
    return this.db.withTenant(a.tenantId, async (tx) => {
      const p = await this.player(tx, a.tenantId, a.brandId, externalId);
      const block = this.blocked(p);
      if (block) return [];
      const missions = await rows(tx, sql`select m.*, b.value as bonus_value, b.code as bonus_code, e.status as entry_status, e.arm, e.blocked_reason,
        not exists(select 1 from transactions prior where prior.player_id=${playerId} and prior.brand_id=m.brand_id and prior.kind='deposit' and prior.status='confirmado' and prior.occurred_at < m.starts_at) as first_deposit_eligible,
        exists(select 1 from transactions t where t.player_id=${playerId} and t.brand_id=m.brand_id and t.kind='deposit' and t.status='confirmado'
          and t.occurred_at >= m.starts_at and t.occurred_at < m.ends_at and not exists(select 1 from transactions prior where prior.player_id=t.player_id and prior.kind='deposit' and prior.status='confirmado' and prior.occurred_at < t.occurred_at)) as first_deposit_done,
        coalesce((select sum(granted_amount) from free_mission_entries x where x.mission_id=m.id and x.status='granted'),0) as spent,
        (select count(*)::int from free_mission_entries x where x.mission_id=m.id and x.status='granted') as grants
        from free_missions m join bonus_catalog b on b.id=m.bonus_id left join free_mission_entries e on e.mission_id=m.id and e.player_id=${playerId}
        where m.brand_id=${a.brandId} and m.active and m.starts_at<=now() and m.ends_at>now() and (m.task <> 'first_deposit' or m.first_deposit_allowed) order by m.starts_at`);
      for (const m of missions) {
        if (m.task === "first_deposit" && !m.first_deposit_eligible) {
          Object.assign(m, { entry_status: "ineligible", arm: null, blocked_reason: "ja_depositou" });
          continue;
        }
        const alreadyDone = m.task === "secure_account" ? claims.includes("secure_account") : m.task === "verify_contact" ? claims.includes("email_verified") && claims.includes("phone_verified") : m.task === "first_deposit" ? Boolean(m.first_deposit_done) : false;
        if (!m.entry_status && alreadyDone) {
          Object.assign(m, { entry_status: "ineligible", arm: null, blocked_reason: "missao_ja_concluida" });
          continue;
        }
        await tx.execute(sql`insert into free_mission_entries(tenant_id,brand_id,mission_id,player_id,arm,status)
          values (${a.tenantId},${a.brandId},${m.id},${playerId},${this.control(m.id, playerId, Number(m.control_pct))},'started') on conflict (mission_id,player_id) do nothing`);
        const entry = await one(tx, sql`select status,arm,blocked_reason from free_mission_entries where mission_id=${m.id} and player_id=${playerId}`);
        Object.assign(m, { entry_status: entry?.status, arm: entry?.arm, blocked_reason: entry?.blocked_reason });
      }
      return missions.map((m) => {
        if (m.entry_status === "ineligible") return { id: m.id, title: m.title, description: m.description, task: m.task, status: "ineligible", completed: false, blocked: m.blocked_reason, control: false, reward: null, startsAt: m.starts_at, endsAt: m.ends_at };
        const done = m.task === "secure_account" ? claims.includes("secure_account") : m.task === "verify_contact" ? claims.includes("email_verified") && claims.includes("phone_verified") : m.task === "read_rg" ? m.entry_status === "completed" || m.entry_status === "granted" : Boolean(m.first_deposit_done);
        const completed = done || ["completed", "granted", "blocked"].includes(m.entry_status);
        return { id: m.id, title: m.title, description: m.description, task: m.task, status: completed && m.entry_status === "started" ? "completed" : m.entry_status ?? "available", completed, blocked: block ?? m.blocked_reason ?? null, control: m.arm === "control", reward: m.entry_status === "granted" ? { value: m.bonus_value, code: m.bonus_code } : null, startsAt: m.starts_at, endsAt: m.ends_at };
      });
    });
  }

  async complete(a: { tenantId: string; brandId: string }, externalId: string, playerId: string, id: string, claims: string[], readConfirmed: boolean) {
    if (!UUID.test(id)) throw notFound("missão");
    return this.db.withTenant(a.tenantId, async (tx) => {
      const m = await one(tx, sql`select m.*, b.amount, b.amount_currency, b.type as bonus_type, b.active as bonus_active, b.value, b.code, b.rules_text,
        exists(select 1 from transactions t where t.player_id=${playerId} and t.brand_id=m.brand_id and t.kind='deposit' and t.status='confirmado'
          and t.occurred_at >= m.starts_at and t.occurred_at < m.ends_at and not exists(select 1 from transactions prior where prior.player_id=t.player_id and prior.kind='deposit' and prior.status='confirmado' and prior.occurred_at < t.occurred_at)) as first_deposit_done
        from free_missions m join bonus_catalog b on b.id=m.bonus_id and b.brand_id=m.brand_id where m.id=${id} and m.brand_id=${a.brandId} and m.tenant_id=${a.tenantId} for update of m`);
      if (!m) throw notFound("missão");
      const p = await this.player(tx, a.tenantId, a.brandId, externalId);
      const playerBlock = this.blocked(p);
      if (playerBlock) return { status: "blocked", reason: playerBlock, granted: false };
      const prior = await one(tx, sql`select * from free_mission_entries where mission_id=${id} and player_id=${playerId}`);
      if (!prior) throw badRequest("abra a missão no site antes de concluir a tarefa");
      if (prior?.status === "granted" || prior?.status === "completed" || prior?.status === "blocked") return { status: prior.status, reason: prior.blocked_reason ?? null, duplicate: true };
      const arm = prior?.arm ?? this.control(id, playerId, Number(m.control_pct));
      const done = m.task === "secure_account" ? claims.includes("secure_account") : m.task === "verify_contact" ? claims.includes("email_verified") && claims.includes("phone_verified") : m.task === "read_rg" ? readConfirmed : m.task === "first_deposit" ? Boolean(m.first_deposit_done) : false;
      if (m.task === "first_deposit" && !m.first_deposit_allowed) throw forbidden("a regra da casa não permite esta missão");
      if (!done) throw badRequest("a missão ainda não foi concluída");
      if (arm === "control") {
        await tx.execute(sql`insert into free_mission_entries(tenant_id,brand_id,mission_id,player_id,arm,status,completed_at) values (${a.tenantId},${a.brandId},${id},${playerId},'control','completed',now()) on conflict (mission_id,player_id) do update set status='completed',completed_at=now()`);
        return { status: "completed", control: true, granted: false };
      }
      const blocked = this.blocked(p);
      const spent = await one(tx, sql`select coalesce(sum(granted_amount),0)::numeric as n,count(*) filter(where status='granted')::int as c from free_mission_entries where mission_id=${id}`);
      const amount = Number(m.amount);
      let reason: string | null = blocked;
      if (!reason && (!m.active || new Date(m.ends_at) <= new Date() || new Date(m.starts_at) > new Date())) reason = "fora_do_periodo";
      if (!reason && !m.bonus_active) reason = "bonus_inativo";
      if (!reason && (Number(spent?.n ?? 0) + amount > Number(m.total_budget) || amount > Number(m.player_budget))) reason = "orcamento_esgotado";
      if (!reason && Number(spent?.c ?? 0) >= Number(m.max_grants)) reason = "limite_de_concessoes";
      if (reason) {
        await tx.execute(sql`insert into free_mission_entries(tenant_id,brand_id,mission_id,player_id,arm,status,blocked_reason,completed_at) values (${a.tenantId},${a.brandId},${id},${playerId},'treated','blocked',${reason},now()) on conflict (mission_id,player_id) do update set status='blocked',blocked_reason=${reason},completed_at=now()`);
        return { status: "blocked", reason, granted: false };
      }
      const grantId = `mission:${id}:${playerId}`;
      const fx = await rateToBase(tx, a.tenantId, m.amount_currency, new Date());
      const amountBase = fx == null ? null : (amount * fx).toFixed(8);
      await tx.execute(sql`insert into bonus_grants(tenant_id,brand_id,player_id,bonus_grant_id,bonus_id,bonus_type,amount,currency,amount_base,status,reason,granted_at)
        values (${a.tenantId},${a.brandId},${playerId},${grantId},${m.bonus_id},${m.bonus_type},${m.amount},${m.amount_currency},${amountBase}::numeric,'concedido',${"free_mission:" + id},now()) on conflict (brand_id,bonus_grant_id) do nothing`);
      await tx.execute(sql`insert into free_mission_entries(tenant_id,brand_id,mission_id,player_id,arm,status,bonus_grant_id,granted_amount,completed_at,granted_at) values (${a.tenantId},${a.brandId},${id},${playerId},'treated','granted',${grantId},${m.amount},now(),now()) on conflict (mission_id,player_id) do update set status='granted',bonus_grant_id=${grantId},granted_amount=${m.amount},completed_at=now(),granted_at=now()`);
      return { status: "granted", granted: true, bonus: { value: m.value, code: m.code, rulesText: m.rules_text }, duplicate: false };
    });
  }
}

@Controller()
export class FreeMissionsController {
  constructor(private readonly service: FreeMissionsService) {}
  @Get("free-missions") @RequirePermission("profit.read")
  list(@CurrentUser() u: SessionUser, @Query("brandId") brandId?: string) { return this.service.list(u, brandId); }
  @Post("free-missions") @RequirePermission("profit.manage")
  create(@CurrentUser() u: SessionUser, @Body() body: unknown) { return this.service.create(u, parseBody(missionSchema, body)); }
  @Patch("free-missions/:id") @RequirePermission("profit.manage")
  patch(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) { return this.service.patch(u, id, parseBody(missionFields.partial(), body)); }
}
