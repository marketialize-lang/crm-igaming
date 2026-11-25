/**
 * Diagnostico gratuito offline (`pnpm diagnostico`): rejeita dados pessoais, valida o layout, calcula receita em risco, indicio de bonus,
 * prejuizo por jogador, royalty, liquidez e a proposta de piloto, e gera o relatorio em pt/en/zh a partir do export de exemplo.
 * Nao precisa de banco.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { analyze, DAY } from "../src/diagnostico/analysis.js";
import { LayoutError, PiiError, isPiiHeader, piiValueReason } from "../src/diagnostico/pii.js";
import { guardTables, loadTables, parseCsv, readDataset, toDataset } from "../src/diagnostico/parse.js";
import { renderReport } from "../src/diagnostico/report.js";
import { main, runDiagnostico } from "../src/scripts/diagnostico.js";
import { LANGS } from "../src/diagnostico/i18n.js";
import type { Dataset } from "../src/diagnostico/types.js";

const EXAMPLE = fileURLToPath(new URL("../../../../docs/exemplos/diagnostico", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "diag-"));
const write = (dir: string, name: string, text: string) => writeFileSync(join(dir, name), text);
const CLEAN_DEPOSITS = "player_id,at,amount\nh1,2026-03-01T10:00:00Z,50\nh1,2026-03-03T10:00:00Z,50\n";

describe("dados pessoais: rejeitar, nunca processar", () => {
  test("cabecalhos de telefone, e-mail, nome, documento, endereco e IP", () => {
    for (const h of ["phone", "Telefone", "celular", "whatsapp", "email", "E-mail", "user_email", "nome", "full_name", "first_name", "cpf", "document", "address", "endereco", "ip", "ip", "手机", "邮箱", "姓名"])
      assert.equal(isPiiHeader(h), true, h);
    for (const h of ["player_id", "at", "amount", "currency", "status", "method", "registered_at", "country", "source", "requested_at", "paid_at", "kind", "campaign", "game_id", "provider", "stake", "payout", "bets_count", "type", "key", "value", "date"])
      assert.equal(isPiiHeader(h), false, h);
  });
  test("valores com cara de e-mail, CPF ou telefone", () => {
    assert.equal(piiValueReason("joao@exemplo.com", false), "email");
    assert.equal(piiValueReason("123.456.789-09", false), "documento");
    assert.equal(piiValueReason("+55 (11) 91234-5678", true), "telefone");
    assert.equal(piiValueReason("5511912345678", true), "telefone");
    assert.equal(piiValueReason("a91f03c27b44", true), null, "hash e ok");
    assert.equal(piiValueReason("s20260101_u00275", true), null);
    assert.equal(piiValueReason("2026-03-01T10:00:00Z", false), null);
    assert.equal(piiValueReason("1234567890.55", false), null, "valor monetario nao e telefone");
  });
  for (const [name, files] of [
    ["coluna de telefone", { "players.csv": "player_id,telefone\nh1,5511912345678\n" }],
    ["coluna de e-mail", { "players.csv": "player_id,email\nh1,x@y.com\n" }],
    ["coluna de nome", { "players.csv": "player_id,nome,country\nh1,Joao,BR\n" }],
    ["e-mail escondido em player_id", { "deposits.csv": "player_id,at,amount\njoao@exemplo.com,2026-03-01T10:00:00Z,50\n" }],
    ["telefone como player_id", { "deposits.csv": "player_id,at,amount\n5511912345678,2026-03-01T10:00:00Z,50\n" }],
    ["IP", { "players.csv": "player_id,ip\nh1,10.0.0.1\n" }],
  ] as const) {
    test(`rejeita: ${name} (nada e gerado)`, async () => {
      const dir = tmp(), out = join(tmp(), "relatorio");
      try {
        write(dir, "deposits.csv", CLEAN_DEPOSITS);
        for (const [f, t] of Object.entries(files)) write(dir, f, t);
        await assert.rejects(() => runDiagnostico({ input: dir, out, langs: LANGS }), (e: unknown) => e instanceof PiiError && e.findings.length > 0);
        assert.equal(existsSync(out), false, "nenhum relatorio e gravado");
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });
  }
  test("CLI: codigo de saida 2 e mensagem nos 3 idiomas", async () => {
    const dir = tmp();
    const errs: string[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { errs.push(a.join(" ")); };
    try {
      write(dir, "deposits.csv", CLEAN_DEPOSITS);
      write(dir, "players.csv", "player_id,telefone\nh1,5511912345678\n");
      assert.equal(await main(["--in", dir, "--out", join(dir, "o")]), 2);
    } finally { console.error = orig; rmSync(dir, { recursive: true, force: true }); }
    const all = errs.join("\n");
    assert.match(all, /ARQUIVO REJEITADO/);
    assert.match(all, /FILE REJECTED/);
    assert.match(all, /文件被拒绝/);
    assert.match(all, /players\.csv/);
  });
  test("layout: deposits obrigatorio, colunas desconhecidas e tipo de custo invalido", () => {
    const dir = tmp();
    try {
      write(dir, "players.csv", "player_id\nh1\n");
      assert.throws(() => readDataset(dir), (e: unknown) => e instanceof LayoutError && /deposits/.test(e.message));
      write(dir, "deposits.csv", "player_id,at,amount,cor_favorita\nh1,2026-03-01T10:00:00Z,50,azul\n");
      assert.throws(() => readDataset(dir), (e: unknown) => e instanceof LayoutError && /desconhecidas/.test(e.message));
      write(dir, "deposits.csv", CLEAN_DEPOSITS);
      write(dir, "costs.csv", "type,key,value\nroyalty,pgsoft,12\n");
      assert.throws(() => readDataset(dir), (e: unknown) => e instanceof LayoutError && /type invalido/.test(e.message));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("CSV: aspas, ponto e virgula e BOM; JSON unico", () => {
    assert.deepEqual(parseCsv('﻿a;b\n"x;1";"y ""q"""\n'), [["a", "b"], ["x;1", 'y "q"']]);
    const dir = tmp();
    try {
      const f = join(dir, "export.json");
      writeFileSync(f, JSON.stringify({ deposits: [{ player_id: "h1", at: "2026-03-01T10:00:00Z", amount: 10 }], costs: [{ type: "royalty_pct", key: "pgsoft", value: 12 }] }));
      const t = loadTables(f);
      guardTables(t);
      const ds = toDataset(t);
      assert.equal(ds.deposits.length, 1);
      assert.equal(ds.costs[0]!.value, 12);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

// ------------------------------------------------------------------ analise com numeros conferidos a mao
const T0 = Date.parse("2026-03-01T00:00:00Z");
const at = (day: number, h = 12) => new Date(T0 + day * DAY + h * 3_600_000);
const base = (): Dataset => ({ players: [], deposits: [], withdrawals: [], bonuses: [], bets: [], costs: [], currency: "USD", source: "arquivos" });
const dep = (player_id: string, day: number, amount = 100) => ({ player_id, at: at(day), amount, currency: "USD", status: "confirmado" as const, method: "pix" });

describe("analise", () => {
  test("receita em risco: so quem passou do proprio ritmo; fator 0 no ritmo, 1 com 3x o intervalo; limitada ao que depositou no periodo", () => {
    const ds = base();
    // fim dos dados = dia 29. A: deposita a cada 2 dias ate o dia 20 (parado 9 dias = 4,5x o ritmo => fator 1)
    for (let d = 0; d <= 20; d += 2) ds.deposits.push(dep("A", d));
    // B: a cada 2 dias, ultimo no dia 28 (no ritmo)
    for (let d = 0; d <= 28; d += 2) ds.deposits.push(dep("B", d));
    ds.deposits.push(dep("C", 29)); // ancora o fim do periodo (1 deposito so)
    const r = analyze(ds).revenueAtRisk;
    assert.equal(r.players, 1);
    assert.equal(r.singleDepositPlayers, 1);
    assert.equal(r.top[0]!.id, "A");
    assert.equal(r.top[0]!.intervalDays, 2);
    // ritmo: 100 x 30/2 = 1500; teto: depositou 1100 em 30 dias => min(1500, 1100 x 30/30) = 1100
    assert.ok(Math.abs(r.depositsAtRisk30d - 1100) < 1, String(r.depositsAtRisk30d));
    assert.equal(r.ggrAtRisk30d, null, "sem apostas nao ha GGR");
  });

  test("bonus: indicio de quem depositaria igual x sem retorno x fora do ritmo x sem historico", () => {
    const ds = base();
    // P1 deposita de 2 em 2 dias e continua apos o bonus (no ritmo) => indicio
    for (let d = 0; d <= 20; d += 2) ds.deposits.push(dep("P1", d));
    ds.bonuses.push({ player_id: "P1", at: at(10, 13), amount: 50, kind: "deposito", campaign: "reload" });
    // P2 deposita de 2 em 2 dias ate o dia 6, bonus no dia 10 e volta so no dia 17 (fora do ritmo)
    for (let d = 0; d <= 6; d += 2) ds.deposits.push(dep("P2", d));
    ds.deposits.push(dep("P2", 17));
    ds.bonuses.push({ player_id: "P2", at: at(10), amount: 30, kind: "deposito", campaign: "reload" });
    // P3 recebe bonus e nunca mais deposita
    ds.deposits.push(dep("P3", 0));
    ds.bonuses.push({ player_id: "P3", at: at(5), amount: 20, kind: "cashback", campaign: "volta" });
    // P4 so tem 1 deposito antes (sem historico) e deposita depois
    ds.deposits.push(dep("P4", 8), dep("P4", 12));
    ds.bonuses.push({ player_id: "P4", at: at(11), amount: 10, kind: "deposito", campaign: "reload" });
    const b = analyze(ds).bonus;
    assert.equal(b.total, 110);
    assert.deepEqual([b.depositariaIgual.count, b.depositariaIgual.amount], [1, 50]);
    assert.deepEqual([b.foraDoRitmo.count, b.foraDoRitmo.amount], [1, 30]);
    assert.deepEqual([b.semRetorno.count, b.semRetorno.amount], [1, 20]);
    assert.deepEqual([b.semHistorico.count, b.semHistorico.amount], [1, 10]);
    assert.equal(b.depositariaIgual.pct, 45.5);
    assert.equal(b.byCampaign[0]!.key, "reload");
  });

  test("jogadores deficitarios: lucro = GGR - bonus - royalty - taxas - imposto", () => {
    const ds = base();
    ds.deposits.push(dep("W", 0, 1000), dep("L", 0, 1000));
    // W: GGR +500 em jogo de terceiro (12%); L: GGR +100 mas recebeu 300 de bonus
    ds.bets.push({ player_id: "W", date: "2026-03-02", game_id: "g1", provider: "pgsoft", stake: 2000, payout: 1500, bets_count: 1 });
    ds.bets.push({ player_id: "L", date: "2026-03-02", game_id: "g1", provider: "pgsoft", stake: 1000, payout: 900, bets_count: 1 });
    ds.bonuses.push({ player_id: "L", at: at(1), amount: 300, kind: "deposito", campaign: "x" });
    ds.costs.push({ type: "royalty_pct", key: "pgsoft", value: 12 }, { type: "payment_fee_pct", key: "*", value: 1 }, { type: "tax_pct", key: "*", value: 10 });
    const l = analyze(ds).losers!;
    assert.equal(l.count, 1);
    // L: 100 - 300 - 12 (royalty) - 10 (1% de 1000) - 10 (imposto 10% do GGR) = -232
    assert.equal(l.top[0]!.id, "L");
    assert.equal(l.top[0]!.net, -232);
    assert.equal(l.bonusToLosers, 300);
    assert.equal(l.bonusExceededGgr, 1);
    assert.equal(l.pctOfPlayers, 50);
  });

  test("royalty: ganho = % migrado x royalty de provedores de terceiros; jogo do criador paga 0", () => {
    const ds = base();
    ds.deposits.push(dep("A", 0), dep("A", 29));
    ds.bets.push({ player_id: "A", date: "2026-03-05", game_id: "g1", provider: "pgsoft", stake: 10_000, payout: 8000, bets_count: 1 }); // GGR 2000 x 12% = 240
    ds.bets.push({ player_id: "A", date: "2026-03-06", game_id: "g2", provider: "caiyuan-originals", stake: 10_000, payout: 9000, bets_count: 1 }); // 0
    ds.costs.push({ type: "royalty_pct", key: "pgsoft", value: 12 }, { type: "royalty_pct", key: "caiyuan-originals", value: 12 }, { type: "creator_provider", key: "caiyuan-originals", value: 1 });
    const r = analyze(ds, { migratePcts: [10, 50] }).royalty!;
    assert.equal(r.total, 240);
    assert.equal(r.nonCreator, 240);
    assert.equal(r.byProvider.find((p) => p.provider === "caiyuan-originals")!.royalty, 0);
    assert.deepEqual(r.scenarios.map((s) => s.saving), [24, 120]);
    assert.equal(r.hasCreator, true);
  });

  test("liquidez: cobertura do saldo por metodo, pagamento lento e pendente acima do SLA", () => {
    const ds = base();
    ds.deposits.push(dep("A", 0), dep("A", 9));
    for (let d = 0; d < 10; d++) {
      ds.withdrawals.push({ player_id: "A", requested_at: at(d, 10), amount: 1000, status: "pago", paid_at: new Date(at(d, 10).getTime() + (d < 4 ? 30 : 2) * 3_600_000), method: "pix" });
    }
    ds.withdrawals.push({ player_id: "A", requested_at: at(0), amount: 500, status: "solicitado", paid_at: null, method: "pix" });
    ds.costs.push({ type: "channel_balance", key: "pix", value: 2500 });
    const a = analyze(ds), q = a.liquidity;
    assert.equal(q.avgDaily, Math.round((10_000 / a.meta.days) * 100) / 100);
    assert.equal(q.byMethod[0]!.coverDaysAvg, Math.round((2500 / (10_000 / a.meta.days)) * 10) / 10);
    assert.equal(q.byMethod[0]!.risk, "medio");
    assert.equal(q.payTime.lateShare, 40, "4 de 10 acima de 24 h");
    assert.ok(q.flags.includes("pagamento_lento") && q.flags.includes("pendente_acima_do_sla") && q.flags.includes("saldo_curto:pix"));
    assert.equal(q.pending.count, 1);
  });

  test("decisao combinada: piloto com holdout, faixa conservadora e cobranca so sobre o provado", () => {
    const ds = base();
    for (let d = 0; d <= 10; d += 2) ds.deposits.push(dep("A", d, 200));
    ds.deposits.push(dep("Z", 29));
    const p = analyze(ds, { holdoutPct: 12, pilotFeePct: 20, pilotDays: 45 }).pilot;
    assert.equal(p.holdoutPct, 12);
    assert.equal(p.feePct, 20);
    assert.equal(p.days, 45);
    assert.ok(p.expected.low <= p.expected.mid && p.expected.mid <= p.expected.high);
    assert.ok(Math.abs(p.feeAtMid - p.expected.mid * 0.2) < 0.02);
    assert.match(p.successCriterion, /holdout/);
  });
});

// ------------------------------------------------------------------ relatorio + export de exemplo do simulador
describe("relatorio e export de exemplo", () => {
  test("o export de exemplo existe e e o layout documentado", () => {
    assert.deepEqual(readdirSync(EXAMPLE).sort(), ["bets.csv", "bonuses.csv", "costs.csv", "deposits.csv", "players.csv", "withdrawals.csv"]);
    assert.ok(readFileSync(join(EXAMPLE, "deposits.csv"), "utf8").startsWith("player_id,at,amount,currency,status,method"));
  });

  test("gera HTML em pt, en, zh e es + JSON, sem telefone/e-mail/nome e sem rede", async () => {
    const out = join(tmp(), "rel");
    try {
      const r = (await runDiagnostico({ input: EXAMPLE, out, langs: LANGS, now: new Date("2026-11-24T00:00:00Z") }))!;
      assert.equal(r.files.length, LANGS.length + 1);
      const html = Object.fromEntries(LANGS.map((l) => [l, readFileSync(join(out, `diagnostico.${l}.html`), "utf8")]));
      assert.match(html["pt-BR"], /Diagnóstico gratuito CAIYUAN/);
      assert.match(html["pt-BR"], /INDÍCIO, não uma prova/);
      assert.match(html.en, /free diagnosis/);
      assert.match(html.en, /INDICATION, not proof/);
      assert.match(html["zh-CN"], /免费诊断/);
      assert.match(html["zh-CN"], /不是证明/);
      assert.match(html.es, /Diagnóstico gratuito CAIYUAN/);
      assert.match(html.es, /INDICIO, no una prueba/);
      for (const l of LANGS) {
        assert.doesNotMatch(html[l], /undefined|NaN|\[object/);
        assert.doesNotMatch(html[l], /<script|https?:\/\//, "relatorio autocontido: sem script nem recurso externo");
        assert.match(html[l], /holdout/i);
      }
      const d = r.diagnosis;
      assert.ok(d.revenueAtRisk.depositsAtRisk30d > 0 && d.revenueAtRisk.players > 0);
      assert.ok(d.bonus.depositariaIgual.pct > 0 && d.bonus.total > 0);
      assert.ok(d.losers && d.losers.count > 0);
      assert.ok(d.royalty && d.royalty.hasCreator && d.royalty.scenarios.length === 3);
      assert.ok(d.liquidity.flags.length > 0, "o exemplo tem um canal com saldo curto");
      assert.ok(d.pilot.expected.mid > 0 && d.pilot.holdoutPct === 10);
      assert.equal(d.meta.source, "arquivos");
      // os pseudonimos do exemplo nao contem nada pessoal
      assert.doesNotMatch(JSON.stringify(d), /@|\+55|telefone/);
    } finally { rmSync(out, { recursive: true, force: true }); }
  });

  test("renderReport sem dados opcionais nao quebra (sem apostas, sem bonus, sem saques)", () => {
    const ds = base();
    ds.deposits.push(dep("A", 0), dep("A", 2), dep("A", 4));
    const html = renderReport(analyze(ds), "pt-BR");
    assert.match(html, /sem dados|O export não trouxe bônus|Sem apostas por jogador/);
    assert.doesNotMatch(html, /undefined|NaN/);
  });

  test("nada sai do servidor: o codigo do diagnostico nao usa rede (http, https, net, fetch)", () => {
    const root = fileURLToPath(new URL("../src/diagnostico", import.meta.url));
    const files = [...readdirSync(root).map((f) => join(root, f)), fileURLToPath(new URL("../src/scripts/diagnostico.js", import.meta.url))];
    for (const f of files.filter((x) => x.endsWith(".js"))) {
      const src = readFileSync(f, "utf8");
      assert.doesNotMatch(src, /node:https?|node:net|node:dgram|\bfetch\(|XMLHttpRequest|WebSocket/, f);
    }
  });
});
