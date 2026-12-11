import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { notFound } from "../common/http.js";
import { now as clockNow } from "../common/clock.js";
import { ProfitService } from "../profit/profit.service.js";
import { isMinor, riskLocked } from "../automation/outbound.service.js";
import { DEFAULT_RTP_TOLERANCE_PP, describeGame, rankGames, type GameCandidate, type PlayerTaste, type RankedGame } from "./reco-math.js";

export interface BrandPolicy { prioritizeNoRoyalty: boolean; rtpTolerancePp: number; bonusCap: number | null }
export const policySchema = z.object({
  prioritizeNoRoyalty: z.boolean().optional(),
  rtpTolerancePp: z.number().min(0).max(5).optional(),
  bonusCap: z.number().min(0).nullable().optional(),
});

const day = (d: Date) => d.toISOString().slice(0, 10);

export async function loadPolicy(tx: Tx, brandId: string): Promise<BrandPolicy> {
  const r = await one(tx, sql`select prioritize_no_royalty, rtp_tolerance_pp::float8 as tol, bonus_cap::float8 as cap from brand_policy where brand_id = ${brandId}`);
  return { prioritizeNoRoyalty: !!r?.prioritize_no_royalty, rtpTolerancePp: r ? Number(r.tol) : DEFAULT_RTP_TOLERANCE_PP, bonusCap: r?.cap == null ? null : Number(r.cap) };
}

/** Catalogo de jogos (cost_games) com royalty efetivo do provedor, RTP configurado e popularidade na casa (jogadores distintos em 30 dias). */
export async function loadCandidates(tx: Tx, brandId: string, now: Date): Promise<GameCandidate[]> {
  const def = await one(tx, sql`select default_royalty_pct::float8 as r from cost_settings`);
  const games = await rows(tx, sql`
    select g.game_id, g.name, g.provider, g.category, g.rtp::float8 as rtp, p.royalty_pct::float8 as royalty, coalesce(p.is_creator_studio, false) as creator
    from cost_games g left join cost_providers p on lower(p.provider) = lower(g.provider)`);
  const since = day(new Date(now.getTime() - 30 * 86_400_000));
  const pop = await rows(tx, sql`
    select e->>'game_id' as gid, count(distinct b.player_id)::int as n
    from bet_daily b cross join lateral jsonb_array_elements(b.by_game) e
    where b.brand_id = ${brandId} and b.date >= ${since}::date group by 1`);
  const popMap = new Map(pop.map((x) => [x.gid as string, Number(x.n)]));
  const max = Math.max(1, ...popMap.values());
  return games.map((g) => ({
    gameId: g.game_id, name: g.name ?? null, provider: g.provider, category: g.category ?? null, rtp: g.rtp == null ? null : Number(g.rtp),
    royaltyPct: g.creator ? 0 : Number(g.royalty ?? def?.r ?? 12), creator: !!g.creator, popularity: (popMap.get(g.game_id) ?? 0) / max,
  }));
}

export async function loadTaste(tx: Tx, playerId: string, now: Date): Promise<PlayerTaste> {
  const since = day(new Date(now.getTime() - 90 * 86_400_000));
  const g = await rows(tx, sql`
    select e->>'game_id' as gid, lower(e->>'provider') as prov, sum((e->>'stake')::numeric)::float8 as stake
    from bet_daily b cross join lateral jsonb_array_elements(b.by_game) e
    where b.player_id = ${playerId} and b.date >= ${since}::date group by 1, 2`);
  const c = await rows(tx, sql`
    select lower(e->>'category') as cat, sum((e->>'stake')::numeric)::float8 as stake
    from bet_daily b cross join lateral jsonb_array_elements(b.by_category) e
    where b.player_id = ${playerId} and b.date >= ${since}::date group by 1`);
  const t: PlayerTaste = { byGame: new Map(), byProvider: new Map(), byCategory: new Map() };
  for (const x of g) {
    t.byGame.set(x.gid, (t.byGame.get(x.gid) ?? 0) + Number(x.stake));
    if (x.prov) t.byProvider.set(x.prov, (t.byProvider.get(x.prov) ?? 0) + Number(x.stake));
  }
  for (const x of c) if (x.cat) t.byCategory.set(x.cat, Number(x.stake));
  return t;
}

export async function recommendFor(tx: Tx, brandId: string, playerId: string, limit = 5, now: Date = clockNow()): Promise<{ policy: BrandPolicy; games: RankedGame[] }> {
  // Queries inside a transaction share one pg Client; execute them sequentially.
  const policy = await loadPolicy(tx, brandId);
  const cands = await loadCandidates(tx, brandId, now);
  const taste = await loadTaste(tx, playerId, now);
  return { policy, games: rankGames(cands, taste, { prioritizeNoRoyalty: policy.prioritizeNoRoyalty, rtpTolerancePp: policy.rtpTolerancePp }, limit) };
}

/** Pode receber recomendacao de jogo? Nunca para autoexcluido, menor de idade ou com trava de risco/jogo responsavel. */
export function canRecommend(p: Row, now: Date): boolean {
  return !p.self_excluded && !isMinor(p, now) && !riskLocked(p, now) && Number(p.rg_level ?? 0) < 2;
}

/** Texto da variavel {jogo_recomendado}: "Nome (RTP 96.8%)"; vazio sem catalogo ou para quem nao pode receber. */
export async function recommendedGameText(tx: Tx, p: Row, now: Date): Promise<string> {
  if (!canRecommend(p, now)) return "";
  const { games } = await recommendFor(tx, p.brand_id, p.id, 1, now);
  return games[0] ? describeGame(games[0]) : "";
}

