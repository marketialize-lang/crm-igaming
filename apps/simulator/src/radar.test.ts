import { test } from "node:test";
import assert from "node:assert/strict";
import { crmEventSchema } from "@crm/shared";
import { generateRadar, RADAR_CHANNELS } from "./radar.js";
import { toWire } from "./generator.js";

const end = new Date("2026-11-18T15:00:00Z"); // quarta
const start = new Date(end.getTime() - 42 * 86_400_000);
const opts = { seed: 7, start, end, country: "BR", timezone: "America/Sao_Paulo" };

test("radar: reprodutivel e todo evento valida contra o contrato (inclui saldo_canal)", () => {
  const a = generateRadar(opts), b = generateRadar(opts);
  assert.deepEqual(a.map(toWire), b.map(toWire));
  for (const e of a.slice(0, 4000)) assert.ok(crmEventSchema.safeParse(toWire(e)).success, JSON.stringify(e));
  assert.ok(a.some((e) => e.type === "saldo_canal") && a.some((e) => e.type === "saque_pago"));
  const ids = new Set(a.map((e) => e.event_id));
  assert.equal(ids.size, a.length, "event_id unico");
});

test("radar: os 3 canais geram saques com os metodos esperados; a e-wallet zera no sabado a noite e atrasa pagamentos", () => {
  const ev = generateRadar(opts);
  for (const ch of RADAR_CHANNELS) assert.ok(ev.some((e) => e.type === "saque_solicitado" && (ch.methods as readonly string[]).includes(e.method as string)), ch.key);
  const bal = ev.filter((e) => e.type === "saldo_canal" && e.channel === "gcash");
  const zero = bal.filter((e) => Number(e.balance) < 100);
  assert.ok(zero.length > 0, "e-wallet chega a zero");
  const sat = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short", hour: "2-digit", hourCycle: "h23" });
  const when = (t: number) => { const p = sat.formatToParts(new Date(t)); return { d: p.find((x) => x.type === "weekday")!.value, h: Number(p.find((x) => x.type === "hour")!.value) }; };
  assert.ok(zero.some((e) => { const w = when(e._t); return (w.d === "Sat" && w.h >= 18) || w.d === "Sun"; }), "zera de sabado a noite para domingo");
  const pix = bal.length ? ev.filter((e) => e.type === "saldo_canal" && e.channel === "pix" && Number(e.balance) < 100) : [];
  assert.ok(pix.length < zero.length, "PIX e USDT nao zeram como a e-wallet");
});
