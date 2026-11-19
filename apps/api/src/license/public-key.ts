/**
 * Chave PUBLICA do vendedor (Ed25519) que valida as licencas. A chave privada correspondente NUNCA entra no repositorio:
 * fica so com o vendedor e e usada por scripts/license-sign.ts.
 *
 * Para trocar o par de chaves: `node --experimental-strip-types scripts/license-sign.ts keygen --out <pasta segura>`
 * e cole aqui o conteudo de vendor-public.pem.
 */
export const VENDOR_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAEkHiD28ktu949Sy+LogZldx8McklpWQCpRTb1zXiLuE=
-----END PUBLIC KEY-----
`;
