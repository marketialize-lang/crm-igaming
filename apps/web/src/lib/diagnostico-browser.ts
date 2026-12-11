import { strFromU8, unzipSync } from "fflate";

export type TableKey = "players" | "deposits" | "withdrawals" | "bonuses" | "bets" | "costs";
type Row = Record<string, string>;
export type BrowserDataset = {
  players: Row[]; deposits: Row[]; withdrawals: Row[]; bonuses: Row[]; bets: Row[]; costs: Row[];
  currency: string; currencyProvided: boolean; depositStatusAssumedConfirmed: boolean; coverage: Record<TableKey, number>;
};
export type DiagnosticImportCode =
  | "invalidJsonTableList" | "invalidJsonRow" | "piiColumn" | "piiValue" | "missingFields" | "emptyField" | "invalidDate" | "invalidNumber" | "negativeNumber"
  | "invalidJson" | "invalidJsonTables" | "invalidZip" | "zipTooManyFiles" | "zip64Unsupported" | "zipIndexInvalid" | "zipStructureInvalid" | "zipEncrypted" | "zipMethodUnsupported" | "zipExpandedTooLarge"
  | "noFiles" | "importTooLarge" | "duplicateTable" | "fileExpandedTooLarge" | "unknownJsonTable" | "unknownTransactionTypes" | "unknownFileTable"
  | "missingDeposits" | "multipleDepositCurrencies" | "invalidCurrency" | "emptyDeposits" | "depositStatusRequired" | "emptyDepositStatus" | "unknownDepositStatus" | "currencyRequired" | "invalidTableCurrency" | "mixedTableCurrency"
  | "betsDateRequired" | "paidAtRequired" | "timezoneRequired";
export class DiagnosticImportError extends Error {
  constructor(readonly code: DiagnosticImportCode, readonly params: Record<string, string | number> = {}) { super(code); this.name = "DiagnosticImportError"; }
}
function importError(code: DiagnosticImportCode, params: Record<string, string | number> = {}): never { throw new DiagnosticImportError(code, params); }

const KEYS: TableKey[] = ["players", "deposits", "withdrawals", "bonuses", "bets", "costs"];
const REQUIRED: Record<TableKey, string[]> = {
  players: ["player_id"], deposits: ["player_id", "at", "amount"], withdrawals: ["player_id", "requested_at", "amount"],
  bonuses: ["player_id", "at", "amount"], bets: ["game_id", "stake", "payout", "date"], costs: ["type", "key", "value"],
};
const ALIASES: Record<string, string[]> = {
  player_id: ["player_id", "playerid", "user_id", "userid", "member_id", "memberid", "account_id", "external_player_id", "customer_id", "cliente_id", "player", "user"],
  registered_at: ["registered_at", "registration_date", "signup_at", "created_at", "registered", "signup_date"],
  country: ["country", "country_code", "geo", "region"], source: ["source", "affiliate", "channel", "traffic_source"],
  at: ["at", "date", "datetime", "created_at", "occurred_at", "time", "transaction_date", "settled_at"],
  requested_at: ["requested_at", "request_date", "created_at", "at", "date", "datetime"],
  paid_at: ["paid_at", "processed_at", "completed_at", "settled_at"], amount: ["amount", "value", "sum", "deposit_amount", "withdrawal_amount"],
  currency: ["currency", "currency_code"], status: ["status", "state", "result"], method: ["method", "payment_method", "gateway", "provider_method"],
  kind: ["kind", "type", "bonus_type"], campaign: ["campaign", "campaign_name", "promotion"], game_id: ["game_id", "game", "title_id"],
  provider: ["provider", "game_provider", "vendor"], stake: ["stake", "bet_amount", "wager", "turnover"], payout: ["payout", "win_amount", "return_amount"],
  bets_count: ["bets_count", "rounds", "bet_count"], type: ["type", "cost_type"], key: ["key", "name", "provider", "method"], value: ["value", "rate", "amount"],
};
const PII_HEADER = /(^|_)(name|nome|email|mail|phone|telefone|celular|whatsapp|cpf|cnpj|document|passport|address|endereco|ip|birth|nascimento|username|login|pix|iban|card|cartao)(_|$)|姓名|名字|手机号|电话|邮箱|身份证|地址/i;
const EMAIL = /[^\s@,;]+@[^\s@,;]+\.[A-Za-z]{2,}/;
const PHONE = /^\+?[\d\s().-]{10,20}$/;
const CPF = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|(?<!\d)\d{11}(?!\d)/;
const PAID_STATUSES = new Set(["pago", "paid", "success", "successful", "complete", "completed", "approved", "settled"]);

