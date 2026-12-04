import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { mappedSpreadsheetEvents, parseSpreadsheet, suggestSpreadsheetMapping, validateXlsxArchive, type SpreadsheetReport } from "../src/integrations/spreadsheet.js";
import { validateEvent } from "../src/ingest/ingest.service.js";
import { hashExternalKey } from "../src/integrations/external-event-keys.service.js";

test("planilha CSV chinesa e portuguesa sugere colunas sem ler valores com IA", async () => {
  const csv = "会员编号,交易编号,金额,币种,交易时间,状态,支付方式,手续费\nplayer-test,deposit-test,25.50,USD,2026-12-01T12:00:00Z,成功,card,1.20\n";
  const parsed = await parseSpreadsheet("deposits.csv", Buffer.from(csv));
  assert.deepEqual(suggestSpreadsheetMapping(parsed.headers, "deposits"), [
    { from: "会员编号", to: "player_id" }, { from: "交易编号", to: "transaction_id" }, { from: "金额", to: "amount" },
    { from: "币种", to: "currency" }, { from: "交易时间", to: "occurred_at" }, { from: "状态", to: "status" },
    { from: "支付方式", to: "method" }, { from: "手续费", to: "fee" },
  ]);
  const event = mappedSpreadsheetEvents("deposits", parsed.rows, suggestSpreadsheetMapping(parsed.headers, "deposits"))[0]!;
  assert.equal(event.type, "deposito");
  assert.equal(event.transaction_id, "deposit-test");
  assert.equal(event.method, "card");
  assert.equal(event.fee, "1.20");
  assert.equal(validateEvent(event).ok, true);
});

test("CSV aceita campos entre aspas, quebra de linha e aliases em quatro idiomas", async () => {
  const csv = 'player_id,name,phone,email,currency,occurred_at\n"player-1","Teste, Operador","+5511999990000","p@example.invalid",BRL,2026-12-01T12:00:00-03:00\n';
  const parsed = await parseSpreadsheet("players.csv", Buffer.from(csv));
  assert.equal(parsed.rows[0]?.name, "Teste, Operador");
  for (const [report, headers] of Object.entries({
    players: ["用户编号", "姓名", "手机号", "邮箱", "币种", "创建时间"],
    deposits: ["id de jugador", "id de transacción", "monto", "moneda", "fecha", "estado"],
    withdrawals: ["id do jogador", "id transacao", "valor", "moeda", "data", "situacao"],
  })) assert.ok(suggestSpreadsheetMapping(headers, report as SpreadsheetReport).length >= 4);
});

test("CSV com ponto e vírgula preserva decimal com vírgula", async () => {
  const csv = "player_id;transaction_id;amount;currency;occurred_at;status\nu-1;tx-1;25,50;BRL;2026-12-01T12:00:00Z;success\n";
  const parsed = await parseSpreadsheet("deposits.csv", Buffer.from(csv));
  const event = mappedSpreadsheetEvents("deposits", parsed.rows, suggestSpreadsheetMapping(parsed.headers, "deposits"))[0]!;
  assert.equal(event.amount, "25.50");
  assert.equal(validateEvent(event).ok, true);
});

test("Excel XLSX é limitado e tem leitura da primeira aba", async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("depósitos");
  sheet.addRow(["player_id", "transaction_id", "amount", "currency", "occurred_at", "status"]);
  sheet.addRow(["player-xlsx", "tx-xlsx", 42.75, "USD", new Date("2026-12-01T12:00:00Z"), "success"]);
  const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
  validateXlsxArchive(bytes);
  const parsed = await parseSpreadsheet("deposits.xlsx", bytes);
  const event = mappedSpreadsheetEvents("deposits", parsed.rows, suggestSpreadsheetMapping(parsed.headers, "deposits"))[0]!;
  assert.equal(event.amount, "42.75");
  assert.equal(validateEvent(event).ok, true);
  assert.throws(() => validateXlsxArchive(Buffer.from("not a zip")), /xlsx_invalid_archive/);
});

test("id de evento da mesma transação importada permanece estável para deduplicação v1", () => {
  const map = [
    { from: "player", to: "player_id" }, { from: "tx", to: "transaction_id" }, { from: "value", to: "amount" },
    { from: "ccy", to: "currency" }, { from: "date", to: "occurred_at" },
  ];
  const one = mappedSpreadsheetEvents("deposits", [{ player: "u1", tx: "external-tx", value: "12", ccy: "USD", date: "2026-12-01T12:00:00Z" }], map)[0]!;
  const two = mappedSpreadsheetEvents("deposits", [{ player: "u1", tx: "external-tx", value: "12", ccy: "USD", date: "2026-12-01T12:00:00Z" }], map)[0]!;
  assert.equal(one.event_id, two.event_id);
});

test("hash externo é determinístico, escopado à casa e não guarda o id em claro", () => {
  const id = "transaction-123-sensitive";
  const hash = hashExternalKey("brand-1", "transaction", id);
  assert.equal(hashExternalKey("brand-1", "transaction", id), hash);
  assert.notEqual(hashExternalKey("brand-2", "transaction", id), hash);
  assert.equal(hash.includes(id), false);
});
