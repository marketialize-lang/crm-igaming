/**
 * Contagem de segmentos de SMS. GSM-7: 160 septetos (153 por parte se concatenado); caracteres da tabela de extensao valem 2.
 * Qualquer caractere fora do GSM-7 (acentos como "ç" fora da tabela, emoji, chines) faz a mensagem toda virar UCS-2:
 * 70 unidades UTF-16 (67 por parte). Emoji conta 2 unidades.
 */
const GSM7_BASIC = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM7_EXT = "\f^{}\\[~]|€";
const BASIC = new Set([...GSM7_BASIC]);
const EXT = new Set([...GSM7_EXT]);

export type SmsEncoding = "GSM-7" | "UCS-2";
export interface SmsLength { encoding: SmsEncoding; units: number; segments: number; perSegment: number; remaining: number }

export function smsLength(text: string): SmsLength {
  let septets = 0;
  let gsm = true;
  for (const ch of text) {
    if (BASIC.has(ch)) septets += 1;
    else if (EXT.has(ch)) septets += 2;
    else { gsm = false; break; }
  }
  if (gsm) {
    const segments = septets === 0 ? 0 : septets <= 160 ? 1 : Math.ceil(septets / 153);
    const cap = segments <= 1 ? 160 : 153 * segments;
    return { encoding: "GSM-7", units: septets, segments, perSegment: segments <= 1 ? 160 : 153, remaining: cap - septets };
  }
  const units = text.length; // unidades UTF-16 (emoji = 2)
  const segments = units === 0 ? 0 : units <= 70 ? 1 : Math.ceil(units / 67);
  const cap = segments <= 1 ? 70 : 67 * segments;
  return { encoding: "UCS-2", units, segments, perSegment: segments <= 1 ? 70 : 67, remaining: cap - units };
}
