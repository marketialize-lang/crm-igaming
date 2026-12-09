/**
 * Licenca offline: texto "CRM1.<payload base64url>.<assinatura Ed25519 base64url>".
 * O vendedor assina com a chave PRIVADA (scripts/license-sign.ts, fora do bundle); a instalacao verifica com a chave PUBLICA
 * embutida (public-key.ts). Nenhum servidor do vendedor e consultado.
 */
import { createPublicKey, verify as edVerify, sign as edSign, type KeyObject } from "node:crypto";
import { z } from "zod";

export const LICENSE_PREFIX = "CRM1";

export const PLANS = ["trial", "single", "multi5", "unlimited"] as const;
export type Plan = (typeof PLANS)[number];

/** Modulos adicionais da licenca. Fases 1-2 (CRM, Kanban, WhatsApp, reguas, campanhas) sao nucleo. */
export const PREMIUM_MODULES = [
  "influencers_advanced", // comissao avancada, extrato, portal do influenciador
  "money_layer", // previsao, fila do dia, saude do bonus, monitor de pagamentos
  "team_commission", // 提成 por atendente
  "ai_assist", // traducao e resumo com IA
  "quality", // 质检
  "cross_brand", // identidade entre casas e visao consolidada avancada
] as const;
export type PremiumModule = (typeof PREMIUM_MODULES)[number];

/** Padrao de casas por plano (a licenca pode trazer outro numero). */
export const PLAN_MAX_BRANDS: Record<Plan, number | null> = { trial: 3, single: 1, multi5: 5, unlimited: null };

/** Condicoes de licenca; avaliações hospedadas usam prazo e limites definidos individualmente pelo proprietário. */
export function defaultLicenseTerms(plan: Plan, issuedAt = new Date()): Pick<LicensePayload, "maxBrands" | "modules" | "expiresAt"> {
  return {
    maxBrands: PLAN_MAX_BRANDS[plan],
    modules: [...PREMIUM_MODULES],
    expiresAt: plan === "trial" ? new Date(issuedAt.getTime() + 2 * 86_400_000).toISOString() : null,
  };
}

export const licensePayloadSchema = z
  .object({
    v: z.literal(1),
    licenseId: z.string().min(1).max(64),
    customer: z.object({ name: z.string().min(1).max(200), email: z.string().max(254).optional() }),
    plan: z.enum(PLANS),
    /** null = ilimitado */
    maxBrands: z.number().int().min(1).max(10_000).nullable(),
    modules: z.array(z.enum(PREMIUM_MODULES)).max(PREMIUM_MODULES.length),
    issuedAt: z.string().datetime({ offset: true }),
    /** null = vitalicia */
    expiresAt: z.string().datetime({ offset: true }).nullable(),
    /** ID da instalacao (GET /license/installation). "*" so em licencas de demonstracao interna — recusado em producao. */
    installationId: z.string().min(1).max(64),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.plan === "trial" && !p.expiresAt) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "licenca de teste precisa de data de expiracao", path: ["expiresAt"] });
  });
export type LicensePayload = z.infer<typeof licensePayloadSchema>;

export type LicenseCheck =
  | { ok: true; payload: LicensePayload }
  | { ok: false; reason: "malformed" | "bad_signature" | "invalid_payload" | "wrong_installation" };

const b64u = (b: Buffer) => b.toString("base64url");

export function loadPublicKey(pem: string): KeyObject {
  const k = createPublicKey(pem);
  if (k.asymmetricKeyType !== "ed25519") throw new Error("a chave publica da licenca deve ser Ed25519");
  return k;
}

/** Assina (uso exclusivo do vendedor — script fora do bundle e testes). */
export function signLicense(payload: LicensePayload, privateKey: KeyObject | string): string {
  const body = b64u(Buffer.from(JSON.stringify(licensePayloadSchema.parse(payload)), "utf8"));
  const sig = edSign(null, Buffer.from(`${LICENSE_PREFIX}.${body}`), privateKey);
  return `${LICENSE_PREFIX}.${body}.${b64u(sig)}`;
}

/** Verifica assinatura, formato e instalacao. A expiracao e avaliada por quem usa (expirada ainda permite somente leitura). */
export function verifyLicense(text: string, publicKey: KeyObject, installationId: string, opts: { allowWildcard?: boolean } = {}): LicenseCheck {
  const t = text.trim().replace(/\s+/g, "");
  const parts = t.split(".");
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) return { ok: false, reason: "malformed" };
  let sig: Buffer;
  try {
    sig = Buffer.from(parts[2]!, "base64url");
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const valid = (() => {
    try {
      return edVerify(null, Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, sig);
    } catch {
      return false;
    }
  })();
  if (!valid) return { ok: false, reason: "bad_signature" };
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const p = licensePayloadSchema.safeParse(json);
  if (!p.success) return { ok: false, reason: "invalid_payload" };
  if (p.data.installationId !== installationId && !(opts.allowWildcard && p.data.installationId === "*")) {
    return { ok: false, reason: "wrong_installation" };
  }
  return { ok: true, payload: p.data };
}
