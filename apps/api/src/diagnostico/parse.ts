/** Leitura do export (pasta com CSV/JSON, ou um unico JSON): validacao de layout, guarda de dados pessoais e normalizacao. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { COST_TYPES, FILE_KEYS, LAYOUT, type BetRow, type BonusRow, type CostRow, type Dataset, type DepositRow, type FileKey, type PlayerRow, type WithdrawalRow } from "./types.js";
import { isPiiHeader, LayoutError, normalizeHeader, PiiError, piiValueReason, type PiiFinding } from "./pii.js";

/** CSV (RFC 4180 simples): aspas, delimitador `,` `;` ou tab detectado no cabecalho. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delim = [";", "\t", ","].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const out: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim() !== "")) out.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) out.push(row);
  return out;
}

type Rec = Record<string, string>;
/** Tabela crua (cabecalho normalizado em snake_case minusculo). */
export interface RawTable { file: string; header: string[]; rows: Rec[] }

const snake = (h: string) => h.trim().replace(/^﻿/, "").toLowerCase().replace(/[\s-]+/g, "_");

function fromCsv(file: string, text: string): RawTable {
  const m = parseCsv(text);
  const header = (m[0] ?? []).map(snake);
  return { file, header, rows: m.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()]))) };
}
function fromJsonRows(file: string, arr: unknown): RawTable {
  if (!Array.isArray(arr)) throw new LayoutError([`${file}: esperado uma lista de objetos`]);
  const header: string[] = [];
  const rows = arr.map((o) => {
    const r: Rec = {};
    for (const [k, v] of Object.entries((o ?? {}) as Record<string, unknown>)) {
      const key = snake(k);
      if (!header.includes(key)) header.push(key);
      r[key] = v === null || v === undefined ? "" : String(v);
    }
    return r;
  });
  return { file, header, rows };
}

/** Carrega os arquivos: `<dir>/<nome>.csv|.json` ou um JSON unico `{ players: [], deposits: [], ... }`. */
export function loadTables(input: string): Partial<Record<FileKey, RawTable>> {
  const out: Partial<Record<FileKey, RawTable>> = {};
  if (!existsSync(input)) throw new LayoutError([`caminho nao encontrado: ${input}`]);
  if (statSync(input).isFile()) {
    const j = JSON.parse(readFileSync(input, "utf8")) as Record<string, unknown>;
    for (const k of FILE_KEYS) if (j[k] !== undefined) out[k] = fromJsonRows(`${k}.json`, j[k]);
    return out;
  }
  for (const k of FILE_KEYS) {
    const csv = join(input, `${k}.csv`), json = join(input, `${k}.json`);
    if (existsSync(csv)) out[k] = fromCsv(`${k}.csv`, readFileSync(csv, "utf8"));
    else if (existsSync(json)) out[k] = fromJsonRows(`${k}.json`, JSON.parse(readFileSync(json, "utf8")));
  }
  return out;
}

/** Colunas de identificador/texto onde um numero puro de 10+ digitos parece telefone. */
const ID_COLUMNS = new Set(["player_id", "game_id", "provider", "campaign", "method", "key", "source", "country"]);

/** 1) dados pessoais (cabecalho e celulas) => PiiError; 2) layout => LayoutError. Roda ANTES de qualquer calculo. */
export function guardTables(tables: Partial<Record<FileKey, RawTable>>): void {
  const findings: PiiFinding[] = [];
  for (const k of FILE_KEYS) {
    const t = tables[k];
    if (!t) continue;
    for (const h of t.header) if (isPiiHeader(h)) findings.push({ file: t.file, column: h, reason: "coluna", rows: t.rows.length });
    const seen = new Map<string, number>();
    for (const r of t.rows) {
      for (const [col, v] of Object.entries(r)) {
        if (!v || isPiiHeader(col)) continue;
        const why = piiValueReason(v, ID_COLUMNS.has(col));
        if (why) seen.set(`${col}|${why}`, (seen.get(`${col}|${why}`) ?? 0) + 1);
      }
    }
    for (const [key, n] of seen) { const [column, reason] = key.split("|") as [string, string]; findings.push({ file: t.file, column, reason, rows: n }); }
  }
  if (findings.length) throw new PiiError(findings);
  const issues: string[] = [];
  if (!tables.deposits) issues.push("deposits.csv e obrigatorio");
  for (const k of FILE_KEYS) {
    const t = tables[k];
    if (!t) continue;
    const L = LAYOUT[k] as { required: readonly string[]; optional: readonly string[] };
    const missing = L.required.filter((c) => !t.header.includes(c));
    if (missing.length) issues.push(`${t.file}: faltam colunas ${missing.join(", ")}`);
    const unknown = t.header.filter((c) => !L.required.includes(c) && !L.optional.includes(c));
    if (unknown.length) issues.push(`${t.file}: colunas desconhecidas ${unknown.join(", ")} (use apenas ${[...L.required, ...L.optional].join(", ")})`);
  }
  if (issues.length) throw new LayoutError(issues);
}

