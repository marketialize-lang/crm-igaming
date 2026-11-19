/**
 * Criptografia do servico: o MESMO helper de @crm/shared usado pela API e pelo gateway de WhatsApp
 * (HKDF-SHA256 da APP_ENCRYPTION_KEY com info "crm:enc:v1"; AES-256-GCM no formato "v1.iv.tag.ct").
 * O token da Meta e o `userEnc` chegam assim; a chave mestra nunca e usada diretamente.
 */
import { decryptV1, deriveKey, encryptV1, KEY_INFO, masterKeyFromBase64, safeEqual } from "@crm/shared";

export { safeEqual };

export function deriveEncKey(masterB64: string | undefined): Buffer {
  return deriveKey(masterKeyFromBase64(masterB64), KEY_INFO.enc);
}

export const encryptSecret = encryptV1;
export const decryptSecret = decryptV1;
