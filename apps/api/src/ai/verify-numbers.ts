/**
 * T28 · Relatório do dono com números verificáveis.
 * Confere se cada número escrito pela IA existe nas evidências que as ferramentas entregaram (com tolerância de arredondamento).
 * Número que não bate vira "não verificado" e a tela avisa: a IA não pode inventar valor.
 */
const MULT: Record<string, number> = { k: 1e3, mil: 1e3, mi: 1e6, m: 1e6, million: 1e6, millones: 1e6, milhoes: 1e6, "milhões": 1e6, "万": 1e4, "亿": 1e8, "千": 1e3 };
const NUM = /(?<![\p{L}\d])[-+]?\d(?:[\d.,  ]*\d)?(?:\s?(?:k|mil|mi|m|million|millones|milh(?:õ|o)es|万|亿|千)(?![\p{L}]))?/giu;

/** "1.234,56" / "1,234.56" / "12,5" / "3 400" → número; devolve null quando não dá para ler sem ambiguidade. */
export function parseLocaleNumber(raw: string): number | null {
  let s = raw.trim().replace(/[  ]/g, "");
  let mult = 1;
  const suffix = /(k|mil|mi|m|million|millones|milh(?:õ|o)es|万|亿|千)$/iu.exec(s);
  if (suffix) { mult = MULT[suffix[1]!.toLowerCase()] ?? 1; s = s.slice(0, -suffix[1]!.length); }
  const sign = s.startsWith("-") ? -1 : 1;
  s = s.replace(/^[-+]/, "");
  const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? "." : ",";
    s = s.split(dec === "." ? "," : ".").join("").replace(dec, ".");
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? "." : ",";
    const parts = s.split(sep);
    const thousands = parts.length > 2 || (parts.length === 2 && parts[1]!.length === 3 && mult === 1 && sep === ",");
    s = thousands ? parts.join("") : parts.join("."); // "1.234" ambíguo (pt milhar × en decimal): candidates() testa as duas leituras
  }
  const n = Number(s);
  return Number.isFinite(n) ? sign * n * mult : null;
}

const SUFFIX = /(k|mil|mi|m|million|millones|milh(?:õ|o)es|万|亿|千)$/iu;
/** Leituras possíveis do número com a tolerância que a própria escrita indica ("1,2万" vale ±500; "12.345,67" vale ±0,01). */
const candidates = (raw: string): { v: number; tol: number }[] => {
  const out: { v: number; tol: number }[] = [];
  const t = raw.replace(/[\u00a0 ]/g, "");
  const suffix = SUFFIX.exec(t);
  const tolFor = (v: number) => {
    if (!suffix) return 0.01;
    const mantissa = t.slice(0, -suffix[1]!.length);
    const decimals = /[.,](\d+)$/.exec(mantissa)?.[1]?.length ?? 0;
    return 0.5 * 10 ** -decimals * (MULT[suffix[1]!.toLowerCase()] ?? 1) + Math.abs(v) * 1e-9;
  };
  const a = parseLocaleNumber(raw);
  if (a !== null) out.push({ v: a, tol: tolFor(a) });
  if (/^\d{1,3}[.,]\d{3}$/.test(t)) for (const v of [Number(t.replace(/[.,]/, "")), Number(t.replace(",", "."))]) out.push({ v, tol: 0.01 });
  return out;
};

const close = (a: { v: number; tol: number }, b: number) => {
  const x = Math.abs(a.v), y = Math.abs(b);
  if (Math.abs(x - y) <= a.tol) return true;
  for (const d of [0, 1, 2]) if (Number(y.toFixed(d)) === x) return true;
  return false;
};

/** Números do texto que não aparecem nas evidências. Inteiros de 0 a 10 (listas, "2 passos") são ignorados. */
export function unverifiedNumbers(text: string, evidence: unknown): string[] {
  const allowed: number[] = [];
  const walk = (v: unknown) => {
    if (v === null || v === undefined || typeof v === "boolean") return;
    if (typeof v === "number") { allowed.push(v); return; }
    if (typeof v === "string") { for (const m of v.matchAll(NUM)) allowed.push(...candidates(m[0]).map((c) => c.v)); return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === "object") Object.values(v as Record<string, unknown>).forEach(walk);
  };
  walk(evidence);
  const out: string[] = [];
  for (const m of text.matchAll(NUM)) {
    const vals = candidates(m[0]);
    if (!vals.length) continue;
    if (vals.every((n) => Number.isInteger(n.v) && Math.abs(n.v) <= 10)) continue;
    if (!vals.some((n) => allowed.some((a) => close(n, a)))) out.push(m[0].trim());
  }
  return [...new Set(out)];
}
