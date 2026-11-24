import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows } from "../db/db.service.js";
import { badRequest } from "../common/http.js";
import { loadUpliftSettings } from "./holdout.js";
import { freeRoundsCost } from "./stats.js";

export const DEFAULT_RTP = "96";
export const compareSchema = z.object({
  rounds: z.coerce.number().int().min(1).max(10_000),
  valuePerRound: z.string().regex(/^\d{1,12}(\.\d{1,8})?$/),
  gameId: z.string().min(1).max(128),
  otherGameId: z.string().min(1).max(128).optional(),
});

/** Jogos do criador x jogos de terceiros: custo esperado das rodadas gratis e a economia de usar o jogo do criador. */
@Injectable()
export class FreeRoundsService {
  constructor(private readonly db: DbService) {}

  async games(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const S = await loadUpliftSettings(tx, user.tenantId);
      const r = await rows(tx, sql`
        select g.game_id, g.name, g.provider, g.rtp::text as rtp, g.fs_provider_fee_pct::text as fee, coalesce(p.is_creator_studio, false) as creator, coalesce(p.prioritized, false) as prioritized
        from cost_games g left join cost_providers p on p.provider = g.provider order by creator desc, g.game_id`);
      return {
        creatorPriority: S.creatorPriority,
        items: r.map((x) => ({ gameId: x.game_id, name: x.name, provider: x.provider, rtp: x.rtp, rtpAssumed: x.rtp === null, providerFeePct: x.fee, creator: x.creator, prioritized: x.prioritized, suggested: S.creatorPriority && x.creator })),
      };
    });
  }

  private async one(tx: Parameters<Parameters<DbService["withTenant"]>[1]>[0], gameId: string, rounds: number, value: string) {
    const g = await one(tx, sql`
      select g.game_id, g.name, g.provider, g.rtp::text as rtp, g.fs_provider_fee_pct::text as fee, coalesce(p.is_creator_studio, false) as creator
      from cost_games g left join cost_providers p on p.provider = g.provider where g.game_id = ${gameId}`);
    if (!g) throw badRequest(`jogo ${gameId} nao cadastrado em Configuracoes > Custos`);
    // jogo do criador nao paga taxa de rodada gratis ao provedor
    const fee = g.creator ? "0" : g.fee;
    return { gameId: g.game_id, name: g.name, provider: g.provider, creator: g.creator, rtp: g.rtp ?? DEFAULT_RTP, rtpAssumed: g.rtp === null, providerFeePct: fee, ...freeRoundsCost({ rounds, valuePerRound: value, rtpPct: g.rtp ?? DEFAULT_RTP, providerFeePct: fee }) };
  }

  async compare(user: SessionUser, q: z.infer<typeof compareSchema>) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const a = await this.one(tx, q.gameId, q.rounds, q.valuePerRound);
      let others = [] as Awaited<ReturnType<FreeRoundsService["one"]>>[];
      if (q.otherGameId) others = [await this.one(tx, q.otherGameId, q.rounds, q.valuePerRound)];
      else {
        const ids = await rows(tx, sql`select g.game_id from cost_games g left join cost_providers p on p.provider = g.provider where coalesce(p.is_creator_studio, false) <> ${a.creator} order by g.game_id limit 10`);
        for (const i of ids) others.push(await this.one(tx, i.game_id, q.rounds, q.valuePerRound));
      }
      // "economia": quanto a mais custa o jogo de terceiro em relacao ao do criador (positivo = o criador e mais barato)
      return {
        selected: a,
        comparisons: others.map((o) => {
          const saving = (Number(o.total) - Number(a.total)).toFixed(2);
          return { other: o, saving, creatorIsCheaper: Number(saving) > 0 };
        }),
      };
    });
  }
}
