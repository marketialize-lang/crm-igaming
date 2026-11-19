#!/usr/bin/env node
/** Desempenho (A2): ~50 mil eventos numa casa nova, mede envio, processamento e tempo do /board e /dashboard. */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { ROOT, ownerClient, newBrand, sql1, sleep } from "./lib.mjs";
const owner = await ownerClient();
const PLAYERS = Number(process.env.PERF_PLAYERS ?? 3200);
const DAYS = Number(process.env.PERF_DAYS ?? 45);
const EXTRA = Number(process.env.PERF_EXTRA_PLAYERS ?? 6900);
const { brand, key } = await newBrand(owner, `QA Perf ${Date.now().toString(36)}`, { currency: "BRL", timezone: "America/Sao_Paulo", countries: ["BR"] });
function sim(players, days, seed) {
  const t0 = Date.now();
  execFileSync("node", [join(ROOT, "apps/simulator/dist/cli.js"), "--api", "http://localhost:4000", "--brand-key", key.publicKey, "--secret", key.secret,
    "--players", String(players), "--seed-days", String(days), "--country", "BR", "--seed", String(seed)], { stdio: ["ignore", "ignore", "inherit"] });
  return Date.now() - t0;
}
async function drain() {
  const t0 = Date.now(); let last = -1; let samples = [];
  for (;;) {
    const pend = Number(sql1(`select count(*) from events_raw where brand_id='${brand.id}' and status='pending'`));
    samples.push(pend);
    if (pend === 0) return Date.now() - t0;
    if (Date.now() - t0 > 30 * 60_000) return -1;
    await sleep(2000);
  }
}
const sendA = sim(PLAYERS, DAYS, 4242);
const evA = Number(sql1(`select count(*) from events_raw where brand_id='${brand.id}'`));
const drainA = await drain();
const procA = sql1(`select extract(epoch from max(processed_at)-min(received_at)) from events_raw where brand_id='${brand.id}'`);
console.log(JSON.stringify({ fase: "A", players: PLAYERS, eventos: evA, envioMs: sendA, esperaAposEnvioMs: drainA, janelaTotalS: Number(procA).toFixed(1), eventosPorSeg: (evA / Number(procA)).toFixed(0) }));
const sendB = sim(EXTRA, 7, 777);
const drainB = await drain();
const nPlayers = Number(sql1(`select count(*) from players where brand_id='${brand.id}'`));
const evTot = Number(sql1(`select count(*) from events_raw where brand_id='${brand.id}'`));
const failed = Number(sql1(`select count(*) from events_raw where brand_id='${brand.id}' and status in ('failed')`));
const times = {};
for (const [name, path] of [["board", `/board?brandId=${brand.id}`], ["board_todas", `/board`], ["players_lista", `/players?brandId=${brand.id}&limit=50`], ["busca_q", `/players?brandId=${brand.id}&q=Silva&limit=50`], ["dashboard", `/dashboard/summary?brandId=${brand.id}`], ["dashboard_todas", `/dashboard/summary`], ["coluna_frio", `/board/column/frio?brandId=${brand.id}&limit=50`]]) {
  const ms = [];
  for (let i = 0; i < 5; i++) { const t0 = performance.now(); await owner.get(path); ms.push(performance.now() - t0); }
  ms.sort((a, b) => a - b); times[name] = { p50: Math.round(ms[2]), max: Math.round(ms[4]) };
}
const csv0 = performance.now(); const r = await owner.call("GET", `/exports/players.csv?brandId=${brand.id}`, undefined, { raw: true });
times.export_csv = { ms: Math.round(performance.now() - csv0), bytes: r.buf.length, status: r.status, linhas: r.buf.toString().split("\n").length };
console.log(JSON.stringify({ fase: "B", jogadores: nPlayers, eventosTotal: evTot, falhos: failed, envioBMs: sendB, esperaBMs: drainB, tempos: times }, null, 1));
