import { Injectable } from "@nestjs/common";
import type { WsServerMessage } from "@crm/shared";
import { now as clockNow } from "../common/clock.js";
import { arr } from "../db/db.service.js";
import { sql, type SQL } from "drizzle-orm";
import {
  BOARD_ORDER,
  TEMPERATURES,
  type BoardColumn,
  type BoardResponse,
  type Paginated,
  type PlayerCard,
  type PlayerDetail,
  type PlayerFilters,
  type SessionUser,
  type Temperature,
  type TimelineItem,
} from "@crm/shared";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService, type BrandSettingsExt } from "../brands/brands.service.js";
import { StatsService, type RecomputeResult } from "../engine/stats.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { SecurityService } from "../security/security.service.js";
import { allowedBrand, can } from "../auth/permissions.js";
import { playerProfitOf } from "../profit/profit.service.js";
import { badRequest, decodeCursor, encodeCursor, forbidden, iso, notFound } from "../common/http.js";

const DAY = 86_400_000;

export const CARD_COLUMNS = sql`p.*, u.name as assignee_name, b.settings->>'currency' as brand_currency`;
export const CARD_FROM = sql`players p join brands b on b.id = p.brand_id left join users u on u.id = p.assignee_id`;

/** Linha do banco -> PlayerCard (celular sempre mascarado). */
export function rowToCard(r: Row, now: Date = clockNow()): PlayerCard {
  const last: Date | null = r.last_deposit_at;
  const daysSince = last ? Math.floor((now.getTime() - last.getTime()) / DAY) : null;
  const avg = r.avg_interval_days === null || r.avg_interval_days === undefined ? null : Math.round(Number(r.avg_interval_days) * 10) / 10;
  const exactDays = last ? (now.getTime() - last.getTime()) / DAY : null;
  return {
    id: r.id,
    brandId: r.brand_id,
    externalId: r.external_id,
    name: r.name ?? null,
    phoneMasked: r.phone_last4 ? `${r.phone_cc ? "+" + r.phone_cc + " " : ""}••••••${r.phone_last4}` : null,
    temperature: r.temperature as Temperature,
    temperatureSince: iso(r.temperature_since)!,
    locked: r.locked,
    depositCount: r.deposit_count,
    totalDeposited: { amount: Number(r.total_deposited).toFixed(2), currency: r.brand_currency ?? r.currency ?? "USD" },
    totalDepositedBase: Number(r.total_deposited_base).toFixed(2),
    lastDepositAt: iso(last),
    firstDepositAt: iso(r.first_deposit_at),
    registeredAt: iso(r.registered_at),
    timeToFirstDepositSec:
      r.first_deposit_at && r.registered_at
        ? Math.max(0, Math.round((r.first_deposit_at.getTime() - r.registered_at.getTime()) / 1000))
        : null,
    daysSinceLastDeposit: daysSince,
    avgIntervalDays: avg,
    overdueDays: avg !== null && exactDays !== null ? Math.round((exactDays - avg) * 10) / 10 : null,
    riskScore: r.risk_score,
    revenueAtRiskBase: Number(r.revenue_at_risk_base).toFixed(2),
    valueTier: r.value_tier ?? null,
    source: {
      type: (r.source_type ?? "unknown") as PlayerCard["source"]["type"],
      label: r.source_label ?? null,
      // id do cadastro do influenciador quando ligado; senao o ref_id recebido (influenciador ainda nao cadastrado)
      influencerId: r.influencer_id ?? (r.source_type === "influencer" ? r.ref_id : null),
    },
    assignee: r.assignee_id ? { id: r.assignee_id, name: r.assignee_name } : null,
    tags: r.tags ?? [],
    incomplete: r.incomplete,
    selfExcluded: r.self_excluded,
  };
}

