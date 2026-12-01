/** Conciliacao simples: leitura de extrato CSV e pontuacao de sugestoes (valor, data, descricao). Sem I/O. */
import { createHash } from "node:crypto";
import { addDays, fromCents, toCents } from "./fin-math.js";

export interface BankLineIn { date: string; description: string; amount: string }

function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export function parseAmount(raw: string): number | null {
  let s = raw.replace(/[^\d,.\-+()]/g, "");
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.startsWith("-")) { neg = !neg; s = s.slice(1); }
  s = s.replace(/^\+/, "");
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc >= 0 && ld >= 0) s = lc > ld ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (lc >= 0) s = /,\d{1,2}$/.test(s) ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if ((s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, "");
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

export function parseDate(raw: string): string | null {
  const s = raw.trim().slice(0, 10);
  let m = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{2})[/.-](\d{2})[/.-](\d{4})$/.exec(s);
  if (m) return Number(m[2]) > 12 ? `${m[3]}-${m[1]}-${m[2]}` : `${m[3]}-${m[2]}-${m[1]}`; // dd/mm/aaaa (padrao); mm/dd se o 2o campo passa de 12
  return null;
}

const H_DATE = ["date", "data", "dt", "日期", "fecha"];
const H_DESC = ["description", "descricao", "historico", "memo", "detalhe", "details", "name", "lancamento", "摘要", "描述"];
const H_AMT = ["amount", "valor", "value", "montante", "金额"];
const H_DEBIT = ["debit", "debito", "saida", "saidas", "withdrawal", "支出"];
const H_CREDIT = ["credit", "credito", "entrada", "entradas", "deposit", "收入"];

/** Colunas reconhecidas pelo nome do cabecalho (data, descricao, valor ou debito/credito). Separador: ; , ou tab. */
export function parseStatementCsv(text: string): { lines: BankLineIn[]; rejected: number } {
  const rows = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  if (rows.length < 2) return { lines: [], rejected: 0 };
  const first = rows[0]!;
  const sep = [";", "\t", ","].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const head = splitLine(first, sep).map(norm);
  const find = (names: string[]) => head.findIndex((h) => names.some((n) => h === n || h.includes(n)));
  const iDate = find(H_DATE), iDesc = find(H_DESC), iAmt = find(H_AMT), iDeb = find(H_DEBIT), iCred = find(H_CREDIT);
  if (iDate < 0 || (iAmt < 0 && iDeb < 0 && iCred < 0)) return { lines: [], rejected: rows.length - 1 };
  const lines: BankLineIn[] = [];
  let rejected = 0;
  for (const raw of rows.slice(1)) {
    const c = splitLine(raw, sep);
    const date = parseDate(c[iDate] ?? "");
    let amt: number | null = null;
    if (iAmt >= 0) amt = parseAmount(c[iAmt] ?? "");
    if (amt === null || (iAmt < 0)) {
      const d = iDeb >= 0 ? parseAmount(c[iDeb] ?? "") : null, k = iCred >= 0 ? parseAmount(c[iCred] ?? "") : null;
      if (d || k) amt = (k ?? 0) - Math.abs(d ?? 0);
    }
    if (!date || amt === null || amt === 0) { rejected++; continue; }
    lines.push({ date, description: (iDesc >= 0 ? c[iDesc] ?? "" : "").slice(0, 300), amount: fromCents(toCents(amt)) });
  }
  return { lines, rejected };
}

export interface ProviderCsvMapping { transactionId: string; date: string; amount: string; currency: string; fee: string; status: string }
export interface ProviderLine { row: number; transactionId: string; date: string; amount: string; currency: string; fee: string | null; status: string }

/** Le arquivo do provedor em memoria usando os nomes de cabecalho salvos para aquele provedor. */
export function parseProviderStatement(text: string, mapping: ProviderCsvMapping, delimiter: string): { lines: ProviderLine[]; rejected: number } {
  if (text.length > 1_800_000) throw new Error("arquivo CSV excede o limite de importacao de 1,8 MB");
  const rawRows = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  if (rawRows.length < 2) return { lines: [], rejected: 0 };
  const header = splitLine(rawRows[0]!, delimiter).map(norm);
  const column = (name: string) => header.findIndex((h) => h === norm(name));
  const ix = {
    transactionId: column(mapping.transactionId), date: column(mapping.date), amount: column(mapping.amount),
    currency: column(mapping.currency), fee: column(mapping.fee), status: column(mapping.status),
  };
  if (ix.transactionId < 0 || ix.date < 0 || ix.amount < 0 || ix.currency < 0 || ix.fee < 0 || ix.status < 0) {
    throw new Error("o cabecalho do CSV nao corresponde ao mapeamento salvo");
  }
  const lines: ProviderLine[] = [];
  let rejected = 0;
  for (let i = 1; i < rawRows.length; i++) {
    const cells = splitLine(rawRows[i]!, delimiter);
    const rawDate = cells[ix.date] ?? "";
    const date = parseDate(rawDate);
    const time = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(rawDate) ? new Date(rawDate).toISOString() : (date ? `${date}T00:00:00.000Z` : null);
    const amount = parseAmount(cells[ix.amount] ?? "");
    const feeRaw = cells[ix.fee] ?? "";
    const fee = feeRaw.trim() ? parseAmount(feeRaw) : null;
    const transactionId = (cells[ix.transactionId] ?? "").trim().slice(0, 200);
    const currency = (cells[ix.currency] ?? "").trim().toUpperCase().slice(0, 10);
    const status = (cells[ix.status] ?? "").trim().slice(0, 80);
    if (!time || !Number.isFinite(Date.parse(time)) || amount === null || feeRaw.trim() && fee === null || !transactionId || !/^[A-Z0-9]{3,10}$/.test(currency)) { rejected++; continue; }
    lines.push({ row: i + 1, transactionId, date: time, amount: fromCents(toCents(amount)), currency, fee: fee === null ? null : fromCents(toCents(fee)), status });
  }
  return { lines, rejected };
}

/** Hash estavel da linha; repeticoes identicas no mesmo arquivo ganham o numero da ocorrencia (nao colidem; reimportar o mesmo arquivo nao duplica). */
export function lineHashes(lines: BankLineIn[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = `${l.date}|${l.amount}|${norm(l.description)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return createHash("sha1").update(`${base}|${n}`).digest("hex");
  });
}

const tokens = (s: string) => new Set(norm(s).split(/[^a-z0-9一-鿿]+/).filter((t) => t.length >= 3));
export interface Candidate { kind: "entry" | "settlement"; id: string; date: string; amountCents: number; text: string }
/** Pontuacao 0-100: valor exato (60) + proximidade da data (ate 25) + palavras em comum (ate 15). Valor diferente = 0. */
export function scoreMatch(line: { date: string; amount: string; description: string }, c: Candidate, windowDays = 15): number {
  if (Math.abs(toCents(line.amount)) !== c.amountCents) return 0;
  const diff = Math.abs((Date.parse(line.date) - Date.parse(c.date)) / 86_400_000);
  if (diff > windowDays) return 0;
  const dateScore = Math.max(0, 25 * (1 - diff / windowDays));
  const a = tokens(line.description), b = tokens(c.text);
  let common = 0;
  for (const t of a) if (b.has(t)) common++;
  const textScore = a.size && b.size ? 15 * Math.min(1, common / Math.min(a.size, b.size)) : 0;
  return Math.round(60 + dateScore + textScore);
}
export const windowOf = (date: string, days = 15) => ({ from: addDays(date, -days), to: addDays(date, days) });