@Injectable()
export class GamesService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly brands: BrandsService, private readonly profit: ProfitService) {}

  /** Pagina "Lucro por jogo": jogos e provedores (stake, GGR, royalty, lucro real, RTP) + politica por casa. */
  async overview(user: SessionUser, q: { brandId?: string; country?: string; from?: string; to?: string }) {
    const g = await this.profit.games(user, q);
    const policies = await this.db.withTenant(user.tenantId, async (tx) => {
      const bs = (await rows(tx, sql`select id, name from brands order by created_at`)).filter((b) => allowedBrand(user, b.id) && (!q.brandId || q.brandId === b.id));
      const policies = [];
      for (const b of bs) policies.push({ brandId: b.id as string, name: b.name as string, ...(await loadPolicy(tx, b.id)) });
      return policies;
    });
    const cat = await this.db.withTenant(user.tenantId, (tx) => rows(tx, sql`select game_id, category from cost_games`));
    const catMap = new Map(cat.map((c) => [c.game_id, c.category as string | null]));
    const games = g.items.map((x) => ({ ...x, category: catMap.get(x.gameId) ?? null, realProfit: x.net }));
    const prov = new Map<string, { provider: string; providerName: string; creatorStudio: boolean; royaltyPct: string; stake: number; ggr: number; royaltyCost: number; realProfit: number; games: number }>();
    for (const x of games) {
      const p = prov.get(x.provider) ?? { provider: x.provider, providerName: x.providerName, creatorStudio: x.creatorStudio, royaltyPct: x.royaltyPct, stake: 0, ggr: 0, royaltyCost: 0, realProfit: 0, games: 0 };
      p.stake += Number(x.stake); p.ggr += Number(x.ggr); p.royaltyCost += Number(x.royaltyCost); p.realProfit += Number(x.net); p.games += 1;
      prov.set(x.provider, p);
    }
    const f2 = (n: number) => n.toFixed(2);
    return {
      currency: g.currency, from: g.from, to: g.to, games,
      providers: [...prov.values()].map((p) => ({ ...p, stake: f2(p.stake), ggr: f2(p.ggr), royaltyCost: f2(p.royaltyCost), realProfit: f2(p.realProfit) })).sort((a, b) => Number(b.stake) - Number(a.stake)),
      policies, scenarioHref: "/profit",
      disclosure: "creator_game_badge",
    };
  }

  async getPolicy(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return { brandId, ...(await loadPolicy(tx, brandId)) };
    });
  }

  async putPolicy(user: SessionUser, brandId: string, b: z.infer<typeof policySchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const cur = await loadPolicy(tx, brandId);
      const m = { ...cur, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) } as BrandPolicy;
      await tx.execute(sql`
        insert into brand_policy (brand_id, tenant_id, prioritize_no_royalty, rtp_tolerance_pp, bonus_cap)
        values (${brandId}, ${user.tenantId}, ${m.prioritizeNoRoyalty}, ${m.rtpTolerancePp}, ${m.bonusCap})
        on conflict (brand_id) do update set prioritize_no_royalty = excluded.prioritize_no_royalty, rtp_tolerance_pp = excluded.rtp_tolerance_pp, bonus_cap = excluded.bonus_cap, updated_at = now()`);
      await this.audit.log(tx, user.tenantId, user, "games.policy", { type: "brand", id: brandId }, { before: cur, after: m }, ip);
      return { brandId, ...m };
    });
  }

  /** Painel: recomendacao para um jogador (com RTP e o motivo da posicao). */
  async recommend(user: SessionUser, playerId: string, limit: number) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(playerId)) throw notFound("jogador"); // V15-19: id invalido = 404, nao 500
    return this.db.withTenant(user.tenantId, async (tx) => {
      const p = await one(tx, sql`select * from players where id = ${playerId}`);
      if (!p || !allowedBrand(user, p.brand_id)) throw notFound("jogador");
      const now = clockNow();
      if (!canRecommend(p, now)) return { eligible: false, games: [] as ReturnType<typeof view>[] };
      const r = await recommendFor(tx, p.brand_id, p.id, limit, now);
      return { eligible: true, prioritizeNoRoyalty: r.policy.prioritizeNoRoyalty, rtpTolerancePp: r.policy.rtpTolerancePp, games: r.games.map(view) };
    });
  }

  /** site-sdk (vitrine/pop-up): so dados que o jogador pode ver. Nunca expoe royalty; o RTP e exibido e o jogo do criador leva selo. */
  async forSite(tenantId: string, brandId: string, playerId: string, limit: number) {
    return this.db.withTenant(tenantId, async (tx) => {
      const p = await one(tx, sql`select * from players where id = ${playerId} and brand_id = ${brandId}`);
      if (!p) throw notFound("jogador");
      const now = clockNow();
      if (!canRecommend(p, now)) return { games: [] as unknown[] };
      const r = await recommendFor(tx, brandId, playerId, limit, now);
      return { games: r.games.map((g) => ({ gameId: g.gameId, name: g.name ?? g.gameId, provider: g.provider, category: g.category, rtp: g.rtp, creatorGame: g.creator, label: describeGame(g) })) };
    });
  }
}

function view(g: RankedGame) {
  return { gameId: g.gameId, name: g.name, provider: g.provider, category: g.category, rtp: g.rtp, creatorGame: g.creator, royaltyPct: g.royaltyPct, affinity: Number(g.affinity.toFixed(3)), reason: g.reason, label: describeGame(g) };
}
