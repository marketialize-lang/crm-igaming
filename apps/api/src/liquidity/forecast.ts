/**
 * Radar de liquidez de saque — matematica pura (sem banco, sem relogio global): tabela de saida por hora x dia da semana
 * (media movel + p90), projecao de saldo, hora de zerar/cruzar o piso, recarga sugerida, estresse e estimativa de saldo.
 * O radar so AVISA e SUGERE: nada aqui segura, atrasa ou reordena saque.
 */
export const HOUR_MS = 3_600_000;
export const WEEK_HOURS = 168;
/** Horas projetadas (7 dias). */
export const HORIZON_HOURS = 168;

export interface SlotStat { mean: number; p90: number; n: number }
/** 168 posicoes: indice = dia da semana (0 = domingo) * 24 + hora local. */
export type SlotTable = SlotStat[];

export function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

const fmts = new Map<string, Intl.DateTimeFormat>();
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
/** Posicao (dia da semana * 24 + hora) de um instante no fuso da casa. */
export function slotOf(d: Date, tz: string): number {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz || "UTC", weekday: "short", hour: "2-digit", hourCycle: "h23" });
    fmts.set(tz, f);
  }
  let dow = 0, hour = 0;
  for (const p of f.formatToParts(d)) {
    if (p.type === "weekday") dow = DOW[p.value] ?? 0;
    else if (p.type === "hour") hour = Number(p.value) % 24;
  }
  return dow * 24 + hour;
}

export const floorHour = (d: Date) => new Date(Math.floor(d.getTime() / HOUR_MS) * HOUR_MS);

/**
 * Tabela de pedidos de saque por hora x dia da semana: cada posicao tem `weeks` amostras (as ultimas `weeks` semanas completas,
 * horas sem saque contam 0). `hourly` = soma pedida por hora cheia (UTC). A hora corrente (incompleta) fica de fora.
 */
export function buildSlotTable(hourly: { at: Date; amount: number }[], now: Date, tz: string, weeks: number): SlotTable {
  const byHour = new Map<number, number>();
  for (const h of hourly) {
    const k = floorHour(h.at).getTime();
    byHour.set(k, (byHour.get(k) ?? 0) + h.amount);
  }
  const samples: number[][] = Array.from({ length: WEEK_HOURS }, () => []);
  const end = floorHour(now).getTime();
  for (let k = 1; k <= weeks * WEEK_HOURS; k++) {
    const t = end - k * HOUR_MS;
    samples[slotOf(new Date(t), tz)]!.push(byHour.get(t) ?? 0);
  }
  return samples.map((s) => {
    const sorted = [...s].sort((a, b) => a - b);
    return { mean: s.length ? s.reduce((x, y) => x + y, 0) / s.length : 0, p90: quantile(sorted, 0.9), n: s.length };
  });
}

export function historyDays(firstSeen: Date | null, now: Date): number {
  return firstSeen ? Math.max(0, (now.getTime() - firstSeen.getTime()) / 86_400_000) : 0;
}

export interface OutflowInput {
  now: Date;
  tz: string;
  table: SlotTable;
  /** Saques pendentes (ja pedidos, ainda nao pagos): saida certa nas proximas `drainHours` horas. */
  pending: number;
  /** Horas tipicas ate pagar (mediana, minimo 1): pedidos novos saem do canal com esse atraso. */
  drainHours: number;
  /** Ganhos grandes recentes: total esperado (`expected`) e total no pior caso (`high`), diluidos em `spreadHours`. */
  bigwin?: { expected: number; high: number; spreadHours?: number };
  /** Estresse: +X% sobre os pedidos novos e os ganhos grandes (promocao/jackpot). */
  promoPct?: number;
  /** Estresse: saida de canais fora do ar redistribuida para este (ja com o mesmo +X%). */
  extra?: { out: number[]; high: number[] };
  hours?: number;
}
export interface Outflow { start: Date; out: number[]; high: number[] }

/** Saida esperada (media) e saida no pior caso (p90) por hora, a partir da hora corrente (a 1a e proporcional ao que falta dela). */
export function outflowSeries(i: OutflowInput): Outflow {
  const hours = i.hours ?? HORIZON_HOURS;
  const D = Math.min(Math.max(Math.round(i.drainHours), 1), 24);
  const start = floorHour(i.now);
  const remain = 1 - (i.now.getTime() - start.getTime()) / HOUR_MS; // fracao da hora corrente que ainda falta
  const k = 1 + Math.max(0, i.promoPct ?? 0) / 100;
  const spread = Math.max(1, i.bigwin?.spreadHours ?? 24);
  const out: number[] = [], high: number[] = [];
  for (let h = 0; h < hours; h++) {
    let o = 0, hi = 0;
    if (h < D) { o += i.pending / D; hi += i.pending / D; }
    const j = h - D; // pedido feito na hora j (a partir de agora) sai na hora j + D
    if (j >= 0) {
      const st = i.table[slotOf(new Date(start.getTime() + j * HOUR_MS), i.tz)] ?? { mean: 0, p90: 0, n: 0 };
      const f = j === 0 ? remain : 1;
      o += st.mean * f * k;
      hi += Math.max(st.p90, st.mean) * f * k;
    }
    if (i.bigwin && h < spread) { o += (i.bigwin.expected / spread) * k; hi += (i.bigwin.high / spread) * k; }
    if (i.extra) { o += i.extra.out[h] ?? 0; hi += i.extra.high[h] ?? 0; }
    out.push(o);
    high.push(Math.max(hi, o));
  }
  return { start, out, high };
}