function key(s: string) { return s.trim().replace(/^\uFEFF/, "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\s-]+/g, "_"); }
function validCalendarDate(year: string, month: string, day: string) {
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  return date.toISOString().slice(0, 10) === `${year}-${month}-${day}`;
}
function validClock(hour: string, minute: string, second = "00") {
  return Number(hour) <= 23 && Number(minute) <= 59 && Number(second) <= 59;
}
function temporalValueStatus(value: string): "valid" | "invalid" | "timezoneRequired" {
  const text = value.trim();
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (dateOnly) return validCalendarDate(dateOnly[1]!, dateOnly[2]!, dateOnly[3]!) ? "valid" : "invalid";

  const localDateTime = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?$/.exec(text);
  if (localDateTime) {
    const [, year, month, day, hour, minute, second = "00"] = localDateTime;
    return validCalendarDate(year!, month!, day!) && validClock(hour!, minute!, second!) ? "timezoneRequired" : "invalid";
  }

  const zonedDateTime = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(text);
  if (!zonedDateTime) return "invalid";
  const [, year, month, day, hour, minute, second = "00", zone, , offsetHour, offsetMinute] = zonedDateTime;
  if (!validCalendarDate(year!, month!, day!) || !validClock(hour!, minute!, second!)) return "invalid";
  if (zone !== "Z" && (Number(offsetHour) > 14 || Number(offsetMinute) > 59 || (Number(offsetHour) === 14 && Number(offsetMinute) !== 0))) return "invalid";
  return Number.isFinite(Date.parse(text)) ? "valid" : "invalid";
}
const isPaidStatus = (value: string | undefined) => PAID_STATUSES.has((value ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
function rowsFromCsv(text: string): Row[] {
  const src = text.replace(/^\uFEFF/, "");
  const first = src.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
  const matrix: string[][] = []; let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) { if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && src[i + 1] === "\n") i++; row.push(cell); if (row.some((v) => v.trim())) matrix.push(row); row = []; cell = ""; }
    else cell += c;
  }
  row.push(cell); if (row.some((v) => v.trim())) matrix.push(row);
  const headers = (matrix.shift() ?? []).map(key);
  if (!headers.length) return [];
  return matrix.map((cells) => Object.fromEntries(headers.map((h, i) => [h, (cells[i] ?? "").trim()])));
}
function canonicalRows(input: unknown): Row[] {
  if (!Array.isArray(input)) importError("invalidJsonTableList");
  return input.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) importError("invalidJsonRow");
    return Object.fromEntries(Object.entries(item as Record<string, unknown>).map(([k, v]) => [key(k), v == null ? "" : String(v)]));
  });
}
function detectTable(name: string, headers: string[]): TableKey | null {
  const stem = name.toLowerCase().replace(/\.(csv|json)$/i, "").split("/").pop() ?? "";
  const byName: [RegExp, TableKey][] = [[/player|user|member|registration|jogador|cadastro/, "players"], [/deposit|deposito|recharge/, "deposits"], [/withdraw|saque|payout/, "withdrawals"], [/bonus|bono|promotion/, "bonuses"], [/bet|wager|aposta|game/, "bets"], [/cost|fee|tax|custo|taxa/, "costs"]];
  for (const [pattern, table] of byName) if (pattern.test(stem)) return table;
  const canonical = new Set(headers);
  if (canonical.has("game_id") || canonical.has("stake") || canonical.has("wager")) return "bets";
  if (canonical.has("registered_at") || canonical.has("registration_date")) return "players";
  if (canonical.has("requested_at") || canonical.has("withdrawal_amount")) return "withdrawals";
  if (canonical.has("campaign") || canonical.has("bonus_type")) return "bonuses";
  return null;
}
function normalizeRows(table: TableKey, rows: Row[]): Row[] {
  if (!rows.length) return [];
  return rows.map((r) => {
    const result: Row = {};
    for (const [dest, names] of Object.entries(ALIASES)) {
      const found = names.map(key).find((n) => n in r);
      if (found) result[dest] = r[found]!;
    }
    // The field `type` has different meanings for bonus and cost files.
    if (table === "bonuses") result.kind = r.kind ?? r.bonus_type ?? r.type ?? result.kind ?? "";
    if (table === "costs") result.type = r.type ?? r.cost_type ?? result.type ?? "";
    if (table === "bets" && !result.game_id) result.game_id = r.game ?? r.title_id ?? "unknown";
    if (table === "bets") result.date = r.date ?? r.at ?? r.datetime ?? r.occurred_at ?? r.time ?? r.transaction_date ?? "";
    for (const h of Object.keys(r)) {
      if (PII_HEADER.test(h) && !["player_id", "paid_at", "game_id"].includes(h)) importError("piiColumn", { table, column: h });
    }
    return result;
  });
}
function validateRows(table: TableKey, rows: Row[]) {
  const required = REQUIRED[table];
  const missing = required.filter((f) => rows.length > 0 && !(f in rows[0]!));
  if (table === "bets" && missing.includes("date")) importError("betsDateRequired", { table, line: 2 });
  if (missing.length) importError("missingFields", { table, fields: missing.join(", ") });
  const dateFields = table === "players" ? ["registered_at"] : table === "withdrawals" ? ["requested_at", "paid_at"] : table === "bets" ? ["date"] : ["at"];
  const numericFields = table === "deposits" || table === "withdrawals" || table === "bonuses" ? ["amount"] : table === "bets" ? ["stake", "payout", "bets_count"] : table === "costs" ? ["value"] : [];
  for (const [index, r] of rows.entries()) {
    for (const field of required) if (!r[field]?.trim()) {
      if (table === "bets" && field === "date") importError("betsDateRequired", { table, line: index + 2 });
      importError("emptyField", { table, line: index + 2, field });
    }
    for (const field of dateFields) if (r[field]?.trim()) {
      const status = temporalValueStatus(r[field]!);
      if (status === "timezoneRequired") importError("timezoneRequired", { table, line: index + 2, field });
      if (status === "invalid") importError("invalidDate", { table, line: index + 2, field });
    }
    if (table === "withdrawals" && isPaidStatus(r.status) && !r.paid_at?.trim()) importError("paidAtRequired", { table, line: index + 2 });
    for (const field of numericFields) if (r[field]?.trim()) {
      const parsed = parseNumber(r[field]!);
      if (parsed === null) importError("invalidNumber", { table, line: index + 2, field });
      if (parsed < 0) importError("negativeNumber", { table, line: index + 2, field });
    }
    for (const [column, v] of Object.entries(r)) {
    const likelyName = column === "player_id" && /^\p{L}+(?:\s+\p{L}+)+$/u.test(v.trim());
    if (EMAIL.test(v) || CPF.test(v) || (/^\+\d/.test(v) && PHONE.test(v)) || likelyName || (column === "player_id" && /^\d{10,15}$/.test(v.trim()))) importError("piiValue", { table, line: index + 2, field: column });
    }
  }
}
function parseJsonBundle(text: string, filename: string) {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { importError("invalidJson", { file: filename }); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) importError("invalidJsonTables", { file: filename });
  const tables = new Map<TableKey, Row[]>();
  const keyed = new Map(Object.entries(parsed).map(([name, value]) => [key(name), value]));
  for (const table of KEYS) if (keyed.has(table)) tables.set(table, canonicalRows(keyed.get(table)));
  if (!tables.size) importError("unknownJsonTable", { file: filename });
  return tables;
}
function checkZipBounds(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = Math.max(0, bytes.length - 65_557); i <= bytes.length - 22; i++) if (view.getUint32(i, true) === 0x06054b50) end = i;
  if (end < 0) importError("invalidZip");
  const count = view.getUint16(end + 10, true), centralSize = view.getUint32(end + 12, true), centralOffset = view.getUint32(end + 16, true);
  if (count > 100) importError("zipTooManyFiles", { limit: 100 });
  if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) importError("zip64Unsupported");
  if (centralOffset + centralSize > end || centralOffset + centralSize > bytes.length) importError("zipIndexInvalid");
  let pos = centralOffset, unpacked = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) importError("zipStructureInvalid");
    const flags = view.getUint16(pos + 8, true), method = view.getUint16(pos + 10, true);
    const size = view.getUint32(pos + 24, true), nameLength = view.getUint16(pos + 28, true), extraLength = view.getUint16(pos + 30, true), commentLength = view.getUint16(pos + 32, true);
    if (flags & 1) importError("zipEncrypted");
    if (method !== 0 && method !== 8) importError("zipMethodUnsupported");
    if (size === 0xffffffff) importError("zip64Unsupported");
    unpacked += size;
    if (unpacked > 250 * 1024 * 1024) importError("zipExpandedTooLarge", { limit: 250 });
    pos += 46 + nameLength + extraLength + commentLength;
  }
}

