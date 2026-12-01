import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { reportPeriod } from "../src/profit/profit-reports.service.js";

describe("períodos dos relatórios de lucro", () => {
  test("diário usa o dia local anterior", () => {
    assert.deepEqual(reportPeriod("daily", "2026-12-02"), { from: "2026-12-01", to: "2026-12-01" });
  });

  test("semanal fecha na segunda-feira e cobre a semana anterior inteira", () => {
    assert.deepEqual(reportPeriod("weekly", "2026-12-07"), { from: "2026-11-30", to: "2026-12-06" });
    assert.equal(reportPeriod("weekly", "2026-12-08"), null);
  });

  test("mensal fecha no primeiro dia e respeita fevereiro bissexto", () => {
    assert.deepEqual(reportPeriod("monthly", "2024-03-01"), { from: "2024-02-01", to: "2024-02-29" });
    assert.equal(reportPeriod("monthly", "2026-03-02"), null);
  });
});
