import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { ApiException, badRequest, forbidden, iso, notFound } from "../common/http.js";
import { allowedBrand, can } from "../auth/permissions.js";
import { now as clockNow } from "../common/clock.js";
import { DAY_MS, DEFAULT_MONEY, localDay, localHour, money2, moneyOf, userTimezone, UUID, whaleRanks } from "./common.js";
import { ROLE_PERMISSIONS } from "../auth/permissions.js";
import type { Role } from "@crm/shared";

/** Secoes da fila (ordem = prioridade; 7 tem prioridade de exibicao, mas fica isolada). */
export const QUEUE_SECTIONS = {
  1: "baleias_esfriando",
  2: "atrasados_no_ritmo",
  3: "janela_2o_deposito",
  4: "vip_ignora_automacao",
  5: "deposito_pendente",
  6: "tarefas_vencidas",
  7: "contato_de_cuidado",
} as const;
export type QueueSection = keyof typeof QUEUE_SECTIONS;

export const QUEUE_OUTCOMES = ["contatado", "sem_resposta", "nao_quis", "depositou", "nao_contatar_hoje"] as const;
export const outcomeSchema = z.object({ status: z.enum(QUEUE_OUTCOMES), note: z.string().trim().max(1000).optional() });
export const reassignSchema = z.object({ userId: z.string().uuid() });

const SUGGESTED: Record<QueueSection, string> = {
  1: "abrir_conversa", 2: "roteiro_reativacao", 3: "roteiro_segundo_deposito", 4: "contato_humano", 5: "ajudar_no_pagamento", 6: "concluir_tarefa", 7: "roteiro_de_cuidado",
};

interface Candidate {
  playerId: string;
  brandId: string;
  section: QueueSection;
  reasonCode: string;
  reasonArgs: Record<string, unknown>;
  valueBase: number;
  predicted90Base: number;
  offerAllowed: boolean;
}

/** VIP = selo ouro/diamante ou baleia precoce. */
const VIP_SQL = sql`(p.value_tier in ('ouro','diamante') or p.early_whale_at is not null)`;

/**
 * Fila do dia (spec fase4 §1): quem contatar hoje, por que e com o que, ordenado por dinheiro em jogo.
 * Gerada as 08:00 no fuso do usuario (agendador; ou no 1o acesso do dia) e atualizada em tempo real: cada evento do jogador
 * reavalia o item dele e um item novo entra com destaque (is_new) + WS `queue.item.added` para o atendente.
 * Um jogador aparece em UMA secao (a de maior prioridade 1->6); risco de dano nivel 3 vai SO para a 7, sem acao de oferta.
 */
