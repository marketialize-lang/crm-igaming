/**
 * Numero decimal EXATO (racional n/d com BigInt). Nunca usa ponto flutuante nas contas.
 *
 *  - Entrada: string decimal ("150.00", "-0.25", "1e-3") ou inteiro; numero JS so e aceito como texto (String(x))
 *    e serve apenas para literais de configuracao (0.3) — nenhuma conta passa por float.
 *  - Divisao e exata (racional). O arredondamento so acontece quando alguem pede (exibicao/fechamento):
 *    `round(2)` = meia para cima, afastando do zero (igual ao round() numeric do Postgres).
 */
export type DecIn = Dec | string | number | bigint;

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
}

const DEC_RE = /^([+-])?(\d+)?(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

export class Dec {
  private constructor(
    readonly n: bigint,
    readonly d: bigint,
  ) {}

  static readonly ZERO = new Dec(0n, 1n);
  static readonly ONE = new Dec(1n, 1n);

  private static make(n: bigint, d: bigint): Dec {
    if (d === 0n) throw new RangeError("divisao por zero");
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    const g = gcd(n, d) || 1n;
    return new Dec(n / g, d / g);
  }

  static of(v: DecIn): Dec {
    if (v instanceof Dec) return v;
    if (typeof v === "bigint") return new Dec(v, 1n);
    if (typeof v === "number") {
      if (!Number.isFinite(v)) throw new RangeError(`numero invalido: ${v}`);
      return Dec.parse(String(v));
    }
    return Dec.parse(v);
  }

  static parse(s: string): Dec {
    const m = DEC_RE.exec(s.trim());
    if (!m || (m[2] === undefined && m[3] === undefined)) throw new RangeError(`decimal invalido: "${s}"`);
    const sign = m[1] === "-" ? -1n : 1n;
    const int = m[2] ?? "0";
    const frac = m[3] ?? "";
    const exp = Number(m[4] ?? 0) - frac.length;
    let n = BigInt(int + frac) * sign;
    let d = 1n;
    if (exp >= 0) n *= 10n ** BigInt(exp);
    else d = 10n ** BigInt(-exp);
    return Dec.make(n, d);
  }

  add(o: DecIn): Dec {
    const b = Dec.of(o);
    return Dec.make(this.n * b.d + b.n * this.d, this.d * b.d);
  }
  sub(o: DecIn): Dec {
    const b = Dec.of(o);
    return Dec.make(this.n * b.d - b.n * this.d, this.d * b.d);
  }
  mul(o: DecIn): Dec {
    const b = Dec.of(o);
    return Dec.make(this.n * b.n, this.d * b.d);
  }
  div(o: DecIn): Dec {
    const b = Dec.of(o);
    if (b.n === 0n) throw new RangeError("divisao por zero");
    return Dec.make(this.n * b.d, this.d * b.n);
  }
  neg(): Dec {
    return new Dec(-this.n, this.d);
  }
  abs(): Dec {
    return this.n < 0n ? this.neg() : this;
  }
  cmp(o: DecIn): -1 | 0 | 1 {
    const b = Dec.of(o);
    const l = this.n * b.d;
    const r = b.n * this.d;
    return l < r ? -1 : l > r ? 1 : 0;
  }
  eq(o: DecIn): boolean {
    return this.cmp(o) === 0;
  }
  lt(o: DecIn): boolean {
    return this.cmp(o) < 0;
  }
  lte(o: DecIn): boolean {
    return this.cmp(o) <= 0;
  }
  gt(o: DecIn): boolean {
    return this.cmp(o) > 0;
  }
  gte(o: DecIn): boolean {
    return this.cmp(o) >= 0;
  }
  isZero(): boolean {
    return this.n === 0n;
  }
  isNeg(): boolean {
    return this.n < 0n;
  }
  isPos(): boolean {
    return this.n > 0n;
  }

  /** Arredonda para `places` casas: meia para cima, afastando do zero (Postgres round(numeric)). */
  round(places = 2): Dec {
    const scale = 10n ** BigInt(places);
    const abs = this.n < 0n ? -this.n : this.n;
    const scaled = abs * scale;
    let q = scaled / this.d;
    const r = scaled % this.d;
    if (r * 2n >= this.d) q += 1n;
    return Dec.make(this.n < 0n ? -q : q, scale);
  }

  /** Texto com exatamente `places` casas (arredondado). */
  toFixed(places = 2): string {
    const r = this.round(places);
    const scale = 10n ** BigInt(places);
    // r.d divide scale (r e multiplo de 1/scale)
    const units = r.n * (scale / r.d);
    const neg = units < 0n;
    const a = neg ? -units : units;
    const int = a / scale;
    const frac = (a % scale).toString().padStart(places, "0");
    return `${neg ? "-" : ""}${int}${places ? "." + frac : ""}`;
  }

  /** true se tem representacao decimal finita (denominador so com fatores 2 e 5). */
  isTerminating(): boolean {
    let d = this.d;
    while (d % 2n === 0n) d /= 2n;
    while (d % 5n === 0n) d /= 5n;
    return d === 1n;
  }

  /** Representacao decimal exata quando finita; senao, 12 casas arredondadas. Sem zeros a direita. */
  toString(): string {
    if (!this.isTerminating()) return trimZeros(this.toFixed(12));
    let d = this.d;
    let twos = 0;
    let fives = 0;
    while (d % 2n === 0n) {
      d /= 2n;
      twos++;
    }
    while (d % 5n === 0n) {
      d /= 5n;
      fives++;
    }
    return trimZeros(this.toFixed(Math.max(twos, fives)));
  }

  toJSON(): string {
    return this.toString();
  }

  static sum(xs: Iterable<DecIn>): Dec {
    let acc = Dec.ZERO;
    for (const x of xs) acc = acc.add(x);
    return acc;
  }
  static max(a: DecIn, b: DecIn): Dec {
    const x = Dec.of(a);
    const y = Dec.of(b);
    return x.gte(y) ? x : y;
  }
  static min(a: DecIn, b: DecIn): Dec {
    const x = Dec.of(a);
    const y = Dec.of(b);
    return x.lte(y) ? x : y;
  }
}

function trimZeros(s: string): string {
  if (!s.includes(".")) return s;
  const t = s.replace(/0+$/, "").replace(/\.$/, "");
  return t === "-0" ? "0" : t;
}

/** Atalho. */
export const dec = (v: DecIn): Dec => Dec.of(v);