export async function readDiagnosticFiles(files: File[], fallbackCurrency = "", depositsAreConfirmed = false): Promise<BrowserDataset> {
  if (!files.length) importError("noFiles");
  const total = files.reduce((sum, f) => sum + f.size, 0);
  if (total > 150 * 1024 * 1024) importError("importTooLarge", { limit: 150 });
  const tables = new Map<TableKey, Row[]>();
  const setTable = (table: TableKey, rows: Row[]) => {
    if (tables.has(table)) importError("duplicateTable", { table });
    tables.set(table, rows);
  };
  async function accept(name: string, bytes: Uint8Array) {
    if (bytes.byteLength > 150 * 1024 * 1024) importError("fileExpandedTooLarge", { limit: 150 });
    const content = strFromU8(bytes);
    if (name.toLowerCase().endsWith(".json")) {
      let parsed: unknown;
      try { parsed = JSON.parse(content); } catch { importError("invalidJson", { file: name }); }
      if (Array.isArray(parsed)) {
        const table = detectTable(name, parsed[0] && typeof parsed[0] === "object" ? Object.keys(parsed[0] as object).map(key) : []);
        if (!table) importError("unknownJsonTable", { file: name });
        setTable(table, normalizeRows(table, canonicalRows(parsed)));
      } else for (const [table, rows] of parseJsonBundle(content, name)) setTable(table, normalizeRows(table, rows));
      return;
    }
    if (!name.toLowerCase().endsWith(".csv")) return;
    const raw = rowsFromCsv(content);
    const stem = name.toLowerCase().split("/").pop() ?? name.toLowerCase();
    if (/transaction|transacao|transacción/.test(stem) && raw.length) {
      const deposits: Row[] = [], withdrawals: Row[] = [];
      for (const row of raw) {
        const kind = (row.transaction_type ?? row.transactiontype ?? row.type ?? row.kind ?? row.operation ?? "").toLowerCase();
        if (/deposit|top.?up|recharge|recarga|deposito/.test(kind)) deposits.push(row);
        else if (/withdraw|cash.?out|payout|saque|retiro/.test(kind)) withdrawals.push(row);
      }
      if (!deposits.length && !withdrawals.length) importError("unknownTransactionTypes", { file: name });
      if (deposits.length) setTable("deposits", normalizeRows("deposits", deposits));
      if (withdrawals.length) {
        const mapped = withdrawals.map((r) => ({ ...r, requested_at: r.requested_at ?? r.created_at ?? r.at ?? r.date }));
        setTable("withdrawals", normalizeRows("withdrawals", mapped));
      }
      return;
    }
    const table = detectTable(name, raw[0] ? Object.keys(raw[0]) : []);
    if (!table) importError("unknownFileTable", { file: name });
    setTable(table, normalizeRows(table, raw));
  }
  for (const file of files) {
    if (file.name.toLowerCase().endsWith(".zip")) {
      const zipped = new Uint8Array(await file.arrayBuffer());
      checkZipBounds(zipped);
      let archive: ReturnType<typeof unzipSync>;
      try { archive = unzipSync(zipped); } catch { importError("invalidZip"); }
      const entries = Object.entries(archive).filter(([name]) => !name.endsWith("/") && !name.split("/").some((part) => part.startsWith(".")));
      if (entries.length > 100) importError("zipTooManyFiles", { limit: 100 });
      let unpacked = 0;
      for (const [name, bytes] of entries) { unpacked += bytes.byteLength; if (unpacked > 250 * 1024 * 1024) importError("zipExpandedTooLarge", { limit: 250 }); await accept(name, bytes); }
    } else await accept(file.name, new Uint8Array(await file.arrayBuffer()));
  }
  if (!tables.has("deposits")) importError("missingDeposits");
  for (const [table, rows] of tables) validateRows(table, rows);
  const deposits = tables.get("deposits") ?? [];
  const currencies = new Set(deposits.map((r) => r.currency?.trim().toUpperCase()).filter(Boolean));
  if (currencies.size > 1) importError("multipleDepositCurrencies");
  if ([...currencies].some((c) => !/^[A-Z]{3}$/.test(c))) importError("invalidCurrency");
  if (!deposits.length) importError("emptyDeposits");
  const hasDepositStatus = "status" in deposits[0]!;
  if (!hasDepositStatus && !depositsAreConfirmed) importError("depositStatusRequired");
  const knownDepositStatuses = new Set(["confirmado", "confirmed", "paid", "success", "successful", "complete", "completed", "approved", "settled", "ok", "pending", "pendente", "requested", "solicitado", "processing", "in_progress", "failed", "falhou", "rejected", "recusado", "cancelled", "canceled", "cancelado", "refunded", "estornado"]);
  if (hasDepositStatus) {
    if (deposits.some((row) => !row.status?.trim())) importError("emptyDepositStatus");
    const unknown = deposits.find((row) => row.status?.trim() && !knownDepositStatuses.has(normalizeStatus(row.status)));
    if (unknown) importError("unknownDepositStatus", { status: unknown.status ?? "" });
  } else for (const row of deposits) row.status = "confirmed";
  if (!currencies.size && !/^[A-Z]{3}$/.test(fallbackCurrency.trim().toUpperCase())) importError("currencyRequired");
  const reportCurrency = [...currencies][0] ?? fallbackCurrency.trim().toUpperCase();
  for (const table of ["withdrawals", "bonuses", "bets"] as const) {
    const tableCurrencies = new Set((tables.get(table) ?? []).map((row) => row.currency?.trim().toUpperCase()).filter(Boolean));
    if ([...tableCurrencies].some((currency) => !/^[A-Z]{3}$/.test(currency))) {
      importError("invalidTableCurrency", { table });
    }
    if (tableCurrencies.size > 1 || (tableCurrencies.size === 1 && !tableCurrencies.has(reportCurrency))) {
      importError("mixedTableCurrency", { table, currency: reportCurrency });
    }
  }
  return {
    players: tables.get("players") ?? [], deposits, withdrawals: tables.get("withdrawals") ?? [], bonuses: tables.get("bonuses") ?? [], bets: tables.get("bets") ?? [], costs: tables.get("costs") ?? [],
    currency: reportCurrency, currencyProvided: currencies.size > 0,
    depositStatusAssumedConfirmed: !hasDepositStatus,
    coverage: Object.fromEntries(KEYS.map((k) => [k, tables.get(k)?.length ?? 0])) as Record<TableKey, number>,
  };
}