/** Filtros -> WHERE. Sempre restringe as casas permitidas ao usuario (alem do RLS por tenant). */
export function buildWhere(user: SessionUser, f: PlayerFilters, extra: SQL[] = []): SQL {
  const conds: SQL[] = [...extra];
  if (f.brandId) {
    if (!allowedBrand(user, f.brandId)) throw forbidden("sem acesso a esta casa");
    conds.push(sql`p.brand_id = ${f.brandId}`);
  } else if (user.brandIds !== "all") {
    conds.push(sql`p.brand_id = any(${arr(user.brandIds as string[])}::uuid[])`);
  }
  if (f.temperature?.length) conds.push(sql`p.temperature = any(${arr(f.temperature)}::text[])`);
  if (f.source) conds.push(sql`p.source_type = ${f.source}`);
  if (f.influencerId) {
    // id do cadastro (uuid) ou o ref_id (compatibilidade / influenciador ainda nao cadastrado)
    if (/^[0-9a-f-]{36}$/i.test(f.influencerId)) conds.push(sql`p.influencer_id = ${f.influencerId}`);
    else conds.push(sql`p.source_type = 'influencer' and lower(p.ref_id) = lower(${f.influencerId})`);
  }
  if (f.refSub) conds.push(sql`p.ref_sub = ${f.refSub}`);
  if (f.assigneeId) conds.push(sql`p.assignee_id = ${f.assigneeId}`);
  if (f.country) conds.push(sql`p.country = ${f.country.toUpperCase()}`);
  if (f.q) {
    const q = f.q.trim();
    const digits = q.replace(/\D/g, "");
    const parts: SQL[] = [sql`p.name ilike ${"%" + q + "%"}`, sql`p.external_id = ${q}`];
    if (digits.length >= 4) parts.push(sql`p.phone_last4 = ${digits.slice(-4)}`);
    conds.push(sql`(${sql.join(parts, sql` or `)})`);
  }
  if (f.minDeposited) conds.push(sql`p.total_deposited_base >= ${f.minDeposited}::numeric`);
  if (f.registeredFrom) conds.push(sql`p.registered_at >= ${f.registeredFrom}::timestamptz`);
  if (f.registeredTo) conds.push(sql`p.registered_at <= ${f.registeredTo}::timestamptz`);
  if (f.tags?.length) conds.push(sql`p.tags && ${arr(f.tags)}::text[]`);
  return conds.length ? sql`where ${sql.join(conds, sql` and `)}` : sql``;
}

function columnOrder(t: Temperature): SQL {
  return t === "novo" ? sql`p.registered_at desc nulls last, p.created_at desc` : sql`p.temperature_since desc, p.id`;
}

