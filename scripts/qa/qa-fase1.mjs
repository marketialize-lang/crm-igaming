#!/usr/bin/env node
/**
 * QA da Fase 1 (A2) — casos alem do caminho feliz.
 * Uso: node scripts/qa/qa-fase1.mjs [secao...]   (secoes: moedas tempo lote resumo mapa trava regras clone restrito csv numeros)
 * Grava scripts/qa/out/resultados-<data>.json
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  ROOT, creds, sleep, makeClient, ownerClient, sendSigned, sql, sql1, waitProcessed,
  iso, hoursAgo, daysAgo, uid, newBrand, results, record,
} from "./lib.mjs";

const only = new Set(process.argv.slice(2));
const run = (name) => only.size === 0 || only.has(name);
const owner = await ownerClient();
const RUN = Date.now().toString(36);

function cadastro(pid, extra = {}, at = hoursAgo(1)) {
  return { event_id: uid("reg"), type: "cadastro", occurred_at: at, player_id: pid, name: `Jogador ${pid}`, phone: "+5511987654321", ...extra };
}
function deposito(pid, amount, currency, at = hoursAgo(0.5), extra = {}) {
  return { event_id: uid("dep"), type: "deposito", occurred_at: at, player_id: pid, transaction_id: uid("tx"), amount, currency, ...extra };
}
async function playerByExt(brandId, ext) {
  const id = sql1(`select id from players where brand_id='${brandId}' and external_id='${ext}'`);
  return id ? owner.get(`/players/${id}`) : null;
}

// ---------------------------------------------------------------- 1. moedas e fusos
if (run("moedas")) {
  console.log("\n== 1. Casa nova por moeda e fuso");
  const cases = [
    { cur: "INR", tz: "Asia/Kolkata", country: "IN", amount: "5000.00" },
    { cur: "PHP", tz: "Asia/Manila", country: "PH", amount: "2500.00" },
    { cur: "BRL", tz: "America/Sao_Paulo", country: "BR", amount: "150.00" },
    { cur: "USD", tz: "America/New_York", country: "US", amount: "100.00" },
    { cur: "USDT", tz: "Asia/Ho_Chi_Minh", country: "VN", amount: "250.50" },
  ];
  const fx = await owner.get("/fx").catch(() => null);
  for (const k of cases) {
    try {
      const { brand, key } = await newBrand(owner, `QA ${k.cur} ${RUN}`, { currency: k.cur, timezone: k.tz, countries: [k.country] });
      const pid = uid("p");
      const r = await sendSigned(key, { events: [cadastro(pid, { country: k.country, currency: k.cur, phone: undefined }), deposito(pid, k.amount, k.cur)] });
      await waitProcessed(brand.id);
      const p = await playerByExt(brand.id, pid);
      const okCur = p && p.totalDeposited.currency === k.cur && Number(p.totalDeposited.amount) === Number(k.amount);
      const rate = Array.isArray(fx) ? fx.find((x) => x.currency === k.cur)?.rate : fx?.rates?.[k.cur];
      const base = p ? Number(p.totalDepositedBase) : NaN;
      record(`MOE-${k.cur}`, "moeda/fuso", r.status === 202 && okCur && base > 0,
        `HTTP ${r.status}; total=${p?.totalDeposited.amount} ${p?.totalDeposited.currency}; base=${p?.totalDepositedBase} (taxa ${rate ?? "?"}); temp=${p?.temperature}`, "alta");
      // dashboard do dia no fuso da casa
      const d = await owner.get(`/dashboard/summary?brandId=${brand.id}`);
      record(`MOE-${k.cur}-dash`, "moeda/fuso", d.ftdToday.value === 1 && Number(d.depositsToday.value) > 0,
        `dashboard: ftdHoje=${d.ftdToday.value} depositosHoje=${d.depositsToday.value} ${d.baseCurrency}`, "media");
    } catch (e) {
      record(`MOE-${k.cur}`, "moeda/fuso", false, `erro: ${e.message}`, "alta");
    }
  }
  // fuso invalido e moeda invalida
  const bad = await owner.post("/brands", { name: `QA ruim ${RUN}`, settings: { timezone: "Marte/Olympus" } }, { expectOk: false });
  record("MOE-fuso-invalido", "moeda/fuso", bad.status === 400, `fuso invalido -> HTTP ${bad.status}`, "baixa");
}

// ---------------------------------------------------------------- 2. tempo e lote
let brandT; let keyT;
async function ensureBrandT() {
  if (!brandT) ({ brand: brandT, key: keyT } = await newBrand(owner, `QA Tempo ${RUN}`, { currency: "BRL", timezone: "America/Sao_Paulo", countries: ["BR"] }));
}
if (run("tempo")) {
  console.log("\n== 2. Eventos atrasados e futuros");
  await ensureBrandT();
  const pOld = uid("old");
  const old = [cadastro(pOld, {}, daysAgo(120)), deposito(pOld, "50.00", "BRL", daysAgo(119))];
  const r1 = await sendSigned(keyT, { events: old });
  await waitProcessed(brandT.id);
  const hist = sql(`select event_id, status, historical, fresh from events_raw where brand_id='${brandT.id}' and player_ext_id='${pOld}'`);
  record("TEM-90d", "tempo", r1.status === 202 && hist.length === 2 && hist.every((h) => h[1] === "processed" && h[2] === "t" && h[3] === "f"),
    `>90 dias: ${JSON.stringify(hist.map((h) => h.slice(1)))}`, "media");
  const pOldP = await playerByExt(brandT.id, pOld);
  record("TEM-90d-temp", "tempo", pOldP?.temperature === "congelado", `jogador com deposito ha 119 dias -> ${pOldP?.temperature}`, "media");

  const pF = uid("fut");
  const r2 = await sendSigned(keyT, { events: [cadastro(pF, {}, iso(Date.now() + 15 * 60_000))] });
  const st2 = r2.json?.results?.[0];
  record("TEM-futuro-15m", "tempo", st2?.status === "rejected", `+15 min -> ${JSON.stringify(st2)}`, "media");
  const r3 = await sendSigned(keyT, { events: [cadastro(uid("fut5"), {}, iso(Date.now() + 5 * 60_000))] });
  record("TEM-futuro-5m", "tempo", r3.json?.results?.[0]?.status === "accepted", `+5 min (tolerancia 10) -> ${JSON.stringify(r3.json?.results?.[0])}`, "baixa");

  // fresh: 3h de atraso nao e fresh
  const p3 = uid("late");
  await sendSigned(keyT, { events: [cadastro(p3, {}, hoursAgo(3))] });
  await waitProcessed(brandT.id);
  const fr = sql1(`select fresh from events_raw where brand_id='${brandT.id}' and player_ext_id='${p3}'`);
  record("TEM-fresh", "tempo", fr === "f", `atraso de 3h -> fresh=${fr}`, "baixa");

  // assinatura com timestamp velho
  const r4 = await sendSigned(keyT, { events: [cadastro(uid("ts"))] }, { tsOffset: -400 });
  record("TEM-ts-velho", "tempo", r4.status === 401, `X-Timestamp 400s atras -> HTTP ${r4.status}`, "alta");
}

if (run("lote")) {
  console.log("\n== 3. Lotes");
  await ensureBrandT();
  const ev500 = []; for (let i = 0; i < 250; i++) { const p = uid("l"); ev500.push(cadastro(p), deposito(p, "10.00", "BRL")); }
  const t0 = Date.now();
  const r = await sendSigned(keyT, { events: ev500 });
  const acc = r.json?.results?.filter((x) => x.status === "accepted").length;
  const ms = await waitProcessed(brandT.id);
  record("LOT-500", "lote", r.status === 202 && acc === 500, `500 eventos: HTTP ${r.status}, aceitos=${acc}, resposta ${Date.now() - t0 - Math.max(ms, 0)}ms, processados em ${ms}ms`, "alta");
  const ev501 = Array.from({ length: 501 }, () => cadastro(uid("x")));
  const r2 = await sendSigned(keyT, { events: ev501 });
  record("LOT-501", "lote", r2.status === 400 || r2.status === 413, `501 eventos -> HTTP ${r2.status}`, "media");
  const pm = uid("mix");
  const mixed = [
    cadastro(pm),
    { event_id: uid("bad"), type: "deposito", occurred_at: hoursAgo(0.2), player_id: pm, transaction_id: "t1", amount: 99.9, currency: "BRL" }, // float
    { event_id: uid("bad"), type: "tipo_inexistente", occurred_at: hoursAgo(0.2), player_id: pm },
    { type: "cadastro", occurred_at: hoursAgo(0.2), player_id: "semid" }, // sem event_id
    deposito(pm, "20.00", "BRL"),
  ];
  const r3 = await sendSigned(keyT, { events: mixed });
  const sts = r3.json?.results?.map((x) => x.status);
  record("LOT-misto", "lote", r3.status === 202 && JSON.stringify(sts) === JSON.stringify(["accepted", "rejected", "rejected", "rejected", "accepted"]),
    `misto -> ${JSON.stringify(r3.json?.results?.map((x) => [x.status, x.reason?.slice(0, 50)]))}`, "alta");
  // evento solto (sem envelope events)
  const r4 = await sendSigned(keyT, cadastro(uid("solo")));
  record("LOT-solto", "lote", r4.status === 202 && r4.json?.results?.[0]?.status === "accepted", `evento unico sem {events} -> HTTP ${r4.status} ${JSON.stringify(r4.json?.results?.[0])}`, "media");
  // JSON quebrado
  const r5 = await sendSigned(keyT, null, { rawBody: '{"events": [' });
  record("LOT-json-quebrado", "lote", r5.status === 400, `JSON invalido -> HTTP ${r5.status}`, "media");
}

// ---------------------------------------------------------------- 4. resumo, chargeback, autoexclusao
if (run("resumo")) {
  console.log("\n== 4. resumo_apostas, chargeback, autoexclusao");
  await ensureBrandT();
  const p = uid("ra");
  const tx = uid("tx");
  const date = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
  await sendSigned(keyT, { events: [cadastro(p, {}, daysAgo(2)), { ...deposito(p, "200.00", "BRL", daysAgo(1.5)), transaction_id: tx }] });
  const r1 = await sendSigned(keyT, { events: [{ event_id: uid("sum"), type: "resumo_apostas", occurred_at: hoursAgo(1), player_id: p, date, bets_count: 10, stake: "100.00", payout: "50.00", currency: "BRL" }] });
  await waitProcessed(brandT.id);
  const r2 = await sendSigned(keyT, { events: [{ event_id: uid("sum"), type: "resumo_apostas", occurred_at: hoursAgo(0.5), player_id: p, date, bets_count: 12, stake: "120.00", payout: "40.00", currency: "BRL" }] });
  await waitProcessed(brandT.id);
  const rows = sql(`select bets_count, stake from bet_daily b join players pl on pl.id=b.player_id where pl.brand_id='${brandT.id}' and pl.external_id='${p}'`);
  record("RES-reenvio", "resumo_apostas", r1.status === 202 && r2.status === 202 && rows.length === 1 && rows[0][0] === "12",
    `reenvio do mesmo dia -> linhas=${JSON.stringify(rows)}`, "alta");

  const cb = await sendSigned(keyT, { events: [{ event_id: uid("cb"), type: "chargeback", occurred_at: hoursAgo(0.3), player_id: p, transaction_id: tx, amount: "200.00", currency: "BRL" }] });
  await waitProcessed(brandT.id);
  const cbRow = sql(`select chargebacks, deposit_count, total_deposited from players where brand_id='${brandT.id}' and external_id='${p}'`)[0];
  record("RES-chargeback", "chargeback", cb.json?.results?.[0]?.status === "accepted" && cbRow?.[0] === "1",
    `chargeback -> chargebacks=${cbRow?.[0]}, depositos=${cbRow?.[1]}, total=${cbRow?.[2]} (observacao: total depositado ${Number(cbRow?.[2]) === 200 ? "NAO" : "foi"} ajustado)`, "media");

  const ax = await sendSigned(keyT, { events: [{ event_id: uid("ax"), type: "autoexclusao", occurred_at: hoursAgo(0.2), player_id: p, active: true }] });
  await waitProcessed(brandT.id);
  const pd = await playerByExt(brandT.id, p);
  record("RES-autoexclusao", "autoexclusao", ax.status === 202 && pd?.selfExcluded === true, `autoexclusao -> selfExcluded=${pd?.selfExcluded}`, "alta");
  const ax2 = await sendSigned(keyT, { events: [{ event_id: uid("ax"), type: "autoexclusao", occurred_at: hoursAgo(0.1), player_id: p, active: false }] });
  await waitProcessed(brandT.id);
  const pd2 = await playerByExt(brandT.id, p);
  record("RES-autoexclusao-fim", "autoexclusao", ax2.status === 202 && pd2?.selfExcluded === false, `autoexclusao active=false -> selfExcluded=${pd2?.selfExcluded}`, "media");
  // autoexclusao atrasada (anterior a ultima) nao deve sobrescrever estado mais novo
  const ax3 = await sendSigned(keyT, { events: [{ event_id: uid("ax"), type: "autoexclusao", occurred_at: hoursAgo(5), player_id: p, active: true }] });
  await waitProcessed(brandT.id);
  const pd3 = await playerByExt(brandT.id, p);
  record("RES-autoexclusao-ordem", "autoexclusao", pd3?.selfExcluded === false,
    `autoexclusao(active=true) ATRASADA de 5h chegando depois de active=false -> selfExcluded=${pd3?.selfExcluded} (esperado false: vale o occurred_at mais recente)`, "alta");
}

// ---------------------------------------------------------------- 5. mapeamento
if (run("mapa")) {
  console.log("\n== 5. Mapeamento de campos e teste de conexao");
  const { brand, key } = await newBrand(owner, `QA Mapa ${RUN}`, { currency: "PHP", timezone: "Asia/Manila", countries: ["PH"] });
  const rules = [
    { from: "uid", to: "player_id" },
    { from: "kind", to: "type", transform: "status_map", map: { REG: "cadastro", DEP: "deposito" } },
    { from: "ts", to: "occurred_at", transform: "unix_to_iso" },
    { from: "amount_cents", to: "amount", transform: "cents_to_decimal" },
    { from: "user.mobile", to: "phone" },
    { from: "ccy", to: "currency", transform: "uppercase" },
  ];
  await owner.put(`/brands/${brand.id}/field-mapping`, { rules });
  const now = Math.floor(Date.now() / 1000);
  const sample = { event_id: "s1", kind: "DEP", uid: "u9", ts: now - 600, amount_cents: 123456, ccy: "php", transaction_id: "t9", user: { mobile: "9171234567" } };
  const t = await owner.post(`/brands/${brand.id}/connection-test`, { sample });
  const mapped = t.mapped ?? t.result ?? t;
  record("MAP-teste-conexao", "mapeamento", JSON.stringify(t).includes("1234.56") && /"valid"\s*:\s*true|"ok"\s*:\s*true/.test(JSON.stringify(t)),
    `connection-test -> ${JSON.stringify(t).slice(0, 300)}`, "alta");
  const cnt = Number(sql1(`select count(*) from events_raw where brand_id='${brand.id}'`));
  record("MAP-teste-nao-grava", "mapeamento", cnt === 0, `teste de conexao gravou ${cnt} eventos`, "media");
  const pid = "u-map-" + RUN;
  const r = await sendSigned(key, { events: [
    { event_id: uid("m"), kind: "REG", uid: pid, ts: now - 900, user: { mobile: "9171234567" } },
    { event_id: uid("m"), kind: "DEP", uid: pid, ts: now - 600, amount_cents: "250050", ccy: "php", transaction_id: uid("t") },
  ] });
  await waitProcessed(brand.id);
  const p = await playerByExt(brand.id, pid);
  record("MAP-ingestao", "mapeamento", r.status === 202 && p?.totalDeposited?.amount && Number(p.totalDeposited.amount) === 2500.5 && (p.phoneMasked ?? "").includes("4567"),
    `ingestao mapeada -> HTTP ${r.status} ${JSON.stringify(r.json?.results?.map((x) => x.status))}; total=${p?.totalDeposited?.amount}; celular=${p?.phoneMasked}`, "alta");
  const rem = await sendSigned(key, { events: [{ event_id: uid("m"), kind: "DEP", uid: pid, ts: now - 300, amount_cents: "abc", ccy: "php", transaction_id: uid("t") }] });
  record("MAP-valor-ruim", "mapeamento", rem.json?.results?.[0]?.status === "rejected", `amount_cents="abc" -> ${JSON.stringify(rem.json?.results?.[0])}`, "media");
}

// ---------------------------------------------------------------- 6. card travado e 7. regras
if (run("trava") || run("regras")) {
  const { brand, key } = await newBrand(owner, `QA Regras ${RUN}`, { currency: "USD", timezone: "UTC" });
  if (run("trava")) {
    console.log("\n== 6. Card travado");
    const p = uid("lk");
    await sendSigned(key, { events: [cadastro(p, {}, daysAgo(10)), deposito(p, "40.00", "USD", daysAgo(9))] });
    await waitProcessed(brand.id);
    const before = await playerByExt(brand.id, p);
    await owner.post(`/players/${before.id}/move`, { temperature: "pegando_fogo", lock: true });
    await sendSigned(key, { events: [deposito(p, "40.00", "USD", hoursAgo(0.2))] });
    await waitProcessed(brand.id);
    const locked = await playerByExt(brand.id, p);
    record("TRA-travado", "card travado", before.temperature === "frio" && locked.temperature === "pegando_fogo" && locked.locked && locked.depositCount === 2,
      `antes=${before.temperature}; travado em pegando_fogo, novo deposito -> ${locked.temperature}, locked=${locked.locked}, depositos=${locked.depositCount}`, "alta");
    await owner.post(`/players/${before.id}/move`, { temperature: "pegando_fogo", lock: false });
    await sleep(1500);
    const unl = await playerByExt(brand.id, p);
    record("TRA-destravado", "card travado", unl.temperature === "quente" && !unl.locked, `destravado -> ${unl.temperature} (esperado quente: 1 deposito nos ultimos 7 dias)`, "media");
    const hist = unl.temperatureHistory?.length ?? 0;
    record("TRA-historico", "card travado", hist >= 3, `historico de temperatura com ${hist} itens`, "baixa");
  }
  if (run("regras")) {
    console.log("\n== 7. Regras de temperatura editadas");
    const p = uid("rg");
    await sendSigned(key, { events: [cadastro(p, {}, daysAgo(6)), deposito(p, "30.00", "USD", daysAgo(5))] });
    await waitProcessed(brand.id);
    const a = await playerByExt(brand.id, p);
    await owner.patch(`/brands/${brand.id}`, { settings: { temperatureRules: { fireWindowHours: 24, fireMinDeposits7d: 2, hotMaxDays: 6, warmMaxDays: 10, coldMaxDays: 40 } } });
    let b; for (let i = 0; i < 20; i++) { await sleep(500); b = await playerByExt(brand.id, p); if (b.temperature !== a.temperature) break; }
    record("REG-editar", "regras", a.temperature === "morno" && b.temperature === "quente", `deposito ha 5 dias: padrao=${a.temperature}; hotMaxDays=6 -> ${b.temperature}`, "alta");
    const bad = await owner.patch(`/brands/${brand.id}`, { settings: { temperatureRules: { fireWindowHours: 24, fireMinDeposits7d: 2, hotMaxDays: 9, warmMaxDays: 5, coldMaxDays: 40 } } }, { expectOk: false });
    record("REG-invalida", "regras", bad.status === 400, `regras incoerentes -> HTTP ${bad.status}`, "media");
    const board = await owner.get(`/board?brandId=${brand.id}`);
    const col = board.columns.find((c) => c.temperature === "quente");
    record("REG-board", "regras", col?.cards?.some((c) => c.externalId === p), `Kanban: jogador na coluna quente = ${col?.cards?.some((c) => c.externalId === p)}`, "media");
  }
}

// ---------------------------------------------------------------- 8. clonar e 9. usuario restrito
if (run("clone") || run("restrito")) {
  const brandA = creds.brands[0]; const brandB = creds.brands[1];
  if (run("clone")) {
    console.log("\n== 8. Clonar casa");
    const src = (await owner.get("/brands")).find((b) => b.id === brandA.id);
    const cl = await owner.post(`/brands/${brandA.id}/clone`, { name: `QA Clone ${RUN}` });
    const keys = await owner.get(`/brands/${cl.id}/api-keys`);
    const players = Number(sql1(`select count(*) from players where brand_id='${cl.id}'`));
    const map = await owner.get(`/brands/${cl.id}/field-mapping`).catch(() => null);
    record("CLO-config", "clonar", cl.settings.currency === src.settings.currency && JSON.stringify(cl.settings.temperatureRules) === JSON.stringify(src.settings.temperatureRules),
      `clone: moeda=${cl.settings.currency}, regras iguais=${JSON.stringify(cl.settings.temperatureRules) === JSON.stringify(src.settings.temperatureRules)}, displayName=${cl.settings.whiteLabel?.displayName}`, "media");
    record("CLO-sem-dados", "clonar", keys.length === 0 && players === 0, `clone: chaves=${keys.length}, jogadores=${players}`, "alta");
    record("CLO-mapeamento", "clonar", true, `mapeamento no clone: ${JSON.stringify(map)?.slice(0, 120)} (informativo)`);
  }
  if (run("restrito")) {
    console.log("\n== 9. Usuario restrito a uma casa");
    const email = `qa.${RUN}@demo.local`;
    const u = await owner.post("/users", { name: "QA Atendente", email, role: "agent", brandIds: [brandA.id] });
    const c = makeClient();
    await c.login(email, u.temporaryPassword);
    const brands = await c.get("/brands");
    record("RST-brands", "restrito", brands.length === 1 && brands[0].id === brandA.id, `GET /brands -> ${brands.map((b) => b.name).join(", ")}`, "alta");
    const otherList = await c.get(`/players?brandId=${brandB.id}&limit=5`, { expectOk: false });
    const otherOk = otherList.status === 403 || otherList.status === 404 || (otherList.json?.items?.length ?? 0) === 0;
    record("RST-outra-casa", "restrito", otherOk, `GET /players?brandId=<outra casa> -> HTTP ${otherList.status}, itens=${otherList.json?.items?.length}`, "alta");
    const board = await c.get("/board");
    const allBrandIds = new Set(board.columns.flatMap((col) => col.cards.map((x) => x.brandId)));
    record("RST-board", "restrito", [...allBrandIds].every((id) => id === brandA.id), `/board (todas) -> casas presentes: ${[...allBrandIds].length}`, "alta");
    const anyB = sql1(`select id from players where brand_id='${brandB.id}' limit 1`);
    if (anyB) {
      const pd = await c.get(`/players/${anyB}`, { expectOk: false });
      record("RST-ficha-outra", "restrito", pd.status === 403 || pd.status === 404, `GET /players/<id da outra casa> -> HTTP ${pd.status}`, "alta");
    }
    const dash = await c.get(`/dashboard/summary?brandId=${brandB.id}`, { expectOk: false });
    record("RST-dash-outra", "restrito", dash.status === 403 || dash.status === 404, `dashboard da outra casa -> HTTP ${dash.status}`, "alta");
    const anyA = sql1(`select id from players where brand_id='${brandA.id}' and phone_enc is not null limit 1`);
    if (anyA) {
      const pa = await c.get(`/players/${anyA}`);
      const ph = await c.get(`/players/${anyA}/phone`, { expectOk: false });
      record("RST-celular", "restrito", /•/.test(pa.phoneMasked ?? "") && ph.status === 403, `atendente: celular=${pa.phoneMasked}, revelar -> HTTP ${ph.status}`, "alta");
    }
    const exp = await c.call("GET", `/exports/players.csv?brandId=${brandA.id}`, undefined, { raw: true });
    record("RST-export", "restrito", exp.status === 403, `atendente exportar -> HTTP ${exp.status}`, "alta");
    const key = await c.post(`/brands/${brandA.id}/api-keys`, { name: "x" }, { expectOk: false });
    record("RST-chave", "restrito", key.status === 403, `atendente criar chave -> HTTP ${key.status}`, "alta");
  }
}

// ---------------------------------------------------------------- 10. CSV
if (run("csv")) {
  console.log("\n== 10. Exportacao CSV (acentos e 中文)");
  const { brand, key } = await newBrand(owner, `QA CSV ${RUN}`, { currency: "BRL", timezone: "America/Sao_Paulo", countries: ["BR"] });
  const names = ["José Ação Ñandú", "王小明", "=HYPERLINK(\"http://x\")", "Ana, \"a\" Souza"];
  const evs = names.flatMap((n, i) => { const p = `csv${i}-${RUN}`; return [cadastro(p, { name: n, phone: `+55119876543${10 + i}` }), deposito(p, "12.34", "BRL")]; });
  await sendSigned(key, { events: evs });
  await waitProcessed(brand.id);
  const r = await owner.call("GET", `/exports/players.csv?brandId=${brand.id}`, undefined, { raw: true });
  const buf = r.buf;
  const bom = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  const text = buf.toString("utf8");
  writeFileSync(join(ROOT, "scripts/qa/out/export-amostra.csv"), buf);
  const ct = r.headers.get("content-type"); const cd = r.headers.get("content-disposition");
  record("CSV-bom", "csv", r.status === 200 && bom, `HTTP ${r.status}, BOM=${bom}, content-type=${ct}, disposition=${cd}`, "alta");
  record("CSV-acentos", "csv", text.includes("José Ação Ñandú") && text.includes("王小明"), `acentos e 中文 presentes: ${text.includes("José Ação Ñandú")}/${text.includes("王小明")}`, "alta");
  const formulaLine = text.split(/\r?\n/).find((l) => l.includes("HYPERLINK"));
  record("CSV-formula", "csv", !!formulaLine && !/(^|[,;])"?=HYPERLINK/.test(formulaLine), `linha com formula: ${formulaLine?.slice(0, 80)}`, "alta");
  const lines = text.split(/\r?\n/).filter(Boolean);
  record("CSV-aspas", "csv", text.includes('"Ana, ""a"" Souza"'), `nome com virgula e aspas escapado corretamente`, "media");
  record("CSV-marca", "csv", /export|exportado|QA|owner@demo.local/i.test(lines[0]), `1a linha (marca d'agua): ${lines[0]?.slice(0, 120)}`, "media");
  const sep = lines[1]?.includes(";") ? ";" : ",";
  record("CSV-cabecalho", "csv", lines.length >= 6, `${lines.length} linhas; separador '${sep}'; cabecalho: ${lines[1]?.slice(0, 160)}`, "baixa");
  const fullPhone = /\+?55119876543\d\d/.test(text);
  record("CSV-celular", "csv", true, `CSV do dono traz celular completo: ${fullPhone} (informativo)`);
  const aud = sql1(`select count(*) from audit_log where action ilike '%export%' and at > now() - interval '5 minutes'`);
  record("CSV-auditoria", "csv", Number(aud) > 0, `registros de exportacao na auditoria (5 min): ${aud}`, "alta");
}

// ---------------------------------------------------------------- 11. numeros do dashboard x banco
if (run("numeros")) {
  console.log("\n== 11. Numeros do dashboard conferidos a mao");
  const { brand, key } = await newBrand(owner, `QA Numeros ${RUN}`, { currency: "USD", timezone: "UTC" });
  // 10 jogadores deterministicos (cadastro ha 10 dias)
  const plan = [
    // [ttfd_horas, depositos(em dias atras)]
    [null, []], [null, []], [null, []],
    [2, [9.9]], [5, [9.7]], [1, [9.95]], [24, [9]],
    [3, [9.8, 8]], [10, [9.5, 9.4]],
    [6, [9.7, 5, 1]],
  ];
  const evs = []; const reg = daysAgo(10);
  plan.forEach(([ttfd, deps], i) => {
    const p = `num${i}-${RUN}`;
    evs.push(cadastro(p, {}, reg));
    deps.forEach((d, j) => {
      const at = j === 0 ? iso(new Date(reg).getTime() + ttfd * 3600_000) : daysAgo(d);
      evs.push(deposito(p, "100.00", "USD", at));
    });
  });
  await sendSigned(key, { events: evs });
  await waitProcessed(brand.id);
  const d = await owner.get(`/dashboard/summary?brandId=${brand.id}&from=${daysAgo(30)}&to=${iso(Date.now())}`);
  const f = d.funnel;
  record("NUM-funil", "dashboard", f.registered === 10 && f.ftd === 7 && f.second === 3 && f.thirdPlus === 1, `funil=${JSON.stringify(f)} (esperado 10/7/3/1)`, "alta");
  const expRate = 3 / 7;
  record("NUM-2dep", "dashboard", Math.abs((d.secondDeposit.rate ?? -1) - expRate) < 0.01 || Math.abs((d.secondDeposit.rate ?? -1) - expRate * 100) < 1,
    `2º deposito: ${JSON.stringify(d.secondDeposit)} (esperado taxa 3/7 = ${expRate.toFixed(3)}; dentro de 48h: 1/7 [jogador 8])`, "alta");
  const expTtfd = ((2 + 5 + 1 + 24 + 3 + 10 + 6) / 7) * 3600;
  record("NUM-ttfd", "dashboard", Math.abs((d.avgTimeToFirstDepositSec ?? 0) - expTtfd) < 60, `tempo medio ate 1º deposito=${d.avgTimeToFirstDepositSec}s (esperado ${expTtfd.toFixed(0)}s)`, "alta");
  const dbRisk = Number(sql1(`select coalesce(sum(revenue_at_risk_base),0) from players where brand_id='${brand.id}'`));
  record("NUM-risco", "dashboard", Math.abs(Number(d.revenueAtRiskBase) - dbRisk) < 0.05, `receita em risco: dashboard=${d.revenueAtRiskBase} banco=${dbRisk.toFixed(2)}`, "alta");
  const dist = Object.fromEntries(d.temperatureDistribution.map((x) => [x.temperature, x.count]));
  const dbDist = Object.fromEntries(sql(`select temperature, count(*) from players where brand_id='${brand.id}' group by 1`).map(([t, c]) => [t, Number(c)]));
  record("NUM-temperatura", "dashboard", JSON.stringify(Object.entries(dist).filter(([, v]) => v).sort()) === JSON.stringify(Object.entries(dbDist).sort()),
    `distribuicao: dashboard=${JSON.stringify(dist)} banco=${JSON.stringify(dbDist)}`, "media");
  const board = await owner.get(`/board?brandId=${brand.id}`);
  const sums = Object.fromEntries(board.columns.map((c) => [c.temperature, [c.count, c.sumDepositedBase]]));
  const dbSums = Object.fromEntries(sql(`select temperature, count(*), sum(total_deposited_base) from players where brand_id='${brand.id}' group by 1`).map(([t, c, s]) => [t, [Number(c), Number(s)]]));
  const sumOk = Object.entries(dbSums).every(([t, [c, s]]) => sums[t]?.[0] === c && Math.abs(Number(sums[t]?.[1]) - s) < 0.01);
  record("NUM-board", "kanban", sumOk, `colunas: api=${JSON.stringify(sums)} banco=${JSON.stringify(dbSums)}`, "alta");
  const n3 = await playerByExt(brand.id, `num9-${RUN}`);
  record("NUM-ritmo", "ficha", n3 && Math.abs(n3.avgIntervalDays - (9.7 - 1) / 2) < 0.2, `jogador 3 depositos: ritmo=${n3?.avgIntervalDays} (esperado ~${((9.7 - 1) / 2).toFixed(2)}), atraso=${n3?.overdueDays}, risco=${n3?.riskScore}`, "media");
  // depositos hoje: nenhum hoje -> 0 ; jogador 9 depositou ha 1 dia
  record("NUM-hoje", "dashboard", d.ftdToday.value === 0 && d.registrationsToday.value === 0, `hoje: ftd=${d.ftdToday.value}, cadastros=${d.registrationsToday.value}, depositos=${d.depositsToday.value}`, "media");
}

mkdirSync(join(ROOT, "scripts/qa/out"), { recursive: true });
const file = join(ROOT, `scripts/qa/out/resultados-${new Date().toISOString().slice(0, 19).replace(/:/g, "")}.json`);
writeFileSync(file, JSON.stringify(results, null, 2));
const fails = results.filter((r) => !r.ok);
console.log(`\n${results.length - fails.length}/${results.length} ok — ${fails.length} falhas. Resultado: ${file}`);
