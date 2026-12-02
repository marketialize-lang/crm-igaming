import { randomInt, randomUUID } from "node:crypto";
import { Body, Controller, Get, Injectable, Param, Patch, Post, Query, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Request } from "express";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, Public, RequirePermission, allowedBrand } from "../auth/permissions.js";
import { AuditService } from "../audit/audit.service.js";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { ApiException, badRequest, forbidden, notFound, parseBody } from "../common/http.js";
import { inLocalControl } from "../uplift/stats.js";
import { rateToBase } from "../engine/stats.service.js";
import { enqueueFreeRoundsForOffer } from "../uplift/actions.service.js";
import { verifyPlayerToken, type SiteMissionClaim } from "../channels/site-token.js";
import { ChannelsService } from "../channels/channels.service.js";

const locales = z.object({ "pt-BR": z.string().trim().min(1).max(120), en: z.string().trim().min(1).max(120), "zh-CN": z.string().trim().min(1).max(120), es: z.string().trim().min(1).max(120) });
const kinds = ["challenge", "levels", "coins", "shop", "tournament", "roulette"] as const;
const configSchema = z.record(z.string(), z.unknown()).refine((v) => JSON.stringify(v).length <= 30_000, "configuração muito grande");
const mechanicFields = z.object({
  brandId: z.string().uuid(), kind: z.enum(kinds), title: locales, config: configSchema,
  startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }).nullable().optional(),
  totalBudget: z.number().min(0).max(1e12), playerBudget: z.number().min(0).max(1e12), controlPct: z.number().min(0).max(50).default(10),
  active: z.boolean().default(false), depositRewardEnabled: z.boolean().default(false),
});
const mechanicInput = mechanicFields.refine((x) => !x.endsAt || Date.parse(x.endsAt) > Date.parse(x.startsAt), { path: ["endsAt"], message: "fim deve ser posterior ao início" })
  .refine((x) => x.playerBudget <= x.totalBudget, { path: ["playerBudget"], message: "limite por jogador excede o orçamento total" })
  .refine((x) => x.kind !== "challenge" || ["consecutive_logins", "wager_and_earn", "deposit_and_earn", "consecutive_wins", "total_spins", "secure_account"].includes(String(x.config.task ?? "")), { path: ["config", "task"], message: "tipo de desafio inválido" })
  .refine((x) => x.config.task !== "deposit_and_earn" || x.depositRewardEnabled, { path: ["depositRewardEnabled"], message: "deposite e ganhe começa desligado e requer ativação explícita com aviso" });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const metricTypes = ["login", "spin", "win", "secure_account", "deposit", "wager", "multiplier", "read_rg"] as const;
const eventSchema = z.object({ event: z.enum(metricTypes), eventId: z.string().uuid(), value: z.number().min(0).max(1e9).default(1), seconds: z.number().int().min(0).max(86_400).default(0) });
const giftSchema = z.object({ recipient: z.string().trim().min(1).max(256), amount: z.number().positive().max(1e9), idempotencyKey: z.string().uuid() });
const shopBuySchema = z.object({ idempotencyKey: z.string().uuid() });
const view = (r: Row) => ({ id: r.id, brandId: r.brand_id, kind: r.kind, title: r.title, config: r.config, startsAt: r.starts_at, endsAt: r.ends_at, totalBudget: String(r.total_budget), playerBudget: String(r.player_budget), controlPct: Number(r.control_pct), active: r.active, depositRewardEnabled: r.deposit_reward_enabled, participants: Number(r.participants ?? 0), controls: Number(r.controls ?? 0), treated: Number(r.treated ?? 0), spent: String(r.spent ?? "0"), blocked: Number(r.blocked ?? 0) });
type SiteAuth = { tenantId: string; brandId: string; externalId: string; secret: string; publicKey: string; missionClaims: SiteMissionClaim[] };

