/**
 * Datas do motor: "dia" = data local no fuso da casa (YYYY-MM-DD); "periodo" = mes calendario (YYYY-MM).
 * Funcoes puras, sem relogio: quem chama passa o "agora" (asOf).
 */
const fmtCache = new Map<string, Intl.DateTimeFormat>();

function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    fmtCache.set(tz, f);
  }
  return f;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD_RE = /^\d{4}-\d{2}$/;

/** Dia local de um instante ISO (ou o proprio dia, se ja vier "YYYY-MM-DD"). */
export function localDay(isoOrDay: string, tz: string): string {
  if (DAY_RE.test(isoOrDay)) return isoOrDay;
  const t = Date.parse(isoOrDay);
  if (Number.isNaN(t)) throw new RangeError(`data invalida: ${isoOrDay}`);
  const p: Record<string, string> = {};
  for (const x of fmt(tz).formatToParts(new Date(t))) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}`;
}

export function periodOfDay(day: string): string {
  if (!DAY_RE.test(day)) throw new RangeError(`dia invalido: ${day}`);
  return day.slice(0, 7);
}

export function periodOf(isoOrDay: string, tz: string): string {
  return periodOfDay(localDay(isoOrDay, tz));
}

export function assertPeriod(p: string): string {
  if (!PERIOD_RE.test(p)) throw new RangeError(`periodo invalido (YYYY-MM): ${p}`);
  return p;
}

export function nextPeriod(p: string): string {
  const [y, m] = assertPeriod(p).split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

export function comparePeriod(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Ultimo dia do periodo (YYYY-MM-DD). */
export function lastDayOfPeriod(p: string): string {
  const [y, m] = assertPeriod(p).split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${p}-${String(d).padStart(2, "0")}`;
}

export function addDays(day: string, n: number): string {
  if (!DAY_RE.test(day)) throw new RangeError(`dia invalido: ${day}`);
  const t = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Inicio de vigencia: "2026-03" vira "2026-03-01"; "2026-03-15" fica igual. */
export function startDay(desde: string): string {
  return PERIOD_RE.test(desde) ? `${desde}-01` : localDayStrict(desde);
}

function localDayStrict(d: string): string {
  if (!DAY_RE.test(d)) throw new RangeError(`data de vigencia invalida: ${d}`);
  return d;
}

/** Instante em ms; aceita ISO ou dia (meia-noite UTC do dia). */
export function ms(isoOrDay: string): number {
  const t = Date.parse(DAY_RE.test(isoOrDay) ? `${isoOrDay}T00:00:00Z` : isoOrDay);
  if (Number.isNaN(t)) throw new RangeError(`data invalida: ${isoOrDay}`);
  return t;
}

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
