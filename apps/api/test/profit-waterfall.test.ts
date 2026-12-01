import assert from "node:assert/strict";
import test from "node:test";
import { netProfitWaterfall } from "../src/profit/profit-math.js";

test("cascata do GGR ao lucro: cada degrau tem valor e saldo conferíveis", () => {
  const result = netProfitWaterfall({
    ggr: "1000", bonus: "100", tax: "50", paymentFees: "25", royalty: "75",
    affiliateCommissions: "40", chargebacks: "20", messaging: "10", ai: "5", payroll: "200",
  });
  assert.deepEqual(result.stages.map(({ key, amount, balance }) => [key, amount, balance]), [
    ["ggr", "1000.00", "1000.00"], ["bonus", "-100.00", "900.00"], ["ngr", "900.00", "900.00"],
    ["tax", "-50.00", "850.00"], ["payment", "-25.00", "825.00"], ["royalty", "-75.00", "750.00"],
    ["commissions", "-40.00", "710.00"], ["chargebacks", "-20.00", "690.00"], ["messaging", "-10.00", "680.00"],
    ["ai", "-5.00", "675.00"], ["payroll", "-200.00", "475.00"], ["net", "475.00", "475.00"],
  ]);
});
