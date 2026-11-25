/**
 * Guarda de dados pessoais: o diagnostico roda sobre dados PSEUDONIMIZADOS. Qualquer coluna de telefone, e-mail, nome, documento,
 * endereco ou IP, e qualquer celula com cara de e-mail/telefone/CPF, faz o arquivo ser REJEITADO (nada e processado nem gravado).
 */
const LONG = ["phone", "telefone", "celular", "whatsapp", "mobile", "email", "mail", "cpf", "cnpj", "document", "passport", "passaporte", "address", "endereco", "logradouro", "nome", "name", "sobrenome", "birth", "nascimento", "username", "fone", "cartao", "card", "iban", "pix", "chave", "手机", "电话", "邮箱", "姓名", "名字", "身份证", "地址"];
const EXACT = ["ip", "tel", "rg", "dob", "cel", "wpp", "nick", "apelido", "login", "cep", "zip"];
/** Colunas permitidas mesmo contendo um termo acima (nenhuma das nossas contem, mas fica explicito). */
const ALLOW = new Set(["method", "player_id", "paid_at", "game_id"]);

export const normalizeHeader = (h: string) => h.trim().toLowerCase().replace(/^﻿/, "").replace(/[^a-z0-9一-鿿]+/g, "");

export function isPiiHeader(h: string): boolean {
  const raw = h.trim().toLowerCase().replace(/^﻿/, "").replace(/[\s-]+/g, "_");
  if (ALLOW.has(raw)) return false;
  const n = normalizeHeader(h);
  return EXACT.includes(n) || LONG.some((t) => n.includes(t));
}

const EMAIL = /[^\s@,;]+@[^\s@,;]+\.[A-Za-z]{2,}/;
const CPF = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/;
const PHONE = /^\+?[\d\s().-]{10,20}$/;

/** Celula de texto com cara de dado pessoal? (`id` = coluna de identificador/texto livre: telefones puros so la.) */
export function piiValueReason(v: string, isIdColumn: boolean): string | null {
  if (EMAIL.test(v)) return "email";
  if (CPF.test(v)) return "documento";
  if (isIdColumn) {
    const digits = v.replace(/\D/g, "");
    if (PHONE.test(v.trim()) && digits.length >= 10 && digits.length <= 15 && (/^\+/.test(v.trim()) || /^\d+$/.test(digits)) && !/^\d{4}-\d{2}-\d{2}/.test(v.trim())) return "telefone";
  }
  return null;
}

export interface PiiFinding { file: string; column: string | null; reason: string; rows: number }
export class PiiError extends Error {
  constructor(readonly findings: PiiFinding[]) {
    super(`dados pessoais encontrados: ${findings.map((f) => `${f.file}${f.column ? `.${f.column}` : ""} (${f.reason})`).join(", ")}`);
    this.name = "PiiError";
  }
}
export class LayoutError extends Error {
  constructor(readonly issues: string[]) {
    super(`layout invalido: ${issues.join("; ")}`);
    this.name = "LayoutError";
  }
}
