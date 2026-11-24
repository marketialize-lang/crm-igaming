/**
 * Demo do Radar de saque: saques por canal (PIX, e-wallet, USDT) com padrao semanal (picos noturnos e no fim de semana)
 * e eventos `saldo_canal`. O canal "e-wallet" e dimensionado para ZERAR no sabado a noite (hora local da casa): a recarga de
 * segunda cobre ~85% da semana; quando o saldo acaba, os pagamentos passam a demorar horas (o que alimenta os KPIs de atraso).
 * Funcao pura e reprodutivel (mesma semente = mesmos eventos). Cadastre os canais com os mesmos metodos (botao "criar canais padrao").
 */
import { Rng } from "./rng.js";
import { getCountry, usdToLocal } from "./countries.js";
import { toZonedIso, MINUTE, HOUR, DAY } from "./time.js";
import type { SimEvent } from "./generator.js";

export const RADAR_CHANNELS = [
  { key: "pix", name: "PIX", methods: ["pix"], perHour: 5, usd: [15, 160], delayMin: [1, 10], recharge: 1.5 },
  { key: "ewallet", name: "E-wallet", methods: ["gcash", "maya", "ewallet"], perHour: 3, usd: [10, 120], delayMin: [20, 150], recharge: 0.85 },
  { key: "usdt", name: "USDT", methods: ["usdt", "usdt-trc20"], perHour: 1.2, usd: [60, 900], delayMin: [10, 45], recharge: 1.6 },
] as const;

export interface RadarOptions { seed: number; start: Date; end: Date; country: string; currency?: string; timezone?: string; idPrefix?: string; players?: number }

const parts = (d: Date, tz: string) => {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const dow = ({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 } as Record<string, number>)[f.find((p) => p.type === "weekday")!.value]!;
  return { dow, hour: Number(f.find((p) => p.type === "hour")!.value) % 24 };
};
/** Intensidade relativa por hora local e dia da semana (1 = media). */
export function weeklyShape(dow: number, hour: number, channel: string): number {
  const day = hour >= 11 && hour <= 13 ? 1.4 : hour >= 19 && hour <= 23 ? 1.9 : hour >= 1 && hour <= 6 ? 0.2 : 0.9;
  const week = dow === 5 ? 1.3 : dow === 6 ? 1.6 : dow === 0 ? 1.2 : 0.85;
  const satNight = channel === "ewallet" && dow === 6 && hour >= 19 ? 1.8 : 1; // pico que esgota o saldo da e-wallet
  return day * week * satNight;
}

export function generateRadar(o: RadarOptions): SimEvent[] {
  const rng = new Rng(o.seed ^ 0x5a17);
  const country = getCountry(o.country);
  const currency = (o.currency ?? country.currency).toUpperCase();
  const tz = o.timezone ?? country.timezone;
  const prefix = o.idPrefix ?? `s${o.seed}`;
  const start = Math.floor(o.start.getTime() / HOUR) * HOUR, end = o.end.getTime();
  const nPlayers = o.players ?? 150;
  const events: SimEvent[] = [];
  let seq = 0;
  const push = (t: number, playerId: string, type: string, fields: Record<string, unknown>) => {
    if (t > end) return;
    events.push({ _t: Math.round(t), event_id: `${prefix}-rd-${type}-${(++seq).toString(36)}`, type, occurred_at: toZonedIso(new Date(Math.round(t)), tz), player_id: playerId, ...fields });
  };
  const players = Array.from({ length: nPlayers }, (_, i) => `${prefix}-rdp-${i + 1}`);
  for (const p of players) push(start - DAY, p, "cadastro", { country: country.iso2, currency });

  for (const ch of RADAR_CHANNELS) {
    // 1o passo: saques da semana (pedido + atraso base); o saldo e a recarga semanal saem do total
    const wds: { t: number; amount: number; delay: number; player: string; method: string }[] = [];
    for (let t = start; t < end; t += HOUR) {
      const { dow, hour } = parts(new Date(t), tz);
      const lam = ch.perHour * weeklyShape(dow, hour, ch.key);
      const n = Math.floor(lam) + (rng.chance(lam - Math.floor(lam)) ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const usd = rng.logNormal(Math.sqrt(ch.usd[0] * ch.usd[1]), 0.6);
        wds.push({ t: t + rng.float(0, 60) * MINUTE, amount: Math.round(Number(usdToLocal(Math.min(Math.max(usd, ch.usd[0]), ch.usd[1] * 4), country, currency)) * 100) / 100, delay: rng.float(ch.delayMin[0], ch.delayMin[1]) * MINUTE, player: rng.pick(players), method: rng.pick(ch.methods) });
      }
    }
    wds.sort((a, b) => a.t - b.t);
    // 2o passo: saldo semanal. Na segunda 09:00 local o saldo volta a uma fracao do gasto tipico da semana; saldo zerado atrasa pagamentos
    const weekSpend = wds.reduce((s, w) => s + w.amount, 0) / Math.max((end - start) / (7 * DAY), 1);
    let balance = weekSpend * ch.recharge;
    let nextRecharge = start;
    let wi = 0;
    for (let t = start; t <= end; t += HOUR) {
      const { dow, hour } = parts(new Date(t), tz);
      if (dow === 1 && hour === 9 && t >= nextRecharge) { balance = weekSpend * ch.recharge; nextRecharge = t + 6 * DAY; }
      while (wi < wds.length && wds[wi]!.t < t + HOUR) {
        const w = wds[wi++]!;
        const id = `${prefix}-rd-${ch.key}-${wi}`;
        push(w.t, w.player, "saque_solicitado", { transaction_id: id, amount: w.amount.toFixed(2), currency, method: w.method });
        let delay = w.delay;
        if (balance < w.amount) delay = rng.float(5, 20) * HOUR; // sem saldo no canal: o pagamento espera a recarga
        else balance -= w.amount;
        push(w.t + delay, w.player, "saque_pago", { transaction_id: id, amount: w.amount.toFixed(2), currency });
      }
      if (hour % 6 === 0) push(t, `${prefix}-rdp-1`, "saldo_canal", { channel: ch.methods[0], balance: Math.max(balance, 0).toFixed(2), currency });
    }
  }
  return events.sort((a, b) => a._t - b._t);
}
