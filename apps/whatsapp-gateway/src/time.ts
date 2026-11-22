/** Hora e data no fuso do jogador (para horario de silencio e limite diario). */
const cache = new Map<string, Intl.DateTimeFormat>();

function fmt(tz: string): Intl.DateTimeFormat {
  let f = cache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    cache.set(tz, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    fmt(tz);
    return true;
  } catch {
    return false;
  }
}

export function localParts(date: Date, tz: string): { date: string; hour: number; minute: number; second: number } {
  const p: Record<string, string> = {};
  for (const x of fmt(tz).formatToParts(date)) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute), second: Number(p.second) };
}

/** true se a hora local estiver dentro do silencio [start, end) — o intervalo pode atravessar a meia-noite (22 -> 8). */
export function inQuietHours(date: Date, tz: string, startHour: number, endHour: number): boolean {
  if (startHour === endHour) return false;
  const { hour } = localParts(date, tz);
  return startHour < endHour ? hour >= startHour && hour < endHour : hour >= startHour || hour < endHour;
}

/** Proximo instante em que a hora local = endHour:00 (fim do silencio). */
export function nextLocalHour(date: Date, tz: string, hour: number): Date {
  const p = localParts(date, tz);
  const secondsIntoDay = p.hour * 3600 + p.minute * 60 + p.second;
  let delta = hour * 3600 - secondsIntoDay;
  if (delta <= 0) delta += 24 * 3600;
  // arredonda ao segundo; horario de verao pode deslocar 1h, aceitavel para adiamento
  return new Date(Math.floor(date.getTime() / 1000) * 1000 + delta * 1000);
}
