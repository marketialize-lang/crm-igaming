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

  await assert.rejects(diagnose.readDiagnosticFiles(files), /usa uma moeda diferente dos depósitos \(BRL\)/);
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
