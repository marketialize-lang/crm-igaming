import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFile, unlink, writeFile } from "node:fs/promises";
import ts from "typescript";

const sourcePath = fileURLToPath(new URL("../src/lib/diagnostico-browser.ts", import.meta.url));
const compiledPath = join(dirname(sourcePath), `.diagnostico-browser-test-${randomUUID()}.mjs`);
const source = await readFile(sourcePath, "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
await writeFile(compiledPath, compiled, { flag: "wx" });
let diagnose;
try { diagnose = await import(pathToFileURL(compiledPath).href); }
finally { await unlink(compiledPath); }

function csvFile(name, contents) {
  return { name, async arrayBuffer() { return new TextEncoder().encode(contents).buffer; } };
}

test("diagnóstico rejeita moedas incompatíveis entre depósitos e saques", async () => {
  const files = [
    csvFile("deposits.csv", "player_id,at,amount,currency,status\np1,2026-01-01T12:00:00Z,10,BRL,confirmed\n"),
    csvFile("withdrawals.csv", "player_id,requested_at,amount,currency,status,paid_at\np1,2025-12-31T12:00:00Z,7,USD,paid,2026-01-01T12:00:00Z\n"),
  ];

  await assert.rejects(diagnose.readDiagnosticFiles(files), (error) => error instanceof diagnose.DiagnosticImportError && error.code === "mixedTableCurrency");
});

test("diagnóstico rejeita datas ISO impossíveis em qualquer campo temporal", async () => {
  const files = [csvFile("deposits.csv", "player_id,at,amount,currency,status\np1,2026-02-30,100,BRL,confirmed\n")];
  await assert.rejects(diagnose.readDiagnosticFiles(files), (error) => error instanceof diagnose.DiagnosticImportError && error.code === "invalidDate" && error.params.line === 2 && error.params.field === "at");
});

test("diagnóstico exige fuso explícito em timestamps", async () => {
  const files = [csvFile("deposits.csv", "player_id,at,amount,currency,status\np1,2026-01-01T00:30:00,100,BRL,confirmed\n")];
  await assert.rejects(diagnose.readDiagnosticFiles(files), (error) => error instanceof diagnose.DiagnosticImportError && error.code === "timezoneRequired" && error.params.field === "at");
});

test("diagnóstico rejeita horas e offsets fora dos limites ISO", async () => {
  for (const value of ["2026-01-01T25:00:00Z", "2026-01-01T12:00:00+15:00", "2026-01-01T12:00:00+14:30"]) {
    const files = [csvFile("deposits.csv", `player_id,at,amount,currency,status\np1,${value},100,BRL,confirmed\n`)];
    await assert.rejects(diagnose.readDiagnosticFiles(files), (error) => error instanceof diagnose.DiagnosticImportError && error.code === "invalidDate");
  }
});

test("timestamp com offset usa o fuso escolhido para definir a data do evento", async () => {
  const files = [csvFile("deposits.csv", "player_id,at,amount,currency,status\np1,2026-01-01T00:30:00+03:00,100,BRL,confirmed\n")];
  const dataset = await diagnose.readDiagnosticFiles(files);
  const result = diagnose.analyzePeriod(dataset, "2025-12-31", "2025-12-31", "UTC", "day");
  assert.equal(result.totals.deposits, 100);
  assert.equal(result.rows[0].depositCount, 1);
});

test("data sem hora mantém a data de calendário no fuso escolhido", async () => {
  const files = [csvFile("deposits.csv", "player_id,at,amount,currency,status\np1,2026-01-01,100,BRL,confirmed\n")];
  const dataset = await diagnose.readDiagnosticFiles(files);
  const result = diagnose.analyzePeriod(dataset, "2026-01-01", "2026-01-01", "America/Sao_Paulo", "day");
  assert.equal(result.totals.ftd, 1);
  assert.equal(result.rows[0].deposits, 100);
});

test("identificadores pseudônimos alfanuméricos longos não são confundidos com telefone", async () => {
  const files = [csvFile("deposits.csv", "player_id,at,amount,currency,status\ns20260101_u00291,2026-01-01,100,BRL,confirmed\n")];
  const dataset = await diagnose.readDiagnosticFiles(files);
  assert.equal(dataset.deposits[0].player_id, "s20260101_u00291");
});

test("os seis CSVs oficiais do diagnóstico são importados sem enviar dados pessoais", async () => {
  const names = ["players.csv", "deposits.csv", "withdrawals.csv", "bonuses.csv", "bets.csv", "costs.csv"];
  const root = new URL("../../../docs/exemplos/diagnostico/", import.meta.url);
  const files = await Promise.all(names.map(async (name) => csvFile(name, await readFile(new URL(name, root), "utf8"))));
  const dataset = await diagnose.readDiagnosticFiles(files);
  assert.deepEqual(dataset.coverage, { players: 400, deposits: 1050, withdrawals: 168, bonuses: 209, bets: 2585, costs: 10 });
});

test("diagnóstico exige a data de cada aposta para calcular períodos", async () => {
  const files = [
    csvFile("deposits.csv", "player_id,at,amount,currency,status\np1,2026-01-01,10,BRL,confirmed\n"),
    csvFile("bets.csv", "game_id,stake,payout\ngame_1,100,50\n"),
  ];
  await assert.rejects(diagnose.readDiagnosticFiles(files), (error) => error instanceof diagnose.DiagnosticImportError && error.code === "betsDateRequired");
});

test("modelo de apostas mantém date e calcula GGR e RTP", async () => {
  const files = [
    csvFile("deposits.csv", "player_id,at,amount,currency,status\np1,2026-01-01,10,BRL,confirmed\n"),
    csvFile("bets.csv", "game_id,stake,payout,player_id,date,provider,bets_count\nGAME_001,100,50,p1,2026-01-01,provider_a,4\n"),
  ];
  const dataset = await diagnose.readDiagnosticFiles(files);
  const result = diagnose.analyzePeriod(dataset, "2026-01-01", "2026-01-31", "UTC", "day");
  assert.equal(dataset.coverage.bets, 1);
  assert.equal(result.metrics.ggr, 50);
  assert.equal(result.metrics.rtp, 50);
});

test("diagnóstico rejeita saques pagos sem horário de pagamento", async () => {
  const files = [
    csvFile("deposits.csv", "player_id,at,amount,currency,status\np1,2026-01-01,10,BRL,confirmed\n"),
    csvFile("withdrawals.csv", "player_id,requested_at,amount,status\np1,2026-01-01,7,paid\n"),
  ];
  await assert.rejects(diagnose.readDiagnosticFiles(files), (error) => error instanceof diagnose.DiagnosticImportError && error.code === "paidAtRequired" && error.params.line === 2);
});

test("saque pago entra no período e no dia em que foi efetivamente pago", () => {
  const dataset = {
    players: [], deposits: [],
    withdrawals: [{ player_id: "p1", requested_at: "2025-12-31T12:00:00Z", paid_at: "2026-01-01T12:00:00Z", amount: "7", status: "paid", method: "bank" }],
    bonuses: [], bets: [], costs: [], currency: "BRL", currencyProvided: true, depositStatusAssumedConfirmed: false,
    coverage: { players: 0, deposits: 0, withdrawals: 1, bonuses: 0, bets: 0, costs: 0 },
  };

  const result = diagnose.analyzePeriod(dataset, "2026-01-01", "2026-01-01", "UTC", "day");
  assert.equal(result.totals.withdrawalsPaid, 7);
  assert.equal(result.rows[0].withdrawalsPaid, 7);
  assert.equal(result.breakdowns.withdrawalMethods[0].requests, 0);
  assert.equal(result.breakdowns.withdrawalMethods[0].paid, 1);
});