@Injectable()
export class DailyQueueService {
  private readonly log = new Logger("DailyQueue");
  private lastDue = 0;

  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly realtime: RealtimeService) {}

  /** Candidatos de um usuario (carteira = players.assignee_id; tarefas = player_tasks.assignee_id). */
  async candidates(tx: Tx, userId: string, now: Date, onlyPlayer?: string): Promise<Candidate[]> {
    const u = await one(tx, sql`select brand_ids, role from users where id = ${userId} and active`);
    if (!u) return [];
    // Dono/gerente (teams.manage) nao tem carteira propria: a fila dele cobre tambem os jogadores sem responsavel.
    const manager = (ROLE_PERMISSIONS[u.role as Role] ?? []).includes("teams.manage");
    const ownerCond = manager ? sql`(p.assignee_id = ${userId} or p.assignee_id is null)` : sql`p.assignee_id = ${userId}`;
    const brandIds: string[] | null = u.brand_ids ?? null;
    const brandCond = brandIds ? sql`p.brand_id = any(${arr(brandIds)}::uuid[])` : sql`true`;
    const playerCond = onlyPlayer ? sql`p.id = ${onlyPlayer}` : sql`true`;
    const N = sql`${now.toISOString()}::timestamptz`;
    const ps = await rows(tx, sql`
      select p.id, p.brand_id, p.temperature, p.risk_score, p.revenue_at_risk_base::float8 as risk_base, p.value_tier, p.deposit_count,
             p.first_deposit_at, p.last_deposit_at, p.avg_interval_days::float8 as interval, p.deposits_7d, p.rg_level, p.rg_hold_until,
             p.bonus_hunter, p.early_whale_at, p.early_whale_score::float8 as ew, p.ignores_automation_at,
             p.total_deposited_base::float8 as total_base,
             (select count(*) from transactions t where t.player_id = p.id and t.kind = 'deposit' and t.status = 'falhou' and t.first_seen_at > ${N} - interval '7 days')::int as failed7,
             (select count(*) from transactions t where t.player_id = p.id and t.kind = 'deposit' and t.status = 'confirmado'
                and t.occurred_at > ${N} - interval '35 days' and t.occurred_at <= ${N} - interval '7 days')::int as prev28,
             (select coalesce(sum(t.amount_base), 0)::float8 from transactions t where t.player_id = p.id and t.kind = 'deposit' and t.status in ('iniciado','falhou')
                and t.first_seen_at > ${N} - interval '24 hours'
                and not exists (select 1 from transactions c where c.player_id = p.id and c.kind = 'deposit' and c.status = 'confirmado' and c.occurred_at >= t.first_seen_at)) as pending_base,
             (select count(*) from transactions t where t.player_id = p.id and t.kind = 'deposit' and t.status in ('iniciado','falhou')
                and t.first_seen_at > ${N} - interval '24 hours'
                and not exists (select 1 from transactions c where c.player_id = p.id and c.kind = 'deposit' and c.status = 'confirmado' and c.occurred_at >= t.first_seen_at))::int as pending_n
      from players p
      where ${ownerCond} and ${brandCond} and ${playerCond} and not p.self_excluded`);
    // Ranking da casa inteira, apenas para as casas dos jogadores candidatos.
    const top = new Set<string>();
    for (const brandId of new Set(ps.map((p) => p.brand_id as string))) {
      for (const id of (await whaleRanks(tx, brandId, now)).keys()) top.add(id);
    }
    // VIP que ignora a automacao: 3 mensagens automaticas seguidas sem resposta nem deposito em 7 dias.
    await this.refreshIgnoresAutomation(tx, ps.filter((p) => p.value_tier === "ouro" || p.value_tier === "diamante" || p.early_whale_at), now);
    const ign = new Set((await rows(tx, sql`select id from players p where ${ownerCond} and ignores_automation_at is not null`)).map((r) => r.id));
    const tasks = await rows(tx, sql`
      select t.player_id, p.brand_id, count(*)::int as n, min(t.due_at) as due, p.revenue_at_risk_base::float8 as risk_base, p.rg_level,
             p.rg_hold_until, p.bonus_hunter, p.self_excluded
      from player_tasks t join players p on p.id = t.player_id
      where t.assignee_id = ${userId} and t.status = 'aberta' and t.due_at < ${N} and ${brandCond} and ${playerCond}
      group by t.player_id, p.brand_id, p.revenue_at_risk_base, p.rg_level, p.rg_hold_until, p.bonus_hunter, p.self_excluded`);
    const out = new Map<string, Candidate>();
    const offerOk = (p: Row) => Number(p.rg_level) < 2 && !p.bonus_hunter && !(p.rg_hold_until && new Date(p.rg_hold_until) > now);
    const predicted90 = (p: Row) => {
      const ticket = p.deposit_count ? Number(p.total_base) / p.deposit_count : 0;
      const rhythm = p.interval && p.interval > 0 ? p.interval : 3;
      return ticket * Math.min(90 / Math.max(rhythm, 1), 90);
    };
    const put = (c: Candidate) => {
      const cur = out.get(c.playerId);
      if (cur?.section === 7) return;
      if (!cur || c.section === 7 || c.section < cur.section) out.set(c.playerId, c);
    };
    for (const p of ps) {
      const base = { playerId: p.id, brandId: p.brand_id, predicted90Base: predicted90(p), offerAllowed: offerOk(p) };
      const risk = Number(p.risk_base);
      if (Number(p.rg_level) >= 3) {
        put({ ...base, section: 7, reasonCode: "risco_de_dano_nivel_3", reasonArgs: {}, valueBase: 0, offerAllowed: false });
        continue;
      }
      const cooling = ["morno", "frio", "congelado"].includes(p.temperature) || Number(p.risk_score) > 50;
      const whale = top.has(p.id) || p.value_tier === "ouro" || p.value_tier === "diamante";
      if (whale && cooling) put({ ...base, section: 1, reasonCode: "baleia_esfriando", reasonArgs: { temperature: p.temperature, risk: p.risk_score, top50: top.has(p.id) }, valueBase: risk });
      else if (p.early_whale_at && now.getTime() - new Date(p.early_whale_at).getTime() < 15 * DAY_MS) {
        put({ ...base, section: 1, reasonCode: "baleia_precoce", reasonArgs: { score: p.ew }, valueBase: Math.max(risk, base.predicted90Base / 3) });
      }
      if (p.deposit_count >= 2) {
        const signals: string[] = [];
        const days = p.last_deposit_at ? (now.getTime() - new Date(p.last_deposit_at).getTime()) / DAY_MS : 0;
        if (p.interval && days >= 1.5 * Math.max(p.interval, 0.5)) signals.push("atraso");
        if (["morno", "frio", "congelado"].includes(p.temperature)) signals.push("esfriando");
        if (p.failed7 > 0) signals.push("deposito_falhou");
        if (p.prev28 > 0 && p.deposits_7d < p.prev28 / 4) signals.push("tendencia_queda");
        if (Number(p.risk_score) >= 50) signals.push("risco_alto");
        if (signals.length >= 2) put({ ...base, section: 2, reasonCode: "atrasado_no_ritmo", reasonArgs: { signals, days: Math.round(days * 10) / 10, rhythm: p.interval }, valueBase: risk });
      }
      if (p.deposit_count === 1 && p.first_deposit_at && now.getTime() - new Date(p.first_deposit_at).getTime() < 48 * 3_600_000) {
        const hoursLeft = 48 - (now.getTime() - new Date(p.first_deposit_at).getTime()) / 3_600_000;
        put({ ...base, section: 3, reasonCode: "janela_2o_deposito", reasonArgs: { hoursLeft: Math.round(hoursLeft * 10) / 10 }, valueBase: Math.max(risk, Number(p.total_base)) });
      }
      if (ign.has(p.id)) put({ ...base, section: 4, reasonCode: "vip_ignora_automacao", reasonArgs: {}, valueBase: Math.max(risk, base.predicted90Base / 3) });
      if (p.pending_n > 0) put({ ...base, section: 5, reasonCode: "deposito_pendente", reasonArgs: { count: p.pending_n }, valueBase: Math.max(risk, Number(p.pending_base)) });
    }
    for (const t of tasks) {
      if (t.self_excluded) continue;
      if (Number(t.rg_level) >= 3) {
        put({ playerId: t.player_id, brandId: t.brand_id, section: 7, reasonCode: "risco_de_dano_nivel_3", reasonArgs: {}, valueBase: 0, predicted90Base: 0, offerAllowed: false });
        continue;
      }
      put({
        playerId: t.player_id, brandId: t.brand_id, section: 6, reasonCode: "tarefa_vencida", reasonArgs: { count: t.n, dueAt: iso(t.due) },
        valueBase: Number(t.risk_base), predicted90Base: 0, offerAllowed: Number(t.rg_level) < 2 && !t.bonus_hunter && !(t.rg_hold_until && new Date(t.rg_hold_until) > now),
      });
    }
    return [...out.values()].sort((a, b) => (a.section === 7 ? -1 : 0) - (b.section === 7 ? -1 : 0) || b.valueBase - a.valueBase || b.predicted90Base - a.predicted90Base);
  }

  /** Marca/desmarca "VIP ignora automacao" (sai da regua automatica enquanto marcado). */
  private async refreshIgnoresAutomation(tx: Tx, vips: Row[], now: Date) {
    for (const p of vips) {
      const last = await rows(tx, sql`
        select id, created_at, replied_at from outbound_messages
        where player_id = ${p.id} and source_type in ('journey','campaign') and status in ('enviada','entregue','lida')
          and created_at > ${now}::timestamptz - interval '7 days' order by created_at desc limit 3`);
      let ignores = false;
      if (last.length === 3 && last.every((m) => !m.replied_at)) {
        const first = last[2]!.created_at;
        const reply = await one(tx, sql`select 1 from inbound_messages i join players pp on pp.phone_hash = i.phone_hash and pp.id = ${p.id} where i.brand_id = pp.brand_id and i.at > ${first} limit 1`);
        const dep = await one(tx, sql`select 1 from transactions where player_id = ${p.id} and kind = 'deposit' and status = 'confirmado' and occurred_at > ${first} limit 1`);
        ignores = !reply && !dep;
      }
      if (ignores && !p.ignores_automation_at) await tx.execute(sql`update players set ignores_automation_at = ${now} where id = ${p.id}`);
      if (!ignores && p.ignores_automation_at) await tx.execute(sql`update players set ignores_automation_at = null where id = ${p.id}`);
    }
  }

  /** Gera/atualiza a fila do usuario no dia (fuso dele). Respeita o maximo de itens (a secao 7 nao conta). */
  async generate(tx: Tx, tenantId: string, userId: string, now: Date): Promise<{ day: string; added: string[] }> {
    const tz = await userTimezone(tx, userId);
    const day = localDay(now, tz);
    const existing = await one(tx, sql`select generated_at from queue_days where user_id = ${userId} and day = ${day}::date`);
    const max = await this.maxItems(tx, userId);
    const cands = await this.candidates(tx, userId, now);
    const items = await rows(tx, sql`select id, player_id, section, status from queue_items where user_id = ${userId} and day = ${day}::date`);
    const have = new Map(items.map((i) => [i.player_id as string, i]));
    let count = items.filter((i) => i.section !== 7).length;
    const added: string[] = [];
    for (const c of cands) {
      const cur = have.get(c.playerId);
      if (cur) {
        // Jogador que passou a nivel 3: vai SO para a 7, sem oferta, mesmo que ja tratado.
        if (c.section === 7 || cur.status === "aberto") await this.update(tx, cur.id, c);
        continue;
      }
      if (c.section !== 7 && count >= max) continue;
      await tx.execute(sql`
        insert into queue_items (tenant_id, brand_id, player_id, user_id, day, section, reason_code, reason_args, value_base, predicted90_base, offer_allowed, is_new, created_at)
        values (${tenantId}, ${c.brandId}, ${c.playerId}, ${userId}, ${day}::date, ${c.section}, ${c.reasonCode}, ${JSON.stringify(c.reasonArgs)}::jsonb,
                ${c.valueBase}, ${c.predicted90Base}, ${c.offerAllowed}, ${!!existing}, ${now})
        on conflict (user_id, day, player_id) do nothing`);
      if (c.section !== 7) count++;
      added.push(c.playerId);
    }
    // Item cujo jogador agora e nivel 3 (sem estar na lista de candidatos por outro motivo) tambem perde a oferta.
    await tx.execute(sql`
      update queue_items q set section = 7, reason_code = 'risco_de_dano_nivel_3', offer_allowed = false, updated_at = now()
      from players p where p.id = q.player_id and q.user_id = ${userId} and q.day = ${day}::date and p.rg_level >= 3 and q.section <> 7`);
    if (!existing) await tx.execute(sql`insert into queue_days (tenant_id, user_id, day, generated_at) values (${tenantId}, ${userId}, ${day}::date, ${now}) on conflict do nothing`);
    return { day, added: existing ? added : [] };
  }

  private async update(tx: Tx, id: string, c: Candidate) {
    await tx.execute(sql`
      update queue_items set section = ${c.section}, reason_code = ${c.reasonCode}, reason_args = ${JSON.stringify(c.reasonArgs)}::jsonb,
             value_base = ${c.valueBase}, predicted90_base = ${c.predicted90Base}, offer_allowed = ${c.offerAllowed}, updated_at = now()
      where id = ${id}`);
  }

  private async maxItems(tx: Tx, userId: string): Promise<number> {
    const b = await one(tx, sql`select b.settings from brands b, users u where u.id = ${userId} and (u.brand_ids is null or b.id = any(u.brand_ids)) order by b.created_at limit 1`);
    return moneyOf(b?.settings).queueMaxItems ?? DEFAULT_MONEY.queueMaxItems;
  }

  /** Tempo real: reavalia o item de UM jogador na fila do responsavel (so se a fila do dia ja foi gerada). */
  async refreshPlayer(tenantId: string, playerId: string): Promise<void> {
    const now = clockNow();
    const res = await this.db.withTenant(tenantId, async (tx) => {
      const p = await one(tx, sql`select assignee_id, brand_id from players where id = ${playerId}`);
      if (!p?.assignee_id) return null;
      const tz = await userTimezone(tx, p.assignee_id);
      const day = localDay(now, tz);
      if (!(await one(tx, sql`select 1 from queue_days where user_id = ${p.assignee_id} and day = ${day}::date`))) return null;
      const [c] = await this.candidates(tx, p.assignee_id, now, playerId);
      if (!c) return null;
      const cur = await one(tx, sql`select id, status, section from queue_items where user_id = ${p.assignee_id} and day = ${day}::date and player_id = ${playerId}`);
      if (cur) {
        if (c.section === 7 || cur.status === "aberto") await this.update(tx, cur.id, c);
        return cur.section !== c.section && c.section === 7 ? { userId: p.assignee_id, brandId: p.brand_id, c } : null;
      }
      const n = await one(tx, sql`select count(*)::int as n from queue_items where user_id = ${p.assignee_id} and day = ${day}::date and section <> 7`);
      if (c.section !== 7 && (n?.n ?? 0) >= (await this.maxItems(tx, p.assignee_id))) return null;
      await tx.execute(sql`
        insert into queue_items (tenant_id, brand_id, player_id, user_id, day, section, reason_code, reason_args, value_base, predicted90_base, offer_allowed, is_new, created_at)
        values (${tenantId}, ${c.brandId}, ${playerId}, ${p.assignee_id}, ${day}::date, ${c.section}, ${c.reasonCode}, ${JSON.stringify(c.reasonArgs)}::jsonb,
                ${c.valueBase}, ${c.predicted90Base}, ${c.offerAllowed}, true, ${now})
        on conflict (user_id, day, player_id) do nothing`);
      return { userId: p.assignee_id, brandId: p.brand_id, c };
    });
    if (res) {
      this.realtime.emitUser(res.userId, {
        type: "queue.item.added", brandId: res.brandId, playerId, section: res.c.section, sectionKey: QUEUE_SECTIONS[res.c.section], reason: res.c.reasonCode, at: now.toISOString(),
      });
    }
  }

  private async view(tx: Tx, userId: string, day: string, timezone: string) {
    const snapshotNow = clockNow();
    const items = await rows(tx, sql`
      select q.*, p.name, p.external_id, p.phone_cc, p.phone_last4, p.temperature, p.risk_score, p.value_tier, p.rg_level,
             case when p.registered_at <= snap.snapshot_at then p.registered_at end as registered_at,
             case when p.first_deposit_at <= snap.snapshot_at then p.first_deposit_at end as first_deposit_at,
             (select max(t.occurred_at) from transactions t where t.player_id = p.id and t.brand_id = p.brand_id
               and t.kind = 'deposit' and t.status = 'confirmado' and t.occurred_at <= snap.snapshot_at) as last_deposit_at,
             snap.snapshot_at
      from queue_items q join players p on p.id = q.player_id
      cross join lateral (select least(((${day}::date + 1)::timestamp at time zone ${timezone}) - interval '1 millisecond', ${snapshotNow.toISOString()}::timestamptz) as snapshot_at) snap
      where q.user_id = ${userId} and q.day = ${day}::date order by q.section, q.value_base desc, q.predicted90_base desc`);
    const sections = (Object.keys(QUEUE_SECTIONS).map(Number) as QueueSection[]).map((s) => {
      const list = items.filter((i) => i.section === s);
      return {
        section: s, key: QUEUE_SECTIONS[s], count: list.length, open: list.filter((i) => i.status === "aberto").length,
        items: list.map((i) => ({
          id: i.id, brandId: i.brand_id, status: i.status, isNew: i.is_new, createdAt: iso(i.created_at), outcomeAt: iso(i.outcome_at),
          player: {
            id: i.player_id, name: i.name ?? null, externalId: i.external_id,
            phoneMasked: i.phone_last4 ? `••••${i.phone_last4}` : null, temperature: i.temperature,
            riskScore: i.risk_score, valueTier: i.value_tier ?? null,
            registeredAt: iso(i.registered_at), firstDepositAt: iso(i.first_deposit_at), lastDepositAt: iso(i.last_deposit_at),
            daysSinceLastDeposit: i.last_deposit_at
              ? Math.max(0, Math.floor((Date.parse(`${localDay(i.snapshot_at, timezone)}T00:00:00Z`) - Date.parse(`${localDay(i.last_deposit_at, timezone)}T00:00:00Z`)) / DAY_MS))
              : null,
          },
          reason: { code: i.reason_code, args: i.reason_args }, valueAtStakeBase: money2(i.value_base), predicted90Base: money2(i.predicted90_base),
          suggestedAction: SUGGESTED[s],
          // Secao 7 (cuidado) e nivel de dano >= 2 / cacador de bonus: nunca ha botao de oferta/bonus.
          offerAllowed: s !== 7 && i.offer_allowed && Number(i.rg_level) < 2,
          actions: [...["abrir_conversa", "roteiro", "criar_tarefa", "nao_contatar_hoje"], ...(s !== 7 && i.offer_allowed && Number(i.rg_level) < 2 ? ["oferta"] : [])],
        })),
      };
    });
    const total = items.length;
    const treated = items.filter((i) => i.status !== "aberto").length;
    return { day, userId, total, treated, treatedPct: total ? Math.round((treated / total) * 1000) / 10 : null, sections };
  }

  /** GET /queue: fila do usuario (ou de outro, com teams.manage). Gera na hora se ainda nao houver a do dia e atualiza. */
  async get(user: SessionUser, q: { userId?: string; day?: string }) {
    const target = q.userId ?? user.id;
    if (!UUID.test(target)) throw notFound("usuario");
    if (target !== user.id && !can(user, "teams.manage")) throw forbidden("so o gerente ve a fila de outro atendente");
    if (q.day && !/^\d{4}-\d{2}-\d{2}$/.test(q.day)) throw badRequest("dia invalido (YYYY-MM-DD)");
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (!(await one(tx, sql`select 1 from users where id = ${target}`))) throw notFound("usuario");
      const tz = await userTimezone(tx, target);
      const today = localDay(clockNow(), tz);
      const day = q.day ?? today;
      if (day === today) await this.generate(tx, user.tenantId, target, clockNow());
      return this.view(tx, target, day, tz);
    });
  }

  /** Visao do gerente: filas de todos os atendentes do dia, itens nao tratados e jogadores sem responsavel. */
  async overview(user: SessionUser, q: { day?: string }) {
    if (!can(user, "teams.manage")) throw forbidden("permissao necessaria: teams.manage");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const day = q.day ?? localDay(clockNow(), await userTimezone(tx, user.id));
      const brandCond = user.brandIds === "all" ? sql`true` : sql`q.brand_id = any(${arr(user.brandIds)}::uuid[])`;
      const r = await rows(tx, sql`
        select u.id, u.name, u.role, count(q.id)::int as total, count(q.id) filter (where q.status = 'aberto')::int as open,
               count(q.id) filter (where q.status = 'depositou')::int as deposited, count(q.id) filter (where q.section = 7)::int as care
        from users u left join queue_items q on q.user_id = u.id and q.day = ${day}::date and ${brandCond}
        where u.active group by u.id order by u.name`);
      const unassigned = await one(tx, sql`
        select count(*)::int as n from players p where p.assignee_id is null and p.deposit_count > 0 and not p.self_excluded
          and ${user.brandIds === "all" ? sql`true` : sql`p.brand_id = any(${arr(user.brandIds)}::uuid[])`}`);
      return {
        day,
        agents: r.filter((x) => x.total > 0 || x.role === "agent").map((x) => ({ user: { id: x.id, name: x.name, role: x.role }, total: x.total, open: x.open, treated: x.total - x.open, deposited: x.deposited, care: x.care })),
        untreated: r.reduce((a, x) => a + x.open, 0),
        unassignedDepositors: unassigned?.n ?? 0,
      };
    });
  }

  private async loadItem(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!UUID.test(id)) throw notFound("item");
    const it = await one(tx, sql`select * from queue_items where id = ${id}`);
    if (!it || !allowedBrand(user, it.brand_id)) throw notFound("item");
    if (it.user_id !== user.id && !can(user, "teams.manage")) throw forbidden("item da fila de outro atendente");
    return it;
  }

  /** Concluir item. "depositou" liga o deposito (desde a entrada do item) ao atendente: vinculo de atribuicao do 提成. */
  async outcome(user: SessionUser, id: string, b: z.infer<typeof outcomeSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const it = await this.loadItem(tx, user, id);
      const now = clockNow();
      let txId: string | null = null;
      if (b.status === "depositou") {
        const dayStart = new Date(new Date(it.created_at).getTime() - 12 * 3_600_000);
        // Serializa a atribuição por jogador/casa. Sem isso, duas conclusões
        // concorrentes podem selecionar e creditar o mesmo depósito.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${it.brand_id}:${it.player_id}`}, 0))`);
        const dep = await one(tx, sql`
          select transaction_id from transactions where player_id = ${it.player_id} and kind = 'deposit' and status = 'confirmado'
            and occurred_at >= ${dayStart} and occurred_at <= ${now}
            and not exists (select 1 from queue_items q where q.attributed_transaction_id = transactions.transaction_id and q.brand_id = transactions.brand_id and q.id <> ${id})
          order by occurred_at desc limit 1`);
        if (!dep) throw new ApiException(HttpStatus.CONFLICT, "no_deposit_found", "nenhum deposito confirmado do jogador desde a entrada do item na fila");
        txId = dep.transaction_id;
      }
      await tx.execute(sql`
        update queue_items set status = ${b.status}, outcome_at = ${now}, outcome_by = ${user.id}, attributed_transaction_id = ${txId}, updated_at = now()
        where id = ${id}`);
      if (b.status !== "nao_contatar_hoje" && b.status !== "sem_resposta") {
        await tx.execute(sql`
          insert into contact_log (tenant_id, brand_id, player_id, user_id, channel, direction, note, at)
          values (${user.tenantId}, ${it.brand_id}, ${it.player_id}, ${user.id}, 'outro', 'saida', ${`fila_do_dia:${b.status}${b.note ? " — " + b.note.slice(0, 200) : ""}`}, ${now})`);
      }
      await this.audit.log(tx, user.tenantId, user, "queue.outcome", { type: "player", id: it.player_id }, { itemId: id, status: b.status, transactionId: txId }, ip);
      return { id, status: b.status, outcomeAt: now.toISOString(), attributedTransactionId: txId };
    });
  }

  /** Redistribuir (gerente): passa o item para a fila de outro atendente no mesmo dia. */
  async reassign(user: SessionUser, id: string, b: z.infer<typeof reassignSchema>, ip?: string) {
    if (!can(user, "teams.manage")) throw forbidden("permissao necessaria: teams.manage");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const it = await this.loadItem(tx, user, id);
      const u = await one(tx, sql`select id, brand_ids from users where id = ${b.userId} and active`);
      if (!u || (u.brand_ids && !(u.brand_ids as string[]).includes(it.brand_id))) throw badRequest("atendente sem acesso a esta casa");
      if (await one(tx, sql`select 1 from queue_items where user_id = ${b.userId} and day = (select day from queue_items where id = ${id}) and player_id = ${it.player_id}`)) {
        throw new ApiException(HttpStatus.CONFLICT, "already_in_queue", "o jogador ja esta na fila deste atendente");
      }
      await tx.execute(sql`update queue_items set user_id = ${b.userId}, is_new = true, updated_at = now() where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "queue.reassign", { type: "player", id: it.player_id }, { itemId: id, from: it.user_id, to: b.userId }, ip);
      return { id, userId: b.userId };
    });
  }

  /** Agendador: gera a fila das 08:00 (fuso do usuario) de quem tem queue.read. No maximo 1x/min por processo. */
  async generateDue(force = false): Promise<number> {
    if (!force && Date.now() - this.lastDue < 60_000) return 0;
    this.lastDue = Date.now();
    const roles = (Object.entries(ROLE_PERMISSIONS) as [Role, string[]][]).filter(([, p]) => p.includes("queue.read")).map(([r]) => r);
    const managerRoles = roles.filter((r) => ROLE_PERMISSIONS[r].includes("teams.manage"));
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    const now = clockNow();
    for (const t of tenants) {
      await this.db.withTenant(t.id, async (tx) => {
        const users = await rows(tx, sql`
          select u.id from users u where u.active and u.role = any(${arr(roles)}::text[])
            and (exists (select 1 from players p where p.assignee_id = u.id) or u.role = any(${arr(managerRoles)}::text[]))`);
        for (const u of users) {
          const tz = await userTimezone(tx, u.id);
          const day = localDay(now, tz);
          if (await one(tx, sql`select 1 from queue_days where user_id = ${u.id} and day = ${day}::date`)) continue;
          const b = await one(tx, sql`select b.settings from brands b order by b.created_at limit 1`);
          if (localHour(now, tz) < moneyOf(b?.settings).queueHour) continue;
          await this.generate(tx, t.id, u.id, now);
          n++;
        }
      }).catch((e) => this.log.warn(`fila do dia (${t.id}): ${(e as Error).message}`));
    }
    return n;
  }
}
