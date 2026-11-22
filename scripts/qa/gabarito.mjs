#!/usr/bin/env node
/**
 * QA (A2): confere o CRM contra o gabarito do simulador (--check).
 * Uso: node scripts/qa/gabarito.mjs <brandId> <gabarito.json>
 * Compara por jogador (depositos, total, temperatura, autoexclusao) e os totais do Kanban/dashboard.
 */
import { readFileSync } from "node:fs";
import { ownerClient, sql } from "./lib.mjs";

const [brandId, file] = process.argv.slice(2);
const g = JSON.parse(readFileSync(file, "utf8"));
const owner = await ownerClient();
const rows = sql(`select external_id, deposit_count, total_deposited, temperature, self_excluded, incomplete from players where brand_id='${brandId}'`);
const byExt = new Map(rows.map((r) => [r[0], { dc: Number(r[1]), tot: Number(r[2]), temp: r[3], se: r[4] === "t", inc: r[5] === "t" }]));
const diffs = [];
for (const p of g.players) {
  const c = byExt.get(p.playerId);
  if (!c) { diffs.push(`${p.playerId}: ausente no CRM`); continue; }
  if (c.dc !== p.depositCount) diffs.push(`${p.playerId}: depositos ${c.dc} != ${p.depositCount}`);
  if (Math.abs(c.tot - Number(p.totalDeposited)) > 0.005) diffs.push(`${p.playerId}: total ${c.tot} != ${p.totalDeposited}`);
  if (c.temp !== p.temperature && !p.borderline) diffs.push(`${p.playerId}: temperatura ${c.temp} != ${p.temperature}`);
  if (c.se !== p.selfExcluded) diffs.push(`${p.playerId}: autoexclusao ${c.se} != ${p.selfExcluded}`);
  if (c.inc) diffs.push(`${p.playerId}: ficou incompleto`);
}
const d = await owner.get(`/dashboard/summary?brandId=${brandId}&from=${new Date(Date.now() - 400 * 86400_000).toISOString()}&to=${new Date().toISOString()}`);
const board = await owner.get(`/board?brandId=${brandId}`);
const cols = Object.fromEntries(board.columns.map((c) => [c.temperature, c.count]));
const t = g.totals;
const checks = {
  jogadores: [rows.length, t.players],
  ftd: [d.funnel.ftd, t.ftd],
  segundo: [d.funnel.second, t.secondDepositors],
  kanban: [JSON.stringify(cols), JSON.stringify(g.byTemperature)],
};
const bad = Object.entries(checks).filter(([, [a, b]]) => String(a) !== String(b));
console.log(JSON.stringify({ brandId, jogadoresConferidos: g.players.length, divergenciasPorJogador: diffs.length, exemplos: diffs.slice(0, 10), totais: checks, totaisDivergentes: bad.map(([k]) => k) }, null, 1));
process.exit(diffs.length || bad.length ? 1 : 0);