@Injectable()
export class GamificationService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly channels: ChannelsService) {}

  async list(user: SessionUser, brandId?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const filter = brandId ? sql`and m.brand_id=${brandId}` : sql``;
      const all = await rows(tx, sql`select m.*, count(p.id)::int participants, count(p.id) filter(where p.arm='control')::int controls,
        count(p.id) filter(where p.arm='treated')::int treated,
        coalesce(sum(p.spent),0)::text spent,count(p.id) filter(where p.blocked_reason is not null)::int blocked
        from gamification_mechanics m left join gamification_participants p on p.mechanic_id=m.id
        where true ${filter} group by m.id order by m.created_at desc`);
      return all.filter((r) => allowedBrand(user, r.brand_id)).map(view);
    });
  }

  async create(user: SessionUser, body: z.infer<typeof mechanicInput>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (!allowedBrand(user, body.brandId)) throw notFound("casa");
      const r = await one(tx, sql`insert into gamification_mechanics(tenant_id,brand_id,kind,title,config,starts_at,ends_at,total_budget,player_budget,control_pct,active,deposit_reward_enabled,created_by)
        values(${user.tenantId},${body.brandId},${body.kind},${JSON.stringify(body.title)}::jsonb,${JSON.stringify(body.config)}::jsonb,${body.startsAt},${body.endsAt ?? null},${body.totalBudget},${body.playerBudget},${body.controlPct},${body.active},${body.depositRewardEnabled},${user.id}) returning *`);
      await this.audit.log(tx, user.tenantId, user, "gamification.create", { type: "brand", id: body.brandId }, { mechanicId: r!.id, kind: body.kind, depositRewardEnabled: body.depositRewardEnabled }, ip);
      return view(r!);
    });
  }

  async patch(user: SessionUser, id: string, body: Partial<z.infer<typeof mechanicFields>>, ip?: string) {
    if (!UUID.test(id)) throw notFound("mecânica");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await one(tx, sql`select * from gamification_mechanics where id=${id}`);
      if (!cur || !allowedBrand(user, cur.brand_id)) throw notFound("mecânica");
      const merged = mechanicInput.parse({ brandId: cur.brand_id, kind: cur.kind, title: cur.title, config: cur.config, startsAt: new Date(cur.starts_at).toISOString(), endsAt: cur.ends_at ? new Date(cur.ends_at).toISOString() : null, totalBudget: Number(cur.total_budget), playerBudget: Number(cur.player_budget), controlPct: Number(cur.control_pct), active: cur.active, depositRewardEnabled: cur.deposit_reward_enabled, ...body });
      const r = await one(tx, sql`update gamification_mechanics set title=${JSON.stringify(merged.title)}::jsonb,config=${JSON.stringify(merged.config)}::jsonb,starts_at=${merged.startsAt},ends_at=${merged.endsAt ?? null},total_budget=${merged.totalBudget},player_budget=${merged.playerBudget},control_pct=${merged.controlPct},active=${merged.active},deposit_reward_enabled=${merged.depositRewardEnabled},updated_at=now() where id=${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "gamification.update", { type: "brand", id: cur.brand_id }, { mechanicId: id, changed: Object.keys(body) }, ip);
      return view(r!);
    });
  }

  private async player(tx: Tx, a: SiteAuth) {
    const p = await one(tx, sql`select id,self_excluded,self_excluded_until,rg_level,rg_hold_until,responsible_pause_active,responsible_pause_until,deposit_limit_active,device_id,document_hash from players where tenant_id=${a.tenantId} and brand_id=${a.brandId} and external_id=${a.externalId}`);
    if (!p) throw notFound("jogador");
    return p;
  }

  private blocked(p: Row) {
    const now = Date.now();
    if (p.self_excluded || (p.self_excluded_until && new Date(p.self_excluded_until).getTime() > now)) return "autoexcluido";
    if (Number(p.rg_level ?? 0) >= 2 || (p.rg_hold_until && new Date(p.rg_hold_until).getTime() > now)) return "risco_de_dano";
    if (p.responsible_pause_active || (p.responsible_pause_until && new Date(p.responsible_pause_until).getTime() > now)) return "pausa_responsavel";
    if (p.deposit_limit_active) return "limite_ativo";
    return null;
  }

  /** Only consume casino events that were already signed and processed by the event-ingestion API. */
  private async verifiedEventValue(tx: Tx, a: SiteAuth, event: z.infer<typeof eventSchema>): Promise<number | null> {
    if (event.event === "read_rg") return 1;
    if (event.event === "secure_account") return a.missionClaims.includes("secure_account") ? 1 : null;
    const raw = await one(tx, sql`select type, payload from events_raw
      where tenant_id=${a.tenantId} and brand_id=${a.brandId} and player_ext_id=${a.externalId}
        and event_id=${event.eventId} and status='processed' limit 1`);
    if (!raw) return null;
    const payload = raw.payload as Record<string, unknown>;
    if (event.event === "login") return raw.type === "login" ? 1 : null;
    if (event.event === "deposit") return raw.type === "deposito" && Number(payload.amount) > 0 ? 1 : null;
    if (event.event === "wager" || event.event === "spin") {
      if (raw.type === "aposta") return 1;
      if (raw.type === "resumo_apostas") {
        const bets = Number(payload.bets_count ?? 0);
        return Number.isSafeInteger(bets) && bets > 0 ? bets : null;
      }
      return null;
    }
    if (event.event === "win") {
      const payout = Number(payload.payout ?? 0);
      return (raw.type === "aposta" || raw.type === "resumo_apostas") && Number.isFinite(payout) && payout > 0 ? 1 : null;
    }
    if (event.event === "multiplier") {
      const multiplier = Number(payload.multiplier);
      return raw.type === "aposta" && Number.isFinite(multiplier) && multiplier >= 1 && multiplier <= 1000 ? multiplier : null;
    }
    return null;
  }

  private async participant(tx: Tx, a: SiteAuth, mechanic: Row, p: Row, create = true) {
    const blocked = this.blocked(p);
    if (blocked) return { entry: null, blocked };
    if (p.device_id || p.document_hash) {
      if(p.device_id)await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${mechanic.id}:device:${p.device_id}`},0))`);
      if(p.document_hash)await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${mechanic.id}:document:${p.document_hash}`},0))`);
      const linked = await one(tx, sql`select 1 from gamification_participants x join players q on q.id=x.player_id
        where x.mechanic_id=${mechanic.id} and x.player_id<>${p.id} and ((${p.device_id}::text is not null and q.device_id=${p.device_id}) or (${p.document_hash}::text is not null and q.document_hash=${p.document_hash})) limit 1`);
      if (linked) return { entry: null, blocked: "conta_vinculada" };
    }
    let entry = await one(tx, sql`select * from gamification_participants where mechanic_id=${mechanic.id} and player_id=${p.id} for update`);
    if (!entry && create) {
      const arm = inLocalControl(mechanic.id, p.id, Number(mechanic.control_pct)) ? "control" : "treated";
      entry = await one(tx, sql`insert into gamification_participants(tenant_id,brand_id,mechanic_id,player_id,arm) values(${a.tenantId},${a.brandId},${mechanic.id},${p.id},${arm}) on conflict(mechanic_id,player_id) do update set updated_at=now() returning *`);
    }
    return { entry, blocked: null };
  }

  async siteSnapshot(a: SiteAuth) {
    return this.db.withTenant(a.tenantId, async (tx) => {
      const p = await this.player(tx, a); const blocked = this.blocked(p);
      const ms = await rows(tx, sql`select * from gamification_mechanics where tenant_id=${a.tenantId} and brand_id=${a.brandId} and active and starts_at<=now() and (ends_at is null or ends_at>now()) order by kind,created_at`);
      const out = [];
      for (const m of ms) {
        if (blocked) { out.push({ id:m.id,kind:m.kind,title:m.title,config:m.config,eligible:false,blocked,arm:null,progress:0,score:0 }); continue; }
        const { entry, blocked: linked } = await this.participant(tx,a,m,p);
        if (linked || !entry) { out.push({ id:m.id,kind:m.kind,title:m.title,config:m.config,eligible:false,blocked:linked ?? "indisponivel",arm:null,progress:0,score:0 }); continue; }
        const balance = await this.balance(tx,a,p.id);
        const ranking = m.kind === "tournament" ? await this.ranking(tx,m.id,10) : [];
        const levels=Array.isArray((m.config as Record<string,unknown>).levels)?(m.config as Record<string,unknown>).levels as Record<string,unknown>[]:[];
        let points=Number(entry.score);
        if(m.kind==="levels"){
          const activePoints=await one(tx,sql`select coalesce(sum(amount),0)::numeric n from gamification_coin_ledger where mechanic_id=${m.id} and player_id=${p.id} and unit='point' and (expires_at is null or expires_at>now())`);
          points=Number(activePoints?.n??0);
          await tx.execute(sql`update gamification_participants set score=${points} where id=${entry.id}`);
        }
        const currentLevel=levels.filter((x)=>Number(x.threshold??0)<=points).sort((x,y)=>Number(x.threshold??0)-Number(y.threshold??0)).slice(-1)[0]??null;
        const probability = m.kind === "roulette" ? this.prizes(m.config).map((x) => ({ id:x.id, title:x.title, probability:x.weight / this.prizes(m.config).reduce((n,y)=>n+y.weight,0) })) : undefined;
        out.push({ id:m.id,kind:m.kind,title:m.title,config:m.config,eligible:true,blocked:null,arm:entry.arm,progress:Number(entry.progress),score:Number(entry.score),balance,ranking,probability,currentLevel });
      }
      return out;
    });
  }

  async event(a: SiteAuth, event: z.infer<typeof eventSchema>) {
    return this.db.withTenant(a.tenantId, async (tx) => {
      const p = await this.player(tx,a); const blocked = this.blocked(p);
      if (blocked) return { accepted: false, reason: blocked, granted: 0 };
      const verifiedValue = await this.verifiedEventValue(tx,a,event);
      if (verifiedValue === null) return { accepted: false, reason: "evento_nao_verificado", granted: 0 };
      // Serializa consumo de orçamento entre jogadores e com spin/loja/fechamento,
      // que também bloqueiam a mecânica antes de reservar seu orçamento.
      const ms = await rows(tx, sql`select * from gamification_mechanics where tenant_id=${a.tenantId} and brand_id=${a.brandId} and active and starts_at<=now() and (ends_at is null or ends_at>now()) and kind in ('challenge','coins','levels','tournament') order by id for update`);
      let granted = 0;
      for (const m of ms) {
        const cfg = m.config as Record<string, unknown>;
        const isDeposit = event.event === "deposit";
        if (isDeposit && (!m.deposit_reward_enabled || cfg.task !== "deposit_and_earn")) continue;
        const accepted = this.eventMatches(String(cfg.task ?? (m.kind === "tournament" ? cfg.metric ?? m.kind : m.kind)), event.event);
        if (!accepted) continue;
        const { entry, blocked: linked } = await this.participant(tx,a,m,p);
        if (linked || !entry || entry.arm !== "treated") continue;
        const maxMinutes = Number(cfg.dailyParticipationMinutes ?? 0);
        // Never trust browser supplied seconds. Count a bounded interval from server timestamps instead.
        const sameDay = entry.daily_key?.toString?.() === new Date().toISOString().slice(0,10);
        const seconds = sameDay ? Math.min(300, Math.max(0, Math.floor((Date.now() - new Date(entry.updated_at).getTime()) / 1000))) : 0;
        const participation = Number(sameDay ? entry.participation_seconds : 0);
        if (maxMinutes > 0 && participation + seconds > maxMinutes * 60) continue;
        const receipt = await one(tx,sql`insert into gamification_event_receipts(tenant_id,brand_id,mechanic_id,player_id,event_id) values(${a.tenantId},${a.brandId},${m.id},${p.id},${event.eventId}) on conflict(tenant_id,mechanic_id,event_id) do nothing returning event_id`);
        if(!receipt) continue;
        const value = verifiedValue;
        const progress = Number(entry.progress) + value;
        const scoreDelta = m.kind === "levels" ? Number(cfg.pointsPerEvent ?? value) : value;
        const score = Number(entry.score) + scoreDelta;
        const target = Number(cfg.target ?? 1);
        const reward = Number(cfg.rewardCoins ?? (m.kind === "coins" || m.kind === "levels" ? cfg.pointsPerEvent : 0) ?? 0);
        const finished = m.kind === "challenge" && progress >= target && !entry.completed_at;
        const canReward = (finished || m.kind === "coins" || m.kind === "levels") && reward > 0 && Number(entry.spent) + reward <= Number(m.player_budget) && await this.withinTotalBudget(tx,m,reward);
        await tx.execute(sql`update gamification_participants set progress=${progress},score=${score},participation_seconds=case when daily_key=current_date then participation_seconds+${seconds} else ${seconds} end,daily_key=current_date,updated_at=now(),completed_at=case when ${finished} then now() else completed_at end,spent=spent+${canReward ? reward : 0} where id=${entry.id}`);
        if (canReward) { await this.credit(tx,a,m,p.id,reward,m.kind === "challenge" ? "challenge" : m.kind === "coins" ? "coins" : "level",`game:${m.id}:${p.id}:${event.eventId}`,m.kind === "levels" ? "point" : "coin"); granted += reward; }
      }
      return { accepted: true, granted };
    });
  }

  private eventMatches(task: string, event: string) {
    if (task === event) return true;
    const map: Record<string,string[]> = { consecutive_logins:["login"], wager_and_earn:["wager"], deposit_and_earn:["deposit"], consecutive_wins:["win"], total_spins:["spin"], secure_account:["secure_account"], levels:["login","spin","win","secure_account"], coins:["login","spin","win","secure_account"], tournament:["login","spin","win","wager","multiplier"] };
    return (map[task] ?? map[event] ?? []).includes(event);
  }

  private async withinTotalBudget(tx: Tx, m: Row, amount: number) {
    const r = await one(tx, sql`select coalesce(sum(spent),0)::numeric n from gamification_participants where mechanic_id=${m.id}`);
    return Number(r?.n ?? 0) + amount <= Number(m.total_budget);
  }

  private async credit(tx: Tx, a: SiteAuth, m: Row, playerId: string, amount: number, reason: string, reference: string, unit="coin") {
    const cfg = m.config as Record<string, unknown>;
    const expiry = Number(unit === "point" ? cfg.pointsExpiryDays ?? 0 : cfg.coinExpiryDays ?? 0);
    await tx.execute(sql`insert into gamification_coin_ledger(tenant_id,brand_id,mechanic_id,player_id,unit,amount,reason,reference,expires_at)
      values(${a.tenantId},${a.brandId},${m.id},${playerId},${unit},${amount},${reason},${reference},case when ${expiry}>0 then now()+(${expiry}||' days')::interval else null end) on conflict(tenant_id,reference) do nothing`);
  }

  private async balance(tx: Tx, a: SiteAuth, playerId: string) {
    const r = await one(tx, sql`select coalesce(sum(amount),0)::text n from gamification_coin_ledger where tenant_id=${a.tenantId} and brand_id=${a.brandId} and player_id=${playerId} and unit='coin' and (expires_at is null or expires_at>now())`);
    return Number(r?.n ?? 0);
  }

  private prizes(config: unknown): { id: string; title: unknown; weight: number; coins: number }[] {
    const list = (config as Record<string,unknown>)?.prizes;
    if (!Array.isArray(list)) return [];
    return list.filter((x): x is Record<string,unknown> => !!x && typeof x === "object").map((x) => ({ id:String(x.id ?? ""), title:x.title ?? {}, weight:Math.max(0,Number(x.weight ?? 0)), coins:Math.max(0,Number(x.coins ?? 0)) })).filter((x)=>x.id && x.weight>0);
  }

  private async ranking(tx: Tx, mechanicId: string, limit: number) {
    const rs = await rows(tx, sql`select p.id, p.score, row_number() over(order by p.score desc,p.created_at asc)::int rank from gamification_participants p where p.mechanic_id=${mechanicId} and p.arm='treated' and p.blocked_reason is null order by p.score desc,p.created_at asc limit ${limit}`);
    return rs.map((r)=>({ rank:r.rank, score:Number(r.score), player:`Jogador ${String(r.id).slice(0,6)}` }));
  }

  async spin(a: SiteAuth) {
    return this.db.withTenant(a.tenantId, async (tx) => {
      const p = await this.player(tx,a); const blocked = this.blocked(p);
      if (blocked) throw forbidden("a roleta não está disponível para esta conta");
      const m = await one(tx,sql`select * from gamification_mechanics where tenant_id=${a.tenantId} and brand_id=${a.brandId} and kind='roulette' and active and starts_at<=now() and (ends_at is null or ends_at>now()) order by created_at desc limit 1 for update`);
      if (!m) throw notFound("roleta ativa");
      const { entry, blocked: linked } = await this.participant(tx,a,m,p);
      if (linked || !entry || entry.arm !== "treated") return { eligible:false, reason:linked ?? "controle" };
      const cfg = m.config as Record<string,unknown>, dailyLimit = Math.max(1,Number(cfg.dailyLimit ?? 1));
      const todays = entry.daily_key?.toString?.().slice(0,10) === new Date().toISOString().slice(0,10) ? Number(entry.spins_today) : 0;
      if (todays >= dailyLimit) return { eligible:false, reason:"limite_diario" };
      const prizes = this.prizes(cfg), total = prizes.reduce((n,x)=>n+x.weight,0);
      if (!total) throw badRequest("a roleta não tem prêmios configurados");
      const ticket = randomInt(total), prize = prizes.find((x)=>{ const before=prizes.slice(0,prizes.indexOf(x)).reduce((n,y)=>n+y.weight,0); return ticket < before+x.weight; }) ?? prizes[prizes.length-1]!;
      const amount = prize.coins;
      if (amount && (Number(entry.spent)+amount > Number(m.player_budget) || !(await this.withinTotalBudget(tx,m,amount)))) return { eligible:false, reason:"orcamento_esgotado" };
      await tx.execute(sql`update gamification_participants set spins_today=case when daily_key=current_date then spins_today+1 else 1 end,daily_key=current_date,spent=spent+${amount},score=score+1,updated_at=now() where id=${entry.id}`);
      if (amount) await this.credit(tx,a,m,p.id,amount,"roulette",`roulette:${m.id}:${p.id}:${new Date().toISOString().slice(0,10)}:${todays+1}`);
      return { eligible:true, prize:{ id:prize.id,title:prize.title,coins:amount }, probability:prize.weight/total };
    });
  }

  async buy(a: SiteAuth, itemId: string, idempotencyKey: string) {
    return this.db.withTenant(a.tenantId, async (tx) => {
      const p = await this.player(tx,a); const blocked = this.blocked(p);
      if (blocked) throw forbidden("a loja está indisponível para esta conta");
      const m = await one(tx,sql`select * from gamification_mechanics where tenant_id=${a.tenantId} and brand_id=${a.brandId} and kind='shop' and active and starts_at<=now() and (ends_at is null or ends_at>now()) order by created_at desc limit 1 for update`);
      if (!m) throw notFound("loja ativa");
      const previous=await one(tx,sql`select item_id,reward,status from gamification_shop_orders where tenant_id=${a.tenantId} and idempotency_key=${idempotencyKey}`);
      if(previous){if(previous.item_id!==itemId)throw badRequest("chave idempotente reutilizada para outro item");return {eligible:true,item:{id:itemId,reward:previous.reward},status:previous.status,balance:await this.balance(tx,a,p.id),duplicate:true};}
      const cfg=m.config as Record<string,unknown>, items=Array.isArray(cfg.items)?cfg.items as Record<string,unknown>[]:[];
      const item=items.find(x=>String(x.id)===itemId); if (!item) throw notFound("item");
      const {entry,blocked:linked}=await this.participant(tx,a,m,p); if(linked||!entry||entry.arm!=="treated") return {eligible:false,reason:linked??"controle"};
      const price=Number(item.costCoins); if(!Number.isFinite(price)||price<=0) throw badRequest("preço do item inválido");
      if(Number(entry.spent)+price>Number(m.player_budget)||!(await this.withinTotalBudget(tx,m,price))) throw badRequest("orçamento da loja esgotado");
      if(await this.balance(tx,a,p.id)<price) throw badRequest("saldo de moedas insuficiente");
      const count=await one(tx,sql`select count(*)::int n from gamification_shop_orders where mechanic_id=${m.id} and player_id=${p.id} and item_id=${itemId}`);
      if(Number(item.perPlayerLimit??1)>0&&Number(count?.n??0)>=Number(item.perPlayerLimit??1)) throw badRequest("limite por jogador atingido");
      const stock=Number(item.stock??-1), stockUsed=await one(tx,sql`select count(*)::int n from gamification_shop_orders where mechanic_id=${m.id} and item_id=${itemId}`);
      if(stock>=0&&Number(stockUsed?.n??0)>=stock) throw badRequest("estoque esgotado");
      const ref=idempotencyKey,reward=(item.reward&&typeof item.reward==="object"?item.reward:{}) as Record<string,unknown>;
      const rewardType=String(reward.type??"merchandise");let fulfillmentRef:string|null=null;let status="pending";let realCost=0;let costMapped=false;
      if(rewardType==="bonus"){
        const b=await one(tx,sql`select id,active,amount,amount_currency,type,value,code,rules_text from bonus_catalog where id=${String(reward.bonusId??"")} and brand_id=${a.brandId}`);
        if(!b?.active||b.amount==null||!b.amount_currency)throw badRequest("vincule um bônus ativo de valor fixo ao item");
        const fx=await rateToBase(tx,a.tenantId,b.amount_currency,new Date());const grantId=`gamification-shop:${m.id}:${p.id}:${ref}`;
        if(fx!=null){realCost=Number(b.amount)*fx;costMapped=true;}
        const ins=await one(tx,sql`insert into bonus_grants(tenant_id,brand_id,player_id,bonus_grant_id,bonus_id,bonus_type,amount,currency,amount_base,status,reason,granted_at)
          values(${a.tenantId},${a.brandId},${p.id},${grantId},${b.id},${b.type},${b.amount},${b.amount_currency},${fx==null?null:Number(b.amount)*fx}::numeric,'concedido',${`gamification_shop:${m.id}`},now()) on conflict(brand_id,bonus_grant_id) do nothing returning bonus_grant_id`);
        if(!ins)throw badRequest("este resgate já foi processado");fulfillmentRef=grantId;status="fulfilled";
      }else if(rewardType==="free_rounds"){
        const bonusId=String(reward.bonusId??"");const queued=await enqueueFreeRoundsForOffer(tx,{tenantId:a.tenantId,brandId:a.brandId,playerId:p.id,bonusId,messageId:`gamification-shop:${m.id}:${p.id}:${ref}`});
        if(!queued)throw badRequest("vincule um bônus ativo de rodadas grátis ao item");fulfillmentRef=queued;status="fulfilled";
        const action=await one(tx,sql`select oa.expected_cost,b.fs_currency from outbound_actions oa join bonus_catalog b on b.id=${String(reward.bonusId??"")} where oa.id=${queued}`);
        const fx=await rateToBase(tx,a.tenantId,action?.fs_currency,new Date());if(action?.expected_cost!=null&&fx!=null){realCost=Number(action.expected_cost)*fx;costMapped=true;}
      }else if(rewardType==="merchandise"||rewardType==="voucher"){
        if(reward.costBase!=null){realCost=Number(reward.costBase);if(!Number.isFinite(realCost)||realCost<0)throw badRequest("custo-base do item inválido");costMapped=true;}
      }else throw badRequest("tipo de recompensa da loja inválido");
      if(costMapped)reward.costBase=realCost;
      await tx.execute(sql`insert into gamification_shop_orders(tenant_id,brand_id,mechanic_id,player_id,item_id,idempotency_key,coins_spent,reward,status,fulfillment_ref) values(${a.tenantId},${a.brandId},${m.id},${p.id},${itemId},${idempotencyKey},${price},${JSON.stringify(reward)}::jsonb,${status},${fulfillmentRef})`);
      await tx.execute(sql`insert into gamification_coin_ledger(tenant_id,brand_id,mechanic_id,player_id,amount,reason,reference) values(${a.tenantId},${a.brandId},${m.id},${p.id},${-price},'purchase',${`shop:${ref}`})`);
      await tx.execute(sql`update gamification_participants set spent=spent+${price},real_cost=real_cost+${realCost},updated_at=now() where id=${entry.id}`);
      return { eligible:true,item:{id:itemId,title:item.title,reward:item.reward??{}},balance:await this.balance(tx,a,p.id) };
    });
  }

  async proof(user: SessionUser, brandId?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const filter=brandId?sql`and m.brand_id=${brandId}`:sql``;
      const ms=await rows(tx,sql`select m.id,m.brand_id,m.kind,m.title,m.starts_at,m.ends_at,p.player_id,p.arm,p.real_cost,
        exists(select 1 from gamification_shop_orders o where o.mechanic_id=m.id and o.player_id=p.player_id and o.reward->>'costBase' is null) as unknown_cost,
        coalesce(sum(d.net_profit),0)::numeric profit
        from gamification_mechanics m join gamification_participants p on p.mechanic_id=m.id
        left join player_profit_daily d on d.tenant_id=p.tenant_id and d.brand_id=p.brand_id and d.player_id=p.player_id and d.date>=m.starts_at::date and d.date<=coalesce(m.ends_at::date,current_date)
        where true ${filter} group by m.id,p.player_id,p.arm,p.real_cost order by m.created_at desc`);
      const groups=new Map<string,{row:Row;treated:number[];control:number[];cost:number;unknownCost:boolean}>();
      for(const r of ms){ if(!allowedBrand(user,r.brand_id)) continue; const g=groups.get(r.id)??{row:r,treated:[],control:[],cost:0,unknownCost:false}; (r.arm==="treated"?g.treated:g.control).push(Number(r.profit));g.cost+=Number(r.real_cost);g.unknownCost=g.unknownCost||Boolean(r.unknown_cost);groups.set(r.id,g); }
      return [...groups.values()].map(g=>{const mt=g.treated.length?g.treated.reduce((a,b)=>a+b,0)/g.treated.length:0, mc=g.control.length?g.control.reduce((a,b)=>a+b,0)/g.control.length:0; return {id:g.row.id,kind:g.row.kind,title:g.row.title,treated:g.treated.length,control:g.control.length,treatedProfit:mt,controlProfit:mc,incrementalProfit:(mt-mc)*g.treated.length,cost:g.cost,netIncrementalProfit:(mt-mc)*g.treated.length-g.cost,costCoverage:!g.unknownCost};});
    });
  }

  async history(user:SessionUser,brandId?:string){
    return this.db.withTenant(user.tenantId,async(tx)=>{
      const filter=brandId?sql`and l.brand_id=${brandId}`:sql``;
      const rs=await rows(tx,sql`select l.id,l.brand_id,l.mechanic_id,l.player_id,l.unit,l.amount,l.reason,l.reference,l.expires_at,l.created_at,m.kind,m.title
        from gamification_coin_ledger l left join gamification_mechanics m on m.id=l.mechanic_id where true ${filter} order by l.created_at desc limit 200`);
      return rs.filter(r=>allowedBrand(user,r.brand_id)).map(r=>({id:r.id,brandId:r.brand_id,mechanicId:r.mechanic_id,playerId:r.player_id,unit:r.unit,amount:String(r.amount),reason:r.reason,reference:r.reference,expiresAt:r.expires_at,createdAt:r.created_at,kind:r.kind,title:r.title}));
    });
  }

  async settle(user:SessionUser,id:string,ip?:string){
    if(!UUID.test(id))throw notFound("torneio");
    return this.db.withTenant(user.tenantId,async(tx)=>{
      const m=await one(tx,sql`select * from gamification_mechanics where id=${id} for update`);
      if(!m||m.kind!=="tournament"||!allowedBrand(user,m.brand_id))throw notFound("torneio");
      if(!m.ends_at||new Date(m.ends_at)>new Date())throw badRequest("aguarde o encerramento do torneio para fechar o ranking");
      const cfg=m.config as Record<string,unknown>,tiers=Array.isArray(cfg.prizes)?cfg.prizes as Record<string,unknown>[]:[];
      const winners=await rows(tx,sql`select gp.*,p.self_excluded,p.self_excluded_until,p.rg_level,p.rg_hold_until,p.responsible_pause_active,p.responsible_pause_until,p.deposit_limit_active,
        row_number() over(order by gp.score desc,gp.created_at asc)::int rank from gamification_participants gp join players p on p.id=gp.player_id
        where gp.mechanic_id=${id} and gp.arm='treated' and gp.blocked_reason is null order by gp.score desc,gp.created_at asc`);
      const paid=[];
      for(const winner of winners){
        if(this.blocked(winner))continue;
        const tier=tiers.find(x=>Number(x.rank??x.place)===Number(winner.rank));if(!tier)continue;
        const coins=Number(tier.coins??0);if(coins<=0||Number(winner.spent)+coins>Number(m.player_budget)||!(await this.withinTotalBudget(tx,m,coins)))continue;
        const existing=await one(tx,sql`select 1 from gamification_coin_ledger where tenant_id=${user.tenantId} and reference=${`tournament:${id}:${winner.player_id}`}`);
        if(existing)continue;
        await tx.execute(sql`update gamification_participants set spent=spent+${coins} where id=${winner.id}`);
        await this.credit(tx,{tenantId:user.tenantId,brandId:m.brand_id} as SiteAuth,m,winner.player_id,coins,"tournament",`tournament:${id}:${winner.player_id}`);
        paid.push({rank:winner.rank,playerId:winner.player_id,coins});
      }
      await this.audit.log(tx,user.tenantId,user,"gamification.tournament_settle",{type:"brand",id:m.brand_id},{mechanicId:id,paid:paid.length},ip);
      return {settled:true,paid};
    });
  }

  async gift(a: SiteAuth, recipientExternalId: string, amount: number, idempotencyKey: string) {
    return this.db.withTenant(a.tenantId, async (tx) => {
      const sender=await this.player(tx,a);if(this.blocked(sender))throw forbidden("presentes indisponíveis para esta conta");
      const m=await one(tx,sql`select * from gamification_mechanics where tenant_id=${a.tenantId} and brand_id=${a.brandId} and kind='coins' and active and starts_at<=now() and (ends_at is null or ends_at>now()) and coalesce((config->>'allowGifts')::boolean,false) order by created_at desc limit 1 for update`);
      if(!m)throw notFound("presentes desligados");
      const receiver=await one(tx,sql`select id,external_id,self_excluded,self_excluded_until,rg_level,rg_hold_until,responsible_pause_active,responsible_pause_until,deposit_limit_active,device_id,document_hash from players where tenant_id=${a.tenantId} and brand_id=${a.brandId} and external_id=${recipientExternalId}`);
      if(!receiver||String(receiver.id)===String(sender.id)||this.blocked(receiver))throw forbidden("destinatário não elegível");
      const s=await this.participant(tx,a,m,sender),r=await this.participant(tx,a,m,receiver);
      if(s.blocked||r.blocked||!s.entry||!r.entry||s.entry.arm!=="treated"||r.entry.arm!=="treated")throw forbidden("presentes não disponíveis para este grupo");
      if(amount>Number(m.player_budget)||!(await this.withinTotalBudget(tx,m,amount)))throw badRequest("limite de presentes da mecânica excedido");
      if(await this.balance(tx,a,sender.id)<amount)throw badRequest("saldo de moedas insuficiente");
      const base=`gift:${m.id}:${idempotencyKey}`;
      await tx.execute(sql`insert into gamification_coin_ledger(tenant_id,brand_id,mechanic_id,player_id,amount,reason,reference) values(${a.tenantId},${a.brandId},${m.id},${sender.id},${-amount},'gift',${base+":out"}) on conflict(tenant_id,reference) do nothing`);
      await tx.execute(sql`insert into gamification_coin_ledger(tenant_id,brand_id,mechanic_id,player_id,amount,reason,reference) values(${a.tenantId},${a.brandId},${m.id},${receiver.id},${amount},'gift',${base+":in"}) on conflict(tenant_id,reference) do nothing`);
      return {sent:amount,balance:await this.balance(tx,a,sender.id)};
    });
  }

  async siteAuth(req: Request): Promise<SiteAuth> {
    const pub=String(req.headers["x-brand-key"]??"");
    const k=await this.channels.siteKey(pub||undefined,(req.ip??"?").replace(/^::ffff:/,""));
    const bearer=/^Bearer (.+)$/.exec(String(req.headers.authorization??""));
    const token=verifyPlayerToken(k.secret,pub,bearer?.[1]);
    if(!token.ok) throw new ApiException(401,`token_${token.reason}`,"token do jogador inválido ou expirado");
    const auth={tenantId:k.tenantId,brandId:k.brandId,externalId:token.externalId,secret:k.secret,publicKey:pub,missionClaims:token.missionClaims};
    await this.channels.siteResolvePlayer(auth,token.externalId);
    return auth;
  }
}

@Controller()
export class GamificationController {
  constructor(private readonly service: GamificationService) {}
  @Get("gamification") @RequirePermission("profit.read") list(@CurrentUser() u:SessionUser,@Query("brandId") b?:string){return this.service.list(u,b);}
  @Post("gamification") @RequirePermission("profit.manage") create(@CurrentUser() u:SessionUser,@Body() b:unknown,@Req() r:Request){return this.service.create(u,parseBody(mechanicInput,b),r.ip);}
  @Patch("gamification/:id") @RequirePermission("profit.manage") patch(@CurrentUser() u:SessionUser,@Param("id") id:string,@Body() b:unknown,@Req() r:Request){return this.service.patch(u,id,parseBody(mechanicFields.partial(),b),r.ip);}
  @Get("gamification/proof") @RequirePermission("profit.read") proof(@CurrentUser() u:SessionUser,@Query("brandId") b?:string){return this.service.proof(u,b);}
  @Get("gamification/history") @RequirePermission("profit.read") history(@CurrentUser() u:SessionUser,@Query("brandId") b?:string){return this.service.history(u,b);}
  @Post("gamification/:id/settle") @RequirePermission("profit.manage") settle(@CurrentUser() u:SessionUser,@Param("id") id:string,@Req() r:Request){return this.service.settle(u,id,r.ip);}
  @Public() @Get("public/site/gamification") async site(@Req() r:Request){const a=await this.service.siteAuth(r);return this.service.siteSnapshot(a);}
  @Public() @Post("public/site/gamification/events") async event(@Req() r:Request,@Body() b:unknown){return this.service.event(await this.service.siteAuth(r),parseBody(eventSchema,b));}
  @Public() @Post("public/site/gamification/roulette/spin") async spin(@Req() r:Request){return this.service.spin(await this.service.siteAuth(r));}
  @Public() @Post("public/site/gamification/shop/:itemId/buy") async buy(@Req() r:Request,@Param("itemId") id:string,@Body() b:unknown){return this.service.buy(await this.service.siteAuth(r),id,parseBody(shopBuySchema,b).idempotencyKey);}
  @Public() @Post("public/site/gamification/gift") async gift(@Req() r:Request,@Body() b:unknown){const x=parseBody(giftSchema,b);return this.service.gift(await this.service.siteAuth(r),x.recipient,x.amount,x.idempotencyKey);}
}
