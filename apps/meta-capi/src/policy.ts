/**
 * Supressao (spec fase 3 §7.4): nunca envia jogador menor, autoexcluido, com opt-out de publicidade ou, quando a casa
 * exige, sem consentimento de publicidade; nem evento atrasado demais. A API ja filtra; aqui e a ultima barreira.
 */
import type { CapiSendRequest, PixelConfig, SuppressionReason } from "./contract.js";

const HISTORICAL_MS = 90 * 86_400_000;

/**
 * Menor de idade so pelo ano de nascimento: conservador — se a pessoa PODE ter menos de 18 anos no dia do envio
 * (ano atual - ano de nascimento <= 18), suprime.
 */
export function possiblyMinor(birthYear: number | undefined, now: Date): boolean {
  if (birthYear === undefined) return false;
  return now.getUTCFullYear() - birthYear <= 18;
}

export function suppressionReason(req: CapiSendRequest, pixel: PixelConfig | null, now: Date): SuppressionReason | null {
  if (!pixel || !pixel.enabled) return "pixel_desligado";
  const f = req.flags;
  if (f.isMinor || possiblyMinor(f.birthYear, now)) return "menor_de_idade";
  if (f.selfExcluded) return "autoexclusao";
  if (f.consentAds === false) return "opt_out_ads";
  if (pixel.exigirConsentimentoAds && f.consentAds !== true) return "sem_consentimento_ads";
  if (req.teste) return null; // evento de teste e montado na hora pela API
  const delay = Date.parse(req.event.receivedAt) - Date.parse(req.event.occurredAt);
  if (delay > HISTORICAL_MS) return "historico";
  if (delay > pixel.frescorMinutos * 60_000) return "evento_atrasado";
  return null;
}
