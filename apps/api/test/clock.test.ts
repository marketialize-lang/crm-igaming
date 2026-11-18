import { test } from "node:test";
import assert from "node:assert/strict";
import { clockInfo, configureClockForTests, initClock, nowMs, toRealDelay } from "../src/common/clock.js";

test("relogio: sem DEMO_MODE a velocidade e sempre 1, mesmo com DEMO_CLOCK_SPEED", async () => {
  delete process.env.DEMO_MODE;
  process.env.DEMO_CLOCK_SPEED = "1440";
  await initClock();
  assert.equal(clockInfo().speed, 1);
  assert.equal(clockInfo().demoMode, false);
  assert.ok(Math.abs(nowMs() - Date.now()) < 50);
  assert.equal(toRealDelay(60_000), 60_000);
});

test("relogio: DEMO_MODE=1 acelera a partir da origem e converte atrasos", async () => {
  process.env.DEMO_MODE = "1";
  process.env.DEMO_CLOCK_SPEED = "1440";
  await initClock();
  assert.equal(clockInfo().speed, 1440);
  const origin = Date.now() - 1000; // 1 s real atras
  configureClockForTests({ originMs: origin });
  const sim = nowMs();
  const expected = origin + (Date.now() - origin) * 1440;
  assert.ok(Math.abs(sim - expected) < 1440 * 20, "agora simulado = origem + decorrido x velocidade");
  assert.ok(sim - Date.now() > 20 * 60_000, "1 s real a 1440x = 24 min simulados a frente");
  assert.equal(toRealDelay(86_400_000), 60_000, "1 dia simulado = 1 min real");
  assert.equal(clockInfo().simulatedDaysPerRealMinute, 1);
  delete process.env.DEMO_MODE;
  delete process.env.DEMO_CLOCK_SPEED;
  await initClock();
});

test("relogio: DEMO_CLOCK_START fixa a origem compartilhada", async () => {
  process.env.DEMO_MODE = "1";
  process.env.DEMO_CLOCK_SPEED = "100";
  process.env.DEMO_CLOCK_START = new Date(Date.now() - 10_000).toISOString();
  await initClock();
  const ahead = nowMs() - Date.now();
  assert.ok(ahead > 900_000 && ahead < 1_100_000, `10 s reais x 100 ~ 1000 s a frente (foi ${ahead} ms)`);
  delete process.env.DEMO_MODE;
  delete process.env.DEMO_CLOCK_SPEED;
  delete process.env.DEMO_CLOCK_START;
  await initClock();
});
