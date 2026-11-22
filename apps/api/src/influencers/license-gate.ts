/**
 * Decisao de licenca do diretor (Fase 3): influenciadores BASICO em todas as licencas — cadastro, links/cupons, vinculo,
 * ranking, Kanban por influenciador, acordos fixo e CPA, extrato com status. O modulo `influencers_advanced` libera:
 * RevShare (prejuizo acumulado e faixas), hibrido, minimo garantido, hierarquia de 2 niveis (pai/override), selo de
 * qualidade e casos de fraude. Sem o modulo: 403 `module_not_licensed` com `details.module` e `details.features`.
 */
import type { LicenseService } from "../license/license.service.js";

export const INFLUENCERS_ADVANCED = "influencers_advanced" as const;

export type AdvancedFeature = "revshare" | "hibrido" | "minimo_garantido" | "hierarquia" | "selo_qualidade" | "casos_fraude";

export const FEATURE_LABEL: Record<AdvancedFeature, string> = {
  revshare: "RevShare (prejuizo acumulado e faixas)",
  hibrido: "acordo hibrido (RevShare + CPA/fixo)",
  minimo_garantido: "minimo garantido",
  hierarquia: "hierarquia de 2 niveis (subinfluenciador/override)",
  selo_qualidade: "selo de qualidade",
  casos_fraude: "casos de fraude",
};

/** Recursos avancados usados num acordo (termos do dealTermsSchema). Fixo e CPA (sozinhos ou juntos) sao basicos. */
export function advancedFeaturesOfTerms(t: { fixo?: unknown; cpa?: unknown; revshare?: unknown; minimo?: unknown; overridePct?: unknown }): AdvancedFeature[] {
  const f: AdvancedFeature[] = [];
  if (t.revshare) f.push("revshare");
  if (t.revshare && (t.cpa || t.fixo)) f.push("hibrido");
  if (t.minimo !== undefined && t.minimo !== null) f.push("minimo_garantido");
  if (t.overridePct !== undefined && t.overridePct !== null) f.push("hierarquia");
  return f;
}

export async function assertAdvanced(license: LicenseService, tenantId: string, features: AdvancedFeature[]): Promise<void> {
  if (!features.length) return;
  await license.assertModule(tenantId, INFLUENCERS_ADVANCED, {
    features,
    message: `${features.map((x) => FEATURE_LABEL[x]).join(", ")}: exige o modulo ${INFLUENCERS_ADVANCED} na licenca`,
  });
}

export async function hasAdvanced(license: LicenseService, tenantId: string): Promise<boolean> {
  return (await license.entitlement(tenantId)).modules.includes(INFLUENCERS_ADVANCED);
}
