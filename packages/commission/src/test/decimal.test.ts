import { test } from "node:test";
import assert from "node:assert/strict";
import { Dec } from "../decimal.js";

test("decimal exato: 0.1 + 0.2 = 0.3 e divisoes sem perda", () => {
  assert.equal(Dec.of("0.1").add("0.2").toString(), "0.3");
  assert.ok(Dec.of(1).div(3).mul(3).eq(1));
  assert.equal(Dec.of("2200").div("5.5").toString(), "400");
  assert.equal(Dec.of(0.3).toString(), "0.3");
  assert.equal(Dec.of("1e-3").toString(), "0.001");
  assert.equal(Dec.of("-12.3400").toString(), "-12.34");
  assert.equal(Dec.of("123456789012345678.12345678").mul(1000).toString(), "123456789012345678123.45678");
});

test("arredondamento meia para cima, afastando do zero (igual ao Postgres)", () => {
  assert.equal(Dec.of("2.345").toFixed(2), "2.35");
  assert.equal(Dec.of("2.344999").toFixed(2), "2.34");
  assert.equal(Dec.of("-2.345").toFixed(2), "-2.35");
  assert.equal(Dec.of("100.002").toFixed(2), "100.00");
  assert.equal(Dec.of(1).div(3).toFixed(8), "0.33333333");
  assert.equal(Dec.of(2).div(3).toFixed(2), "0.67");
  assert.equal(Dec.of("-0.001").toFixed(2), "0.00");
  assert.equal(Dec.of(5).toFixed(0), "5");
});

test("entradas invalidas sao recusadas", () => {
  assert.throws(() => Dec.of("1,5"));
  assert.throws(() => Dec.of("abc"));
  assert.throws(() => Dec.of(Number.NaN));
  assert.throws(() => Dec.of(1).div(0));
});
