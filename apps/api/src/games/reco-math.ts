/**
 * Recomendacao de jogos por jogador — matematica pura (sem banco).
 *
 * 1) AFINIDADE e o criterio principal: jogos ja jogados (0,30), provedor (0,25), categoria (0,20) e popularidade na casa (0,15).
 * 2) A MARGEM do operador (menor royalty; jogo do criador quando a prioridade da casa esta ligada) e SO DESEMPATE:
 *    entra apenas entre jogos com afinidade empatada (diferenca <= TIE_BAND) e RTP equivalente (|diferenca| <= tolerancia, padrao 0,5 p.p.).
 * 3) REGRA DURA: a margem nunca coloca na frente um jogo com RTP MENOR que o de uma alternativa equivalente.
 *    Um jogo so ganha por margem se nao existir, no grupo empatado, alternativa equivalente com RTP maior que o dele
 *    e se o RTP dele nao for menor que o do lider por afinidade. RTP desconhecido nunca participa do desempate por margem.
 */
export const TIE_BAND = 0.05;
export const RTP_EPS = 0.0005;
export const DEFAULT_RTP_TOLERANCE_PP = 0.5;
const W = { game: 0.3, provider: 0.25, category: 0.2, popularity: 0.15 } as const;

export interface GameCandidate {
  gameId: string;
  name: string | null;
  provider: string;
  category: string | null;
  rtp: number | null;
  royaltyPct: number;
  creator: boolean;
  /** 0..1 (jogadores distintos nos ultimos 30 dias / maior da casa). */
  popularity: number;
}
export interface PlayerTaste {
  /** stake por jogo / provedor / categoria nos ultimos 90 dias (qualquer escala). */
  byGame: Map<string, number>;
  byProvider: Map<string, number>;
  byCategory: Map<string, number>;
}
export interface RankOpts { prioritizeNoRoyalty: boolean; rtpTolerancePp: number }
export interface RankedGame extends GameCandidate {
  affinity: number;
  /** Por que esta posicao: afinidade pura ou desempate por margem entre RTP equivalente. */
  reason: "afinidade" | "margem_desempate";
}

const share = (m: Map<string, number>, k: string | null): number => {
  if (k === null) return 0;
  let max = 0;
  for (const v of m.values()) if (v > max) max = v;
  return max > 0 ? (m.get(k) ?? 0) / max : 0;
};

export function affinityOf(g: GameCandidate, t: PlayerTaste): number {
  return W.game * share(t.byGame, g.gameId) + W.provider * share(t.byProvider, g.provider.toLowerCase())
    + W.category * share(t.byCategory, g.category?.toLowerCase() ?? null) + W.popularity * Math.max(0, Math.min(1, g.popularity));
}

const equivalent = (a: GameCandidate, b: GameCandidate, tol: number) => a.rtp !== null && b.rtp !== null && Math.abs(a.rtp - b.rtp) <= tol + RTP_EPS;

/** Preferencia de margem: true se `a` e melhor que `b` para o operador. Criador (prioridade ligada) primeiro, depois menor royalty. */
function betterMargin(a: GameCandidate, b: GameCandidate, prioritize: boolean): boolean {
  if (prioritize && a.creator !== b.creator) return a.creator;
  return a.royaltyPct < b.royaltyPct - 1e-9;
}

export function rankGames(cands: GameCandidate[], taste: PlayerTaste, o: RankOpts, limit = 10): RankedGame[] {
  const scored = cands.map((g) => ({ ...g, affinity: affinityOf(g, taste), reason: "afinidade" as RankedGame["reason"] }));
  // ordem base: afinidade, depois RTP maior, depois id (deterministico). Nunca usa margem aqui.
  scored.sort((a, b) => b.affinity - a.affinity || (b.rtp ?? -1) - (a.rtp ?? -1) || a.gameId.localeCompare(b.gameId));
  const out: RankedGame[] = [];
  const rest = [...scored];
  while (rest.length && out.length < limit) {
    const leader = rest[0]!;
    let best = leader;
    if (o.prioritizeNoRoyalty && leader.rtp !== null) {
      const group = rest.filter((g) => leader.affinity - g.affinity <= TIE_BAND + 1e-9);
      for (const c of group) {
        if (c === leader || c.rtp === null) continue;
        const dominated = group.some((x) => x !== c && equivalent(x, c, o.rtpTolerancePp) && x.rtp! > c.rtp! + RTP_EPS);
        const ok = equivalent(c, leader, o.rtpTolerancePp) && !dominated && c.rtp! >= leader.rtp - RTP_EPS;
        if (ok && betterMargin(c, best, true)) best = c;
        // lider sem margem melhor e sem RTP inferior mantem a posicao
      }
      // a regra dura vale tambem para o vencedor: ele nao pode ter RTP menor que o de um equivalente do grupo
      if (best !== leader && group.some((x) => x !== best && equivalent(x, best, o.rtpTolerancePp) && x.rtp! > best.rtp! + RTP_EPS)) best = leader;
    }
    const picked = best;
    out.push({ ...picked, reason: picked !== leader ? "margem_desempate" : "afinidade" });
    rest.splice(rest.indexOf(picked), 1);
  }
  return out;
}

export function describeGame(g: Pick<RankedGame, "name" | "gameId" | "rtp">): string {
  const n = g.name || g.gameId;
  return g.rtp === null ? n : `${n} (RTP ${g.rtp.toFixed(1)}%)`;
}
