/**
 * Modos de "caos" para testar idempotencia e eventos fora de ordem (contrato v1, secao 5).
 * Nao mudam o gabarito: o CRM deve chegar ao mesmo resultado.
 */
import { Rng } from "./rng.js";
import type { SimEvent } from "./generator.js";

/** Repete `ratio` dos eventos (mesmo event_id) espalhados mais adiante na fila. */
export function withDuplicates(events: SimEvent[], ratio: number, seed: number): { events: SimEvent[]; duplicated: number } {
  const rng = new Rng(seed ^ 0xd00d);
  const out = [...events];
  let duplicated = 0;
  for (const e of events) {
    if (rng.chance(ratio)) {
      const pos = Math.min(out.length, out.indexOf(e) + 1 + rng.int(0, 400));
      out.splice(pos, 0, { ...e });
      duplicated++;
    }
  }
  return { events: out, duplicated };
}

/**
 * Embaralha a ordem de chegada em janelas e, para `depositFirstRatio` dos jogadores,
 * manda o primeiro deposito ANTES do cadastro (o CRM deve criar jogador "incompleto" e completar depois).
 */
export function withOutOfOrder(events: SimEvent[], seed: number, windowSize = 60, depositFirstRatio = 0.1): { events: SimEvent[]; depositBeforeRegistration: number } {
  const rng = new Rng(seed ^ 0xbeef);
  const out = [...events];
  let depositBeforeRegistration = 0;
  const regIndex = new Map<string, number>();
  out.forEach((e, i) => {
    if (e.type === "cadastro") regIndex.set(e.player_id, i);
  });
  const movedPlayers = new Set<string>();
  for (let i = 0; i < out.length; i++) {
    const e = out[i]!;
    if (e.type !== "deposito" || movedPlayers.has(e.player_id)) continue;
    movedPlayers.add(e.player_id);
    const ri = regIndex.get(e.player_id);
    if (ri === undefined || ri > i || !rng.chance(depositFirstRatio)) continue;
    out.splice(i, 1);
    out.splice(ri, 0, e);
    depositBeforeRegistration++;
    // indices dos cadastros seguintes mudaram; recalcula de forma simples
    out.forEach((x, j) => {
      if (x.type === "cadastro") regIndex.set(x.player_id, j);
    });
  }
  // Embaralha dentro de janelas
  for (let s = 0; s < out.length; s += windowSize) {
    const end = Math.min(out.length, s + windowSize);
    for (let i = end - 1; i > s; i--) {
      const j = s + Math.floor(rng.next() * (i - s + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
  }
  return { events: out, depositBeforeRegistration };
}