/** Parte de cada canal de destino na saida redistribuida de um canal fora do ar (proporcional a saida semanal esperada; igual se nao houver historico). */
export function redistribute(offline: { out: number[]; high: number[] }, weights: number[]): { out: number[]; high: number[] }[] {
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => {
    const share = total > 0 ? w / total : 1 / Math.max(weights.length, 1);
    return { out: offline.out.map((x) => x * share), high: offline.high.map((x) => x * share) };
  });
}

export const weeklyExpected = (t: SlotTable) => t.reduce((a, s) => a + s.mean, 0);

export interface BalancePoint { t: string; exp: number; p90: number }
export interface Projection {
  points: BalancePoint[];
  /** Quando o saldo esperado / no pior caso (p90) chega a 0 e ao piso (null = nao no horizonte). */
  zeroAtExp: Date | null; zeroAtP90: Date | null; floorAtExp: Date | null; floorAtP90: Date | null;
}

/** Primeiro instante em que o saldo (inicial `start`, menos a saida acumulada) fica <= limite; interpola dentro da hora. */
export function crossTime(startBalance: number, out: number[], threshold: number, from: Date): Date | null {
  if (startBalance <= threshold) return new Date(from.getTime());
  const h0 = floorHour(from).getTime();
  let bal = startBalance;
  for (let h = 0; h < out.length; h++) {
    const next = bal - out[h]!;
    if (next <= threshold) {
      const frac = out[h]! > 0 ? (bal - threshold) / out[h]! : 0;
      const hourStart = h === 0 ? from.getTime() : h0 + h * HOUR_MS;
      const hourLen = h === 0 ? h0 + HOUR_MS - from.getTime() : HOUR_MS;
      return new Date(hourStart + Math.min(Math.max(frac, 0), 1) * hourLen);
    }
    bal = next;
  }
  return null;
}

export function projectBalance(balance: number, floor: number, o: Outflow, now: Date): Projection {
  const points: BalancePoint[] = [];
  let e = balance, p = balance;
  for (let h = 0; h < o.out.length; h++) {
    e -= o.out[h]!; p -= o.high[h]!;
    points.push({ t: new Date(o.start.getTime() + (h + 1) * HOUR_MS).toISOString(), exp: round2(e), p90: round2(p) });
  }
  return {
    points,
    zeroAtExp: crossTime(balance, o.out, 0, now), zeroAtP90: crossTime(balance, o.high, 0, now),
    floorAtExp: crossTime(balance, o.out, floor, now), floorAtP90: crossTime(balance, o.high, floor, now),
  };
}

export const round2 = (x: number) => Math.round(x * 100) / 100;

/** Arredonda para cima mantendo 2 algarismos significativos (valor "redondo" para o dono pedir/transferir). */
export function roundUpNice(x: number): number {
  if (!(x > 0)) return 0;
  const mag = Math.pow(10, Math.max(0, Math.floor(Math.log10(x)) - 1));
  return Math.ceil(x / mag) * mag;
}

/** Recarga que mantem o canal acima do piso ate a proxima janela, mesmo no pior caso (p90): piso + saida p90 acumulada - saldo. */
export function suggestedTopup(balance: number, floor: number, o: Outflow, windowHours: number): number {
  const w = Math.min(Math.max(Math.round(windowHours), 1), o.high.length);
  const need = floor + o.high.slice(0, w).reduce((a, b) => a + b, 0) - balance;
  return need > 0 ? roundUpNice(need) : 0;
}

/**
 * Alerta so quando o saldo PROJETADO (esperado) cruza o piso dentro de `alertHours`. Sem saldo conhecido ou sem historico: nunca alerta.
 * Se ja esta abaixo do piso, cruza "agora".
 */
export function shouldAlert(a: { balance: number | null; floor: number; out: number[]; alertHours: number; now: Date; sufficient: boolean }): { crossAt: Date; hours: number } | null {
  if (a.balance === null || !a.sufficient) return null;
  const at = crossTime(a.balance, a.out, a.floor, a.now);
  if (!at) return null;
  const hours = (at.getTime() - a.now.getTime()) / HOUR_MS;
  return hours <= a.alertHours ? { crossAt: at, hours: Math.max(0, round2(hours)) } : null;
}

/** Saldo estimado = ultimo saldo informado + recargas registradas depois - saques pagos pelo canal depois. */
export function estimateBalance(anchor: number, anchorAt: Date, topups: { amount: number; at: Date }[], paid: { amount: number; at: Date }[]): number {
  const after = (d: Date) => d.getTime() > anchorAt.getTime();
  return round2(anchor + topups.filter((t) => after(t.at)).reduce((s, t) => s + t.amount, 0) - paid.filter((p) => after(p.at)).reduce((s, p) => s + p.amount, 0));
}
