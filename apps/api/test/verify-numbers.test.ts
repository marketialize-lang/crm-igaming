/** T28: conferidor de números do relatório do dono (sem banco). */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parseLocaleNumber, unverifiedNumbers } from "../src/ai/verify-numbers.js";

describe("números verificáveis", () => {
  test("lê formatos pt/en/zh", () => {
    assert.equal(parseLocaleNumber("1.234,56"), 1234.56);
    assert.equal(parseLocaleNumber("1,234.56"), 1234.56);
    assert.equal(parseLocaleNumber("12,5"), 12.5);
    assert.equal(parseLocaleNumber("3 400"), 3400);
    assert.equal(parseLocaleNumber("12,3 mil"), 12300);
    assert.equal(parseLocaleNumber("1.5万"), 15000);
  });
  test("aceita arredondamento e formatos locais dos números das evidências", () => {
    const ev = { facts: { deposits: "12345.67", previousDeposits: "10000.00", depositChange: "23.46", transactions: 412 }, current: { from: "2026-11-24", to: "2026-11-30" } };
    assert.deepEqual(unverifiedNumbers("Depósitos de 12.345,67 (alta de 23,5%) em 412 depósitos, de 2026-11-24 a 2026-11-30. Veja os 2 passos.", ev), []);
    assert.deepEqual(unverifiedNumbers("Deposits reached 12,345.67, about 12.3k, up 23.46%.", ev), []);
    assert.deepEqual(unverifiedNumbers("充值 1.2万，比上期 10000 增长。", ev), []);
  });
  test("aponta número inventado", () => {
    const ev = { facts: { deposits: "500.00", transactions: 20 } };
    assert.deepEqual(unverifiedNumbers("Foram 500,00 em 20 depósitos e 340 jogadores novos; a conversão foi 17%.", ev), ["340", "17%"].map((x) => x.replace("%", "")));
  });
});