const num = (v: string | undefined, file: string, col: string, line: number): number => {
  const x = Number((v ?? "").replace(",", "."));
  if (!Number.isFinite(x)) throw new LayoutError([`${file} linha ${line}: ${col} nao e numero (${v})`]);
  return x;
};
const date = (v: string | undefined, file: string, col: string, line: number): Date => {
  const d = new Date(v ?? "");
  if (!v || Number.isNaN(d.getTime())) throw new LayoutError([`${file} linha ${line}: ${col} nao e data ISO (${v})`]);
  return d;
};
const optDate = (v: string | undefined) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
const DEP_STATUS: Record<string, DepositRow["status"]> = { confirmado: "confirmado", confirmed: "confirmado", paid: "confirmado", success: "confirmado", ok: "confirmado", pendente: "pendente", pending: "pendente", iniciado: "pendente", falhou: "falhou", failed: "falhou", refused: "falhou" };
const WD_STATUS: Record<string, WithdrawalRow["status"]> = { solicitado: "solicitado", requested: "solicitado", pending: "solicitado", pendente: "solicitado", pago: "pago", paid: "pago", recusado: "recusado", refused: "recusado", rejected: "recusado", cancelado: "cancelado", cancelled: "cancelado", canceled: "cancelado" };

/** Valida, converte e devolve o conjunto de dados. Chame `guardTables` antes (ou use `readDataset`). */
export function toDataset(t: Partial<Record<FileKey, RawTable>>, currency = "USD"): Dataset {
  const players: PlayerRow[] = (t.players?.rows ?? []).map((r) => ({ player_id: r.player_id!, registered_at: optDate(r.registered_at), country: (r.country ?? "").toUpperCase(), source: r.source ?? "" }));
  const deposits: DepositRow[] = t.deposits!.rows.map((r, i) => ({
    player_id: r.player_id!, at: date(r.at, "deposits", "at", i + 2), amount: num(r.amount, "deposits", "amount", i + 2), currency: r.currency || currency,
    status: DEP_STATUS[(r.status ?? "").toLowerCase()] ?? "confirmado", method: (r.method ?? "").toLowerCase(),
  }));
  const withdrawals: WithdrawalRow[] = (t.withdrawals?.rows ?? []).map((r, i) => {
    const status = WD_STATUS[(r.status ?? "").toLowerCase()] ?? (r.paid_at ? "pago" : "solicitado");
    return { player_id: r.player_id!, requested_at: date(r.requested_at, "withdrawals", "requested_at", i + 2), amount: num(r.amount, "withdrawals", "amount", i + 2), status, paid_at: optDate(r.paid_at), method: (r.method ?? "").toLowerCase() };
  });
  const bonuses: BonusRow[] = (t.bonuses?.rows ?? []).map((r, i) => ({ player_id: r.player_id!, at: date(r.at, "bonuses", "at", i + 2), amount: num(r.amount, "bonuses", "amount", i + 2), kind: r.kind ?? "", campaign: r.campaign ?? "" }));
  const bets: BetRow[] = (t.bets?.rows ?? []).map((r, i) => ({
    player_id: r.player_id ?? "", date: (r.date ?? "").slice(0, 10), game_id: r.game_id!, provider: r.provider || "_unknown",
    stake: num(r.stake, "bets", "stake", i + 2), payout: num(r.payout, "bets", "payout", i + 2), bets_count: r.bets_count ? num(r.bets_count, "bets", "bets_count", i + 2) : 0,
  }));
  const costs: CostRow[] = (t.costs?.rows ?? []).map((r, i) => {
    if (!(COST_TYPES as readonly string[]).includes(r.type!)) throw new LayoutError([`costs linha ${i + 2}: type invalido (${r.type}); use ${COST_TYPES.join(", ")}`]);
    return { type: r.type!, key: (r.key ?? "").toLowerCase(), value: num(r.value, "costs", "value", i + 2) };
  });
  const cur = deposits.find((d) => d.currency)?.currency ?? currency;
  return { players, deposits, withdrawals, bonuses, bets, costs, currency: cur, source: "arquivos" };
}

/** Atalho: carrega, barra dados pessoais, valida o layout e converte. */
export function readDataset(input: string, currency?: string): Dataset {
  const t = loadTables(input);
  guardTables(t);
  return toDataset(t, currency);
}
void normalizeHeader;