export type Grain = "day" | "week" | "month";
export type PeriodSummary = {
  key: string; deposits: number; depositCount: number; depositors: number; registrations: number; ftd: number; withdrawalsPaid: number;
  bonus: number; stake: number; payout: number; ggr: number; pendingWithdrawal: number;
};
export type Analysis = {
  rows: PeriodSummary[]; totals: PeriodSummary; metrics: Record<string, number | null>; recency: { label: string; count: number }[];
  retention: { day: number; eligible: number; returned: number; rate: number | null }[];
  breakdowns: {
    methods: { key: string; count: number; users: number; amount: number; average: number | null }[];
    withdrawalMethods: { key: string; requests: number; paid: number; pending: number; rejected: number; amount: number; averageHours: number | null }[];
    sources: { key: string; registrations: number; depositors: number; deposits: number }[];
    countries: { key: string; registrations: number; depositors: number; deposits: number }[];
    providers: { key: string; bets: number; stake: number; payout: number; ggr: number; rtp: number | null }[];
    games: { key: string; bets: number; stake: number; payout: number; ggr: number; rtp: number | null }[];
    campaigns: { key: string; grants: number; players: number; amount: number }[];
  };
  coverage: BrowserDataset["coverage"]; currency: string; from: string; to: string; timezone: string; notes: string[];
};
const dateOf = (value: string | undefined, timezone: string) => {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return zonedStartOfDay(value, timezone);
  const d = new Date(value ?? ""); return Number.isFinite(d.getTime()) ? d : null;
};
const normalizeStatus = (value: string | undefined) => (value ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
function localDate(d: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}`;
}
function dateKey(value: string | undefined, timezone: string) {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = dateOf(value, timezone);
  return d ? localDate(d, timezone) : null;
}
function zonedStartOfDay(day: string, timezone: string) {
  const [year, month, date] = day.split("-").map(Number);
  const desired = Date.UTC(year!, month! - 1, date!);
  let stamp = desired;
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(stamp));
    const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
    const rendered = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
    stamp += desired - rendered;
  }
  return new Date(stamp);
}
function zonedEndOfDay(day: string, timezone: string) {
  const [year, month, date] = day.split("-").map(Number);
  const desired = Date.UTC(year!, month! - 1, date!, 23, 59, 59, 999);
  let stamp = desired;
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(stamp));
    const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
    const rendered = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!, 999);
    stamp += desired - rendered;
  }
  return new Date(stamp);
}
function weekStart(date: string) { const d = new Date(`${date}T12:00:00Z`); const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day); return d.toISOString().slice(0, 10); }
function bucket(date: string, grain: Grain) { return grain === "day" ? date : grain === "week" ? weekStart(date) : date.slice(0, 7); }
const confirmed = (s: string | undefined) => ["confirmado", "confirmed", "paid", "success", "successful", "complete", "completed", "approved", "settled", "ok"].includes(normalizeStatus(s));
const parseNumber = (value: string) => {
  let s = value.trim().replace(/\s/g, "");
  const comma = s.lastIndexOf(","), dot = s.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (comma >= 0) s = s.replace(",", ".");
  const n = Number(s); return s !== "" && Number.isFinite(n) ? n : null;
};
const num = (s: string | undefined) => parseNumber(s ?? "");
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => xs.length ? sum(xs) / xs.length : null;
const quantile = (xs: number[], q: number) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor((a.length - 1) * q))]! : null; };
function groupBy<T>(xs: T[], get: (x: T) => string) { const m = new Map<string, T[]>(); for (const x of xs) { const k = get(x); m.set(k, [...(m.get(k) ?? []), x]); } return m; }

export function analyzePeriod(ds: BrowserDataset, from: string, to: string, timezone: string, grain: Grain): Analysis {
  if (!from || !to || from > to) throw new Error("Defina um período válido: a data inicial deve ser anterior à data final.");
  const inRange = (v: string | undefined) => { const day = dateKey(v, timezone); return !!day && day >= from && day <= to; };
  const deposits = ds.deposits.filter((x) => inRange(x.at) && confirmed(x.status));
  const withdrawals = ds.withdrawals.filter((x) => inRange(x.requested_at));
  const isPaid = (x: Row) => isPaidStatus(x.status);
  // Saques pagos pertencem ao período em que o dinheiro saiu, não ao período
  // em que foram solicitados. Solicitações pendentes/recusadas continuam pela
  // data de solicitação, que é quando entram na fila operacional.
  const paid = ds.withdrawals.filter((x) => isPaid(x) && inRange(x.paid_at));
  const pending = withdrawals.filter((x) => !x.status || ["solicitado", "requested", "pending", "pendente", "processing", "in_progress"].includes(normalizeStatus(x.status)));
  const bonuses = ds.bonuses.filter((x) => inRange(x.at));
  const bets = ds.bets.filter((x) => inRange(x.date));
  const players = ds.players.filter((x) => inRange(x.registered_at));
  const byPlayer = groupBy(ds.deposits.filter((x) => confirmed(x.status) && dateOf(x.at, timezone)), (x) => x.player_id);
  const firstDeposit = new Map<string, Date>();
  for (const [id, rows] of byPlayer) { const d = rows.map((x) => dateOf(x.at, timezone)!).sort((a, b) => a.getTime() - b.getTime())[0]; if (d) firstDeposit.set(id, d); }
  const inPeriodFirst = [...firstDeposit].filter(([, d]) => { const day = localDate(d, timezone); return day >= from && day <= to; });
  const endInstant = zonedEndOfDay(to, timezone);
  const returnDays = [1, 7, 30].map((day) => {
    const eligible = inPeriodFirst.filter(([, d]) => d.getTime() + day * 86_400_000 <= endInstant.getTime());
    const returned = eligible.filter(([id, d]) => (byPlayer.get(id) ?? []).some((x) => { const t = dateOf(x.at, timezone)?.getTime() ?? 0; return t > d.getTime() && t <= d.getTime() + day * 86_400_000; }));
    return { day, eligible: eligible.length, returned: returned.length, rate: eligible.length ? returned.length / eligible.length * 100 : null };
  });
  const activityEnd = endInstant.getTime();
  const recencyBins = [{ label: "0–7", lo: 0, hi: 7 }, { label: "8–30", lo: 8, hi: 30 }, { label: "31–60", lo: 31, hi: 60 }, { label: "61–90", lo: 61, hi: 90 }, { label: ">90", lo: 91, hi: Infinity }];
  const recencyValues = [...byPlayer.values()].flatMap((rows) => { const past = rows.map((x) => dateOf(x.at, timezone)?.getTime() ?? 0).filter((t) => t > 0 && t <= activityEnd); return past.length ? [Math.floor((activityEnd - Math.max(...past)) / 86_400_000)] : []; });
  const recency = recencyBins.map((bin) => ({ label: bin.label, count: recencyValues.filter((days) => days >= bin.lo && days <= bin.hi).length }));
  const buckets = new Map<string, PeriodSummary>();
  const start = new Date(`${from}T12:00:00Z`), stop = new Date(`${to}T12:00:00Z`);
  for (let d = new Date(start); d <= stop; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10), k = bucket(date, grain);
    if (!buckets.has(k)) buckets.set(k, { key: k, deposits: 0, depositCount: 0, depositors: 0, registrations: 0, ftd: 0, withdrawalsPaid: 0, bonus: 0, stake: 0, payout: 0, ggr: 0, pendingWithdrawal: 0 });
  }
  const rowFor = (date: string) => buckets.get(bucket(date, grain));
  const seen = new Map<string, Set<string>>();
  for (const d of deposits) { const date = dateKey(d.at, timezone), r = date ? rowFor(date) : undefined; if (!r) continue; const amount = num(d.amount) ?? 0; r.deposits += amount; r.depositCount++; const ids = seen.get(r.key) ?? new Set<string>(); ids.add(d.player_id); seen.set(r.key, ids); }
  for (const [k, ids] of seen) { const r = buckets.get(k); if (r) r.depositors = ids.size; }
  for (const p of players) { const d = dateOf(p.registered_at, timezone); if (d) { const r = rowFor(localDate(d, timezone)); if (r) r.registrations++; } }
  for (const [, d] of inPeriodFirst) { const r = rowFor(localDate(d, timezone)); if (r) r.ftd++; }
  for (const w of paid) { const d = dateOf(w.paid_at, timezone); if (d) { const r = rowFor(localDate(d, timezone)); if (r) r.withdrawalsPaid += num(w.amount) ?? 0; } }
  for (const w of pending) { const d = dateOf(w.requested_at, timezone); if (d) { const r = rowFor(localDate(d, timezone)); if (r) r.pendingWithdrawal += num(w.amount) ?? 0; } }
  for (const b of bonuses) { const d = dateOf(b.at, timezone); if (d) { const r = rowFor(localDate(d, timezone)); if (r) r.bonus += num(b.amount) ?? 0; } }
  for (const b of bets) { const day = dateKey(b.date, timezone); if (day) { const r = rowFor(day); if (r) { r.stake += num(b.stake) ?? 0; r.payout += num(b.payout) ?? 0; r.ggr += (num(b.stake) ?? 0) - (num(b.payout) ?? 0); } } }
  const rows = [...buckets.values()].map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" ? Math.round(v * 100) / 100 : v])) as unknown as PeriodSummary);
  const total = (field: keyof PeriodSummary) => sum(rows.map((r) => typeof r[field] === "number" ? r[field] as number : 0));
  const depositTotal = total("deposits"), depositCount = total("depositCount"), ggr = total("ggr"), bonusTotal = total("bonus"), stake = total("stake"), payout = total("payout");
  const costs = ds.costs;
  const costPercent = (type: string, keyName = "*") => num(costs.find((x) => x.type?.toLowerCase() === type && (x.key === keyName || x.key === ""))?.value);
  const fee = costPercent("payment_fee_pct"); const tax = costPercent("tax_pct");
  const providersInPeriod = [...groupBy(bets, (x) => x.provider?.trim() || "—")];
  const royaltyByProvider = providersInPeriod.map(([provider, items]) => {
    const rate = num(costs.find((x) => x.type?.toLowerCase() === "royalty_pct" && x.key?.trim() === provider)?.value);
    const noRoyalty = costs.some((x) => x.type?.toLowerCase() === "creator_provider" && x.key?.trim() === provider);
    const providerGgr = sum(items.map((x) => (num(x.stake) ?? 0) - (num(x.payout) ?? 0)));
    return { provider, rate, noRoyalty, amount: Math.max(0, providerGgr) * ((rate ?? 0) / 100) };
  });
  const royaltyRatesComplete = royaltyByProvider.every((x) => x.rate !== null || x.noRoyalty);
  const costComplete = ds.coverage.costs > 0 && fee !== null && tax !== null && (ds.coverage.bets === 0 || royaltyRatesComplete);
  const royaltyTotal = sum(royaltyByProvider.map((x) => x.amount));
  const netRevenue = ds.coverage.bets && ds.coverage.bonuses && costComplete ? ggr - bonusTotal - depositTotal * (fee! / 100) - Math.max(0, ggr) * (tax! / 100) - royaltyTotal : null;
  const methodGroups = groupBy(deposits, (x) => x.method?.trim() || "—");
  const methods = [...methodGroups].map(([k, items]) => ({ key: k, count: items.length, users: new Set(items.map((x) => x.player_id)).size, amount: sum(items.map((x) => num(x.amount) ?? 0)), average: mean(items.map((x) => num(x.amount) ?? 0)) })).sort((a, b) => b.amount - a.amount);
  const withdrawalMethodKeys = new Set([...withdrawals, ...paid].map((x) => x.method?.trim() || "—"));
  const withdrawalMethods = [...withdrawalMethodKeys].map((key) => {
    const all = ds.withdrawals.filter((x) => (x.method?.trim() || "—") === key);
    const requests = all.filter((x) => inRange(x.requested_at));
    const paidRows = all.filter((x) => isPaid(x) && inRange(x.paid_at));
    const pendingRows = requests.filter((x) => !x.status || ["solicitado", "requested", "pending", "pendente", "processing", "in_progress"].includes(normalizeStatus(x.status)));
    const rejectedRows = requests.filter((x) => ["recusado", "refused", "rejected", "denied", "cancelado", "cancelled", "canceled"].includes(normalizeStatus(x.status)));
    const times = paidRows.flatMap((w) => { const a = dateOf(w.requested_at, timezone)?.getTime(), b = dateOf(w.paid_at, timezone)?.getTime(); return a && b && b >= a ? [(b - a) / 3_600_000] : []; });
    return { key, requests: requests.length, paid: paidRows.length, pending: pendingRows.length, rejected: rejectedRows.length, amount: sum(paidRows.map((x) => num(x.amount) ?? 0)), averageHours: mean(times) };
  }).sort((a, b) => b.requests - a.requests);
  const registeredPlayers = ds.players.filter((x) => inRange(x.registered_at));
  const infoByPlayer = new Map(ds.players.map((x) => [x.player_id, x]));
  const segment = (field: "source" | "country") => {
    const groups = new Map<string, { registrations: Set<string>; depositors: Set<string>; deposits: number }>();
    for (const p of registeredPlayers) { const k = p[field]?.trim() || "—", x = groups.get(k) ?? { registrations: new Set<string>(), depositors: new Set<string>(), deposits: 0 }; x.registrations.add(p.player_id); groups.set(k, x); }
    for (const d of deposits) { const p = infoByPlayer.get(d.player_id); const k = p?.[field]?.trim() || "—", x = groups.get(k) ?? { registrations: new Set<string>(), depositors: new Set<string>(), deposits: 0 }; x.depositors.add(d.player_id); x.deposits += num(d.amount) ?? 0; groups.set(k, x); }
    return [...groups].map(([key, x]) => ({ key, registrations: x.registrations.size, depositors: x.depositors.size, deposits: Math.round(x.deposits * 100) / 100 })).sort((a, b) => b.deposits - a.deposits);
  };
  const providers = [...groupBy(bets, (x) => x.provider?.trim() || "—")].map(([key, items]) => {
    const amount = sum(items.map((x) => num(x.stake) ?? 0)), payoutTotal = sum(items.map((x) => num(x.payout) ?? 0));
    return { key, bets: sum(items.map((x) => num(x.bets_count) ?? 0)) || items.length, stake: amount, payout: payoutTotal, ggr: amount - payoutTotal, rtp: amount ? payoutTotal / amount * 100 : null };
  }).sort((a, b) => b.ggr - a.ggr);
  const games = [...groupBy(bets, (x) => x.game_id?.trim() || "—")].map(([key, items]) => {
    const amount = sum(items.map((x) => num(x.stake) ?? 0)), payoutTotal = sum(items.map((x) => num(x.payout) ?? 0));
    return { key, bets: sum(items.map((x) => num(x.bets_count) ?? 0)) || items.length, stake: amount, payout: payoutTotal, ggr: amount - payoutTotal, rtp: amount ? payoutTotal / amount * 100 : null };
  }).sort((a, b) => b.ggr - a.ggr).slice(0, 30);
  const campaigns = [...groupBy(bonuses, (x) => x.campaign?.trim() || x.kind?.trim() || "—")].map(([key, items]) => ({ key, grants: items.length, players: new Set(items.map((x) => x.player_id)).size, amount: sum(items.map((x) => num(x.amount) ?? 0)) })).sort((a, b) => b.amount - a.amount);
  const paymentHours = paid.flatMap((w) => { const requested = dateOf(w.requested_at, timezone)?.getTime(), completed = dateOf(w.paid_at, timezone)?.getTime(); return requested && completed && completed >= requested ? [(completed - requested) / 3_600_000] : []; });
  const refusedCount = withdrawals.filter((x) => ["recusado", "refused", "rejected", "denied", "cancelado", "cancelled", "canceled"].includes(normalizeStatus(x.status))).length;
  const oldestPendingHours = pending.flatMap((w) => { const requested = dateOf(w.requested_at, timezone)?.getTime(); return requested && requested <= activityEnd ? [(activityEnd - requested) / 3_600_000] : []; }).sort((a, b) => b - a)[0] ?? null;
  const intervals: number[] = [];
  for (const list of byPlayer.values()) { const ts = list.filter((x) => inRange(x.at)).map((x) => dateOf(x.at, timezone)?.getTime()).filter((x): x is number => !!x).sort((a, b) => a - b); for (let i = 1; i < ts.length; i++) intervals.push((ts[i]! - ts[i - 1]!) / 86_400_000); }
  const s: PeriodSummary = { key: `${from} — ${to}`, deposits: depositTotal, depositCount, depositors: new Set(deposits.map((x) => x.player_id)).size, registrations: total("registrations"), ftd: inPeriodFirst.length, withdrawalsPaid: total("withdrawalsPaid"), bonus: bonusTotal, stake, payout, ggr, pendingWithdrawal: total("pendingWithdrawal") };
  const days = Math.max(1, Math.round((new Date(`${to}T12:00:00Z`).getTime() - new Date(`${from}T12:00:00Z`).getTime()) / 86_400_000) + 1);
  const notes: string[] = [];
  if (!ds.coverage.players || !ds.players.some((x) => x.registered_at)) notes.push("registrations");
  notes.push("firstDepositObserved"); notes.push("recencyWindow");
  if (!ds.currencyProvided) notes.push("manualCurrency");
  if (ds.depositStatusAssumedConfirmed) notes.push("assumedConfirmedDeposits");
  notes.push("exportCoverage");
  if (!ds.coverage.bets) notes.push("noBets");
  if (!ds.coverage.bonuses) notes.push("noBonuses");
  if (!costComplete) notes.push("noNetRevenue");
  if (!ds.coverage.withdrawals) notes.push("noWithdrawals");
  return { rows, totals: s, retention: returnDays, recency, coverage: ds.coverage, currency: ds.currency, from, to, timezone, notes,
    breakdowns: {
      methods: ds.deposits.some((x) => x.method?.trim()) ? methods : [],
      withdrawalMethods: ds.withdrawals.some((x) => x.method?.trim()) ? withdrawalMethods : [],
      sources: ds.players.some((x) => x.source?.trim()) ? segment("source") : [],
      countries: ds.players.some((x) => x.country?.trim()) ? segment("country") : [],
      providers: ds.bets.some((x) => x.provider?.trim()) ? providers : [],
      games: ds.coverage.bets > 0 ? games : [],
      campaigns: ds.bonuses.some((x) => x.campaign?.trim() || x.kind?.trim()) ? campaigns : [],
    },
    metrics: {
      avgDeposit: depositCount ? depositTotal / depositCount : null, repeatDepositorRate: s.depositors ? [...byPlayer].filter(([, list]) => list.filter((x) => confirmed(x.status) && inRange(x.at)).length > 1).length / s.depositors * 100 : null,
      registrationToFtd: s.registrations ? s.ftd / s.registrations * 100 : null, ggr: ds.coverage.bets ? ggr : null, rtp: stake ? payout / stake * 100 : null,
      bonusPctGgr: ds.coverage.bets && ggr > 0 && ds.coverage.bonuses ? bonusTotal / ggr * 100 : null, ngr: netRevenue,
      depositDailyAverage: depositTotal / days, averageDaysBetweenDeposits: mean(intervals), medianDaysBetweenDeposits: quantile(intervals, 0.5),
      withdrawalPaidCount: paid.length, withdrawalPendingCount: pending.length, withdrawalRefusedCount: refusedCount,
      averagePaymentHours: mean(paymentHours), p90PaymentHours: quantile(paymentHours, 0.9), oldestPendingHours,
      averageDaysSinceLastDeposit: mean(recencyValues), medianDaysSinceLastDeposit: quantile(recencyValues, 0.5), inactive30Days: recencyValues.filter((d) => d > 30).length,
    } };
}

export function templateCsv(table: TableKey) {
  const samples: Record<TableKey, string> = {
    players: "player_id,registered_at,country,source\nPSEUDO_001,2026-11-01T10:00:00Z,BR,organic\n",
    deposits: "player_id,at,amount,currency,status,method\nPSEUDO_001,2026-11-01T10:15:00Z,100,BRL,confirmed,pix\n",
    withdrawals: "player_id,requested_at,amount,status,paid_at,method\nPSEUDO_001,2026-11-02T12:00:00Z,50,paid,2026-11-02T12:30:00Z,pix\n",
    bonuses: "player_id,at,amount,kind,campaign\nPSEUDO_001,2026-11-01T11:00:00Z,10,free_spin,november\n",
    bets: "game_id,stake,payout,player_id,date,provider,bets_count\nGAME_001,20,17,PSEUDO_001,2026-11-01,provider_a,4\n",
    costs: "type,key,value\npayment_fee_pct,*,2.5\ntax_pct,*,4\nroyalty_pct,provider_a,10\n",
  };
  return samples[table];
}
