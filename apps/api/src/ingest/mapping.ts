import { z } from "zod";

/**
 * Mapeamento de campos: aplicado ANTES da validacao do contrato v1.
 * Permite que a casa mande `user_phone` e o CRM entenda `phone`, sem programar.
 */
export const mappingRuleSchema = z.object({
  from: z.string().min(1).max(200), // caminho com pontos: "user.phone"
  to: z.string().min(1).max(100),
  transform: z.enum(["cents_to_decimal", "unix_to_iso", "unix_ms_to_iso", "lowercase", "uppercase", "to_string", "status_map"]).optional(),
  map: z.record(z.string()).optional(),
});
export const mappingRulesSchema = z.array(mappingRuleSchema).max(200);
export type MappingRule = z.infer<typeof mappingRuleSchema>;

function getPath(obj: Record<string, unknown>, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

function setPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split(".");
  let cur = obj;
  for (const k of keys.slice(0, -1)) {
    if (typeof cur[k] !== "object" || cur[k] === null) cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]!] = value;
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
      return rule.map && String(v) in rule.map ? rule.map[String(v)] : v;
    default:
      return v;
  }
}

export function applyMapping(input: Record<string, unknown>, rules: MappingRule[]): Record<string, unknown> {
  if (!rules.length) return input;
  const out: Record<string, unknown> = structuredClone(input);
  for (const rule of rules) {
    const v = getPath(input, rule.from);
    if (v === undefined) continue;
    setPath(out, rule.to, applyTransform(v, rule));
    if (rule.from !== rule.to && !rule.from.includes(".") && !rule.to.startsWith(rule.from + ".")) delete out[rule.from];
  }
  return out;
}