@Injectable()
export class PlayersService {
  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly brands: BrandsService,
    private readonly stats: StatsService,
    private readonly realtime: RealtimeService,
    private readonly security: SecurityService,
  ) {}

  private async baseCurrency(tx: Tx, tenantId: string): Promise<string> {
    return (await one(tx, sql`select base_currency from tenants where id = ${tenantId}`))?.base_currency ?? "USD";
  }

  async board(user: SessionUser, f: PlayerFilters, perColumn = 50): Promise<BoardResponse> {
    const limit = Math.min(Math.max(perColumn, 1), 200);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const where = buildWhere(user, f);
      const now = clockNow();
      const agg = await rows(tx, sql`
        select p.temperature, count(*)::int as count, coalesce(sum(p.total_deposited_base),0)::text as sum,
               coalesce(sum(p.revenue_at_risk_base),0)::text as risk
        from players p ${where} group by p.temperature`);
      const brandCond = f.brandId ? sql`and h.brand_id = ${f.brandId}` : user.brandIds === "all" ? sql`` : sql`and h.brand_id = any(${arr(user.brandIds as string[])}::uuid[])`;
      const deltas = await rows(tx, sql`
        select t, sum(n)::int as delta from (
          select to_temp as t, 1 as n from temperature_history h where h.at > ${now}::timestamptz - interval '24 hours' ${brandCond}
          union all
          select from_temp as t, -1 as n from temperature_history h where h.at > ${now}::timestamptz - interval '24 hours' and from_temp is not null ${brandCond}
        ) x group by t`);
      const temps = f.temperature?.length ? BOARD_ORDER.filter((t) => f.temperature!.includes(t)) : BOARD_ORDER;
      const columns: BoardColumn[] = [];
      for (const t of temps) {
        const a = agg.find((x) => x.temperature === t);
        const cards = await rows(tx, sql`
          select ${CARD_COLUMNS} from ${CARD_FROM} ${buildWhere(user, f, [sql`p.temperature = ${t}`])}
          order by ${columnOrder(t)} limit ${limit + 1}`);
        columns.push({
          temperature: t,
          count: a?.count ?? 0,
          deltaVsYesterday: deltas.find((d) => d.t === t)?.delta ?? 0,
          sumDepositedBase: Number(a?.sum ?? 0).toFixed(2),
          revenueAtRiskBase: Number(a?.risk ?? 0).toFixed(2),
          cards: cards.slice(0, limit).map((r) => rowToCard(r, now)),
          nextCursor: cards.length > limit ? encodeCursor(limit) : null,
        });
      }
      return { baseCurrency: await this.baseCurrency(tx, user.tenantId), generatedAt: now.toISOString(), columns };
    });
  }

  async column(user: SessionUser, temperature: string, f: PlayerFilters, cursor?: string, limit = 50): Promise<Paginated<PlayerCard>> {
    if (!(TEMPERATURES as readonly string[]).includes(temperature)) throw badRequest("temperatura invalida");
    const t = temperature as Temperature;
    return this.list(user, { ...f, temperature: [t] }, cursor, limit, columnOrder(t));
  }

  async list(user: SessionUser, f: PlayerFilters, cursor?: string, limit = 50, order?: SQL): Promise<Paginated<PlayerCard>> {
    const lim = Math.min(Math.max(limit, 1), 500);
    const offset = decodeCursor(cursor);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const where = buildWhere(user, f);
      const r = await rows(tx, sql`
        select ${CARD_COLUMNS} from ${CARD_FROM} ${where}
        order by ${order ?? sql`p.last_deposit_at desc nulls last, p.created_at desc`}
        limit ${lim + 1} offset ${offset}`);
      const total = await one(tx, sql`select count(*)::int as n from players p ${where}`);
      const now = clockNow();
      return {
        items: r.slice(0, lim).map((x) => rowToCard(x, now)),
        nextCursor: r.length > lim ? encodeCursor(offset + lim) : null,
        total: total?.n ?? 0,
      };
    });
  }

  private async loadAllowed(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("jogador");
    const r = await one(tx, sql`select ${CARD_COLUMNS} from ${CARD_FROM} where p.id = ${id}`);
    if (!r || !allowedBrand(user, r.brand_id)) throw notFound("jogador");
    return r;
  }

  async detail(user: SessionUser, id: string): Promise<PlayerDetail> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await this.loadAllowed(tx, user, id);
      const now = clockNow();
      const card = rowToCard(r, now);
      const events = await rows(tx, sql`
        select type, occurred_at, payload from events_raw
        where brand_id = ${r.brand_id} and player_ext_id = ${r.external_id} and status = 'processed'
        order by occurred_at desc limit 100`);
      const hist = await rows(tx, sql`select from_temp, to_temp, manual, at from temperature_history where player_id = ${id} order by at asc limit 500`);
      const notes = await rows(tx, sql`select author_name, text, kind, created_at from player_notes where player_id = ${id} order by created_at desc limit 100`);
      const timeline: TimelineItem[] = [
        ...events.map((e): TimelineItem => {
          const p = e.payload as Record<string, any>;
          return {
            kind: "event",
            at: iso(e.occurred_at)!,
            type: e.type,
            summary: summarize(e.type, p),
            ...(p.amount && p.currency ? { amount: { amount: String(p.amount), currency: String(p.currency) } } : {}),
          };
        }),
        ...hist.filter((h) => h.from_temp !== null || h.to_temp !== "novo").map((h): TimelineItem => ({
          kind: "temperature",
          at: iso(h.at)!,
          from: h.from_temp,
          to: h.to_temp,
          manual: h.manual,
        })),
        ...notes.map((n): TimelineItem => ({ kind: "note", at: iso(n.created_at)!, author: n.author_name ?? "", text: n.text, noteKind: n.kind })),
      ].sort((a, b) => b.at.localeCompare(a.at));

      let email: string | null = null;
      if (r.email_enc) {
        const plain = this.crypto.decrypt(r.email_enc);
        email = can(user, "players.read_full_phone") ? plain : maskEmail(plain);
      }
      const cnt = r.deposit_count as number;
      const profit = can(user, "profit.read") ? await playerProfitOf(tx, id, now) : undefined;
      return {
        ...card,
        email,
        country: r.country,
        language: r.language,
        totalWithdrawn: { amount: Number(r.total_withdrawn).toFixed(2), currency: card.totalDeposited.currency },
        avgDeposit: cnt ? { amount: (Number(r.total_deposited) / cnt).toFixed(2), currency: card.totalDeposited.currency } : null,
        deposits7d: r.deposits_7d,
        deposits30d: r.deposits_30d,
        pendingDeposits: r.pending_deposits,
        utm: r.utm ?? {},
        marketingConsent: r.marketing_consent ?? {},
        timeline,
        temperatureHistory: hist.map((h) => ({ at: iso(h.at)!, temperature: h.to_temp })),
        // QA D3 (campos extras; pedido ao diretor para entrar no tipo PlayerDetail do @crm/shared):
        chargebacks: r.chargebacks ?? 0,
        chargebacksBase: Number(r.chargeback_total_base ?? 0).toFixed(2),
        netDepositedBase: Number(r.net_deposited_base ?? 0).toFixed(2),
        selfExcludedAt: iso(r.self_excluded_true_at),
        kycStatus: r.kyc_status ?? null,
        ...(profit ? { profit } : {}),
      } as PlayerDetail;
    });
  }

  /** Celular completo: exige permissao e fica registrado na auditoria. */
  async revealPhone(user: SessionUser, id: string, ip?: string): Promise<{ phone: string | null }> {
    if (!can(user, "players.read_full_phone")) throw forbidden("permissao necessaria: players.read_full_phone");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await this.loadAllowed(tx, user, id);
      await this.security.assertPhoneRevealAllowed(tx, user, ip);
      await this.audit.log(tx, user.tenantId, user, "player.phone_revealed", { type: "player", id }, {}, ip);
      return { phone: r.phone_enc ? this.crypto.decrypt(r.phone_enc) : null };
    });
  }

  async patch(user: SessionUser, id: string, patch: { tags?: string[]; assigneeId?: string | null }): Promise<PlayerCard> {
    const card = await this.db.withTenant(user.tenantId, async (tx) => {
      const r = await this.loadAllowed(tx, user, id);
      if (patch.assigneeId) {
        const u = await one(tx, sql`select id, brand_ids from users where id = ${patch.assigneeId} and active`);
        if (!u) throw badRequest("atendente nao encontrado");
      }
      await tx.execute(sql`
        update players set
          tags = coalesce(${patch.tags ? arr(patch.tags) : null}::text[], tags),
          assignee_id = case when ${patch.assigneeId !== undefined} then ${patch.assigneeId ?? null}::uuid else assignee_id end,
          updated_at = now()
        where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "player.update", { type: "player", id }, { fields: Object.keys(patch) });
      return rowToCard(await this.loadAllowed(tx, user, r.id));
    });
    this.realtime.emit(user.tenantId, card.brandId, { type: "player.updated", card, from: card.temperature, to: card.temperature });
    return card;
  }

  async addNote(user: SessionUser, id: string, text: string, kind: "note" | "care" | "call" = "note"): Promise<TimelineItem> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await this.loadAllowed(tx, user, id);
      const at = clockNow();
      const n = await one(tx, sql`
        insert into player_notes (tenant_id, brand_id, player_id, author_id, author_name, text, kind, created_at)
        values (${user.tenantId}, ${r.brand_id}, ${id}, ${user.id}, ${user.name}, ${text}, ${kind}, ${at}) returning created_at`);
      // Ligacao registrada = contato valido do atendente (atribuicao do 提成).
      if (kind === "call") {
        await tx.execute(sql`
          insert into contact_log (tenant_id, brand_id, player_id, user_id, channel, direction, note, at)
          values (${user.tenantId}, ${r.brand_id}, ${id}, ${user.id}, 'telefone', 'saida', ${text.slice(0, 500)}, ${at})`);
      }
      // O tipo do shared ainda nao tem "call" (pedido ao shared): volta como "contact".
      return { kind: "note", at: iso(n!.created_at)!, author: user.name, text, noteKind: kind === "call" ? "contact" : kind };
    });
  }

  /** Mover card manualmente. lock=true trava (o motor nao move); lock=false devolve ao automatico. */
  async move(user: SessionUser, id: string, temperature: Temperature, lock: boolean): Promise<PlayerCard> {
    const res = await this.db.withTenant(user.tenantId, async (tx) => {
      const r = await this.loadAllowed(tx, user, id);
      const settings = (await this.brands.getBrand(tx, r.brand_id)).settings as BrandSettingsExt;
      const from = r.temperature as Temperature;
      let recompute: RecomputeResult | null = null;
      if (lock) {
        await tx.execute(sql`
          update players set temperature = ${temperature}, locked = true, next_eval_at = null,
                 temperature_since = case when temperature <> ${temperature} then ${clockNow()}::timestamptz else temperature_since end, updated_at = now()
          where id = ${id}`);
        if (from !== temperature) {
          await tx.execute(sql`
            insert into temperature_history (tenant_id, brand_id, player_id, from_temp, to_temp, manual, user_id, at)
            values (${user.tenantId}, ${r.brand_id}, ${id}, ${from}, ${temperature}, true, ${user.id}, ${clockNow()})`);
        }
      } else {
        await tx.execute(sql`update players set locked = false where id = ${id}`);
        recompute = await this.stats.recompute(tx, id, settings, clockNow(), { manualUserId: user.id });
      }
      await this.audit.log(tx, user.tenantId, user, "player.move", { type: "player", id }, { from, to: lock ? temperature : recompute?.to, lock });
      const card = rowToCard(await this.loadAllowed(tx, user, id));
      return { card, from, recompute };
    });
    this.realtime.emit(user.tenantId, res.card.brandId, { type: "player.updated", card: res.card, from: res.from, to: res.card.temperature });
    this.realtime.metricsChanged(user.tenantId, res.card.brandId);
    return res.card;
  }

  /** Reavaliacao agendada (o tempo passa e o jogador esfria). */
  async reevaluate(tenantId: string, playerId: string): Promise<RecomputeResult | null> {
    const r = await this.db.withTenant(tenantId, async (tx) => {
      const p = await one(tx, sql`select brand_id from players where id = ${playerId}`);
      if (!p) return null;
      const settings = (await this.brands.getBrand(tx, p.brand_id)).settings as BrandSettingsExt;
      return this.stats.recompute(tx, playerId, settings);
    });
    if (r?.changed) await this.publishPlayer(tenantId, playerId, false, r);
    return r;
  }

  /** Envia o card atualizado ao painel (depois do commit). */
  async publishPlayer(tenantId: string, playerId: string, created: boolean, rc: RecomputeResult | null, trigger?: { eventType?: string; depositConfirmed?: boolean }): Promise<void> {
    const card = await this.db.withTenant(tenantId, async (tx) => {
      const r = await one(tx, sql`select ${CARD_COLUMNS} from ${CARD_FROM} where p.id = ${playerId}`);
      return r ? rowToCard(r) : null;
    });
    if (!card) return;
    if (created) this.realtime.emit(tenantId, card.brandId, { type: "player.created", card });
    else this.realtime.emit(tenantId, card.brandId, { type: "player.updated", card, from: rc?.from ?? card.temperature, to: card.temperature, ...(trigger ?? {}) } as WsServerMessage);
    this.realtime.metricsChanged(tenantId, card.brandId);
  }
}

function maskEmail(e: string): string {
  const [u, d] = e.split("@");
  if (!u || !d) return "•••";
  return `${u[0]}•••@${d}`;
}

function summarize(type: string, p: Record<string, any>): string {
  const money = p.amount && p.currency ? `${p.amount} ${p.currency}` : "";
  switch (type) {
    case "cadastro": return `cadastro${p.ref_id ? ` (indicacao ${p.ref_id})` : p.utm_source ? ` (${p.utm_source})` : ""}`;
    case "deposito": return `deposito ${money}${p.method ? ` via ${p.method}` : ""}`;
    case "deposito_iniciado": return `deposito iniciado ${money}`;
    case "deposito_falhou": return `deposito falhou (${p.reason})`;
    case "saque_solicitado": return `saque solicitado ${money}`;
    case "saque_pago": return `saque pago ${money}`.trim();
    case "saque_recusado": return "saque recusado";
    case "bonus_concedido": return `bonus concedido ${money}`;
    case "resumo_apostas": return `${p.bets_count} apostas em ${p.date}`;
    case "autoexclusao": return p.active ? "autoexclusao ativada" : "autoexclusao encerrada";
    case "chargeback": return `chargeback ${money}${p.reason ? ` (${p.reason})` : ""}`;
    case "saque_cancelado": return "saque cancelado pelo jogador (sinal de risco)";
    default: return type.replace(/_/g, " ");
  }
}

