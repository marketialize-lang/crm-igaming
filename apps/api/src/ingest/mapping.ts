import { z } from "zod";

/**
 * Mapeamento de campos: aplicado ANTES da validacao do contrato v1.
 * Permite que a casa mande `user_phone` e o CRM entenda `phone`, sem programar.
 *
 * Seguranca (A1 / A-1): caminhos so com letras, numeros e "_" separados por ".", sem __proto__/prototype/constructor;
 * leitura so de propriedades proprias; objetos intermediarios criados sem prototipo.
 */
const PATH_RE = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+){0,9}$/;
const FORBIDDEN = new Set(["__proto__", "prototype", "constructor"]);

export function isSafePath(path: string): boolean {
  return PATH_RE.test(path) && !path.split(".").some((seg) => FORBIDDEN.has(seg));
}

const pathSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(isSafePath, "caminho invalido: use letras, numeros e _ separados por ponto (sem __proto__, prototype, constructor)");

export const mappingRuleSchema = z
  .object({
    from: pathSchema,
    to: pathSchema,
    transform: z.enum(["cents_to_decimal", "unix_to_iso", "unix_ms_to_iso", "lowercase", "uppercase", "to_string", "status_map"]).optional(),
    map: z.record(z.string().max(200), z.string().max(200)).optional(),
  })
  .strict();
export const mappingRulesSchema = z.array(mappingRuleSchema).max(200);
export type MappingRule = z.infer<typeof mappingRuleSchema>;

function getPath(obj: Record<string, unknown>, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split(".")) {
    if (cur === null || typeof cur !== "object" || !Object.hasOwn(cur as object, k)) return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

function setPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  if (!isSafePath(path)) return;
  const keys = path.split(".");
  let cur = obj;
  for (const k of keys.slice(0, -1)) {
    const next = Object.hasOwn(cur, k) ? cur[k] : undefined;
    if (typeof next !== "object" || next === null || Array.isArray(next)) {
      const fresh = Object.create(null) as Record<string, unknown>;
      Object.defineProperty(cur, k, { value: fresh, enumerable: true, writable: true, configurable: true });
      cur = fresh;
    } else cur = next as Record<string, unknown>;
  }
  Object.defineProperty(cur, keys[keys.length - 1]!, { value, enumerable: true, writable: true, configurable: true });
}

function applyTransform(v: unknown, rule: MappingRule): unknown {
  switch (rule.transform) {
    case "cents_to_decimal": {
      const n = typeof v === "string" ? Number(v) : (v as number);
      if (!Number.isFinite(n)) return v;
      const neg = n < 0;
      const abs = Math.round(Math.abs(n));
      return `${neg ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
    }
    case "unix_to_iso":
      return Number.isFinite(Number(v)) ? new Date(Number(v) * 1000).toISOString() : v;
    case "unix_ms_to_iso":
      return Number.isFinite(Number(v)) ? new Date(Number(v)).toISOString() : v;
    case "lowercase":
      return typeof v === "string" ? v.toLowerCase() : v;
    case "uppercase":
      return typeof v === "string" ? v.toUpperCase() : v;
    case "to_string":
      return v === null || v === undefined ? v : String(v);
    case "status_map":
      return rule.map && Object.hasOwn(rule.map, String(v)) ? rule.map[String(v)] : v;
    default:
      return v;
  }
}

export function applyMapping(input: Record<string, unknown>, rules: MappingRule[]): Record<string, unknown> {
  if (!rules.length) return input;
  const out: Record<string, unknown> = structuredClone(input);
  for (const rule of rules) {
    if (!isSafePath(rule.from) || !isSafePath(rule.to)) continue; // defesa em profundidade (regras antigas no banco)
    const v = getPath(input, rule.from);
    if (v === undefined) continue;
    setPath(out, rule.to, applyTransform(v, rule));
    if (rule.from !== rule.to && !rule.from.includes(".") && !rule.to.startsWith(rule.from + ".")) delete out[rule.from];
  }
  return out;
}
